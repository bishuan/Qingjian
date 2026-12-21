package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path"
	"strconv"
	"strings"
	"time"

	"github.com/bishuan/Qingjian/server/internal/files"
	"github.com/bishuan/Qingjian/server/internal/library"
	"github.com/bishuan/Qingjian/server/internal/metadata"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/bishuan/Qingjian/server/internal/upload"
	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
)

// ProgressView is a user's position in a book.
type ProgressView struct {
	Locator   string  `json:"locator" doc:"EPUB CFI, or the 0-based page index for comics"`
	Percent   float64 `json:"percent" minimum:"0" maximum:"1"`
	Chapter   string  `json:"chapter"`
	Finished  bool    `json:"finished"`
	UpdatedAt int64   `json:"updatedAt" doc:"Unix ms"`
}

func toProgress(p *store.Progress) *ProgressView {
	if p == nil {
		return nil
	}
	return &ProgressView{Locator: p.Locator, Percent: p.Percent, Chapter: p.Chapter, Finished: p.Finished, UpdatedAt: p.UpdatedAt}
}

// Book is a shelf entry.
type Book struct {
	ID        string        `json:"id"`
	Type      string        `json:"type" enum:"novel,pro,comic"`
	Format    string        `json:"format" enum:"epub,txt,pdf,cbz,cbr,cb7,mobi,azw3,fb2"`
	Title     string        `json:"title"`
	Authors   []string      `json:"authors"`
	Series    string        `json:"series" doc:"The series: its folder in the import library, else the file's own metadata"`
	Volume    string        `json:"volume" doc:"The level between series and book the user named (a 卷, a 季, a character); empty when none"`
	InSeries  bool          `json:"inSeries" doc:"Filed in a series folder of the import library (系列导入)"`
	Lang      string        `json:"lang"`
	Direction string        `json:"direction" enum:"ltr,rtl,ttb" doc:"ttb marks a vertical-scroll webtoon"`
	PageCount int           `json:"pageCount"`
	HasCover  bool          `json:"hasCover"`
	Error     string        `json:"error,omitempty" doc:"Set when the file could not be parsed"`
	AddedAt   int64         `json:"addedAt"`
	Uploaded  bool          `json:"uploaded" doc:"In the uploads library: deleting the book also deletes its file"`
	Hash      string        `json:"hash" doc:"SHA-256 of the original file (the same book on another device has the same hash)"`
	Progress  *ProgressView `json:"progress,omitempty"`
}

// Chapter is a TOC entry or a comic episode.
type Chapter struct {
	Index     int    `json:"index"`
	Title     string `json:"title"`
	Href      string `json:"href" doc:"EPUB href, or the first page index for comics"`
	PageCount int    `json:"pageCount"`
}

// BookDetail adds chapters and descriptive metadata.
type BookDetail struct {
	Book
	Size        int64     `json:"size"`
	Description string    `json:"description"`
	Publisher   string    `json:"publisher"`
	Subjects    []string  `json:"subjects"`
	Chapters    []Chapter `json:"chapters"`
	LibraryID   string    `json:"libraryId"`
}

type bookMeta struct {
	Description string   `json:"description"`
	Publisher   string   `json:"publisher"`
	Subjects    []string `json:"subjects"`
	Error       string   `json:"error"`
}

func parseMeta(s string) bookMeta {
	var m bookMeta
	_ = json.Unmarshal([]byte(s), &m)
	if m.Subjects == nil {
		m.Subjects = []string{}
	}
	return m
}

func (h *handlers) toBook(b *store.Book) Book {
	authors := b.Authors
	if authors == nil {
		authors = []string{}
	}
	series, volume, inSeries := b.Series, "", false
	if h.d.Uploads != nil && b.LibraryDir != "" && h.d.Uploads.IsImportDir(context.Background(), b.LibraryDir) {
		if s, v, ok := upload.SeriesOf(b.FilePath); ok {
			series, volume, inSeries = s, v, true
		}
	}
	return Book{ID: b.ID, Type: b.Type, Format: b.Format, Title: b.Title, Authors: authors, Series: series,
		Volume: volume, InSeries: inSeries,
		Lang: b.Lang, Direction: b.Direction, PageCount: b.PageCount, HasCover: b.CoverID != "",
		Error: parseMeta(b.MetaJSON).Error, AddedAt: b.AddedAt, Progress: toProgress(b.Progress),
		Uploaded: h.d.Uploads != nil && b.LibraryDir == h.d.Uploads.DefaultPath(), Hash: b.FileHash}
}

// BookIDInput addresses a book.
type BookIDInput struct {
	ID string `path:"id"`
}

// BooksOutput is the shelf.
type BooksOutput struct {
	Body struct {
		Books  []Book         `json:"books"`
		Counts map[string]int `json:"counts" doc:"Present books per type (novel / pro / comic)"`
	}
}

// BookOutput wraps one book.
type BookOutput struct{ Body BookDetail }

// BookMatch pairs a content hash with the book that has it.
type BookMatch struct {
	Hash   string `json:"hash" doc:"Lowercase hex SHA-256 of the book file, as asked"`
	BookID string `json:"bookId"`
}

// BookMatchOutput lists the hashes that are on the shelf.
type BookMatchOutput struct {
	Body struct {
		Matches []BookMatch `json:"matches" doc:"One entry per known hash; unknown and malformed hashes are left out"`
	}
}

// normHash returns a lowercase 64-digit hex SHA-256, or "" for anything else.
func normHash(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if len(s) != 64 {
		return ""
	}
	for _, c := range s {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return ""
		}
	}
	return s
}

func (h *handlers) loadBook(ctx context.Context, id string) (*store.Book, error) {
	b, err := h.d.Store.BookByID(ctx, id)
	if err != nil {
		return nil, storeErr(h.d, err, "书籍")
	}
	if b.Missing {
		return nil, huma.Error404NotFound("书籍文件已不存在")
	}
	return b, nil
}

func binary(desc, mime string) map[string]*huma.Response {
	return map[string]*huma.Response{
		"200": {Description: desc, Content: map[string]*huma.MediaType{
			mime: {Schema: &huma.Schema{Type: "string", Format: "binary"}},
		}},
		"206": {Description: "Partial content (Range request)"},
		"304": {Description: "Not modified"},
		"404": {Description: "Not found"},
	}
}

// serveFile streams a file with Range / If-None-Match support.
func serveFile(ctx huma.Context, p, name, mime, etag string, maxAge time.Duration) {
	r, w := humachi.Unwrap(ctx)
	f, err := os.Open(p)
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	defer func() { _ = f.Close() }()
	st, err := f.Stat()
	if err != nil {
		http.Error(w, "not found", http.StatusNotFound)
		return
	}
	if mime != "" {
		w.Header().Set("Content-Type", mime)
	}
	w.Header().Set("ETag", `"`+etag+`"`)
	w.Header().Set("Cache-Control", fmt.Sprintf("private, max-age=%d", int(maxAge.Seconds())))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, name, st.ModTime(), f)
}

const maxCoverBytes = 5 << 20

var formatMime = map[string]string{
	"epub": "application/epub+zip",
	"txt":  "text/plain; charset=utf-8",
	"pdf":  "application/pdf",
	"cbz":  "application/vnd.comicbook+zip",
	"cbr":  "application/vnd.comicbook-rar",
	"cb7":  "application/x-cb7",
	"mobi": "application/x-mobipocket-ebook",
	"azw3": "application/vnd.amazon.ebook",
	"fb2":  "application/x-fictionbook+xml",
}

func (h *handlers) registerBooks(a huma.API) {
	tags := []string{"books"}
	huma.Register(a, huma.Operation{OperationID: "listBooks", Method: http.MethodGet, Path: "/api/books",
		Summary: "List the shelf", Description: "Books ordered by most recently read, then most recently added. Includes the caller's progress.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			Type string `query:"type" enum:"novel,pro,comic" required:"false"`
			Q    string `query:"q" maxLength:"100" doc:"Title / author / series substring"`
		}) (*BooksOutput, error) {
			bs, err := h.d.Store.ListBooks(ctx, store.BookFilter{Type: in.Type, Query: in.Q, UserID: userFrom(ctx).ID})
			if err != nil {
				return nil, internal(h.d, err)
			}
			counts, err := h.d.Store.TypeCounts(ctx)
			if err != nil {
				return nil, internal(h.d, err)
			}
			out := &BooksOutput{}
			out.Body.Books = make([]Book, 0, len(bs))
			for i := range bs {
				out.Body.Books = append(out.Body.Books, h.toBook(&bs[i]))
			}
			out.Body.Counts = counts
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "matchBooks", Method: http.MethodPost, Path: "/api/books/match",
		Summary: "Find books by content hash",
		Description: "Which of the given files are on the shelf, by the SHA-256 of their content (the hash the scanner and the upload " +
			"compute over the original file). The Android app links books it imported itself to the same book here, so their " +
			"highlights, notes and progress sync. Books whose file is missing are not matched.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			Body struct {
				Hashes []string `json:"hashes" maxItems:"500" doc:"Hex SHA-256 of book files (case-insensitive); a phone library sends them in batches"`
			}
		}) (*BookMatchOutput, error) {
			out := &BookMatchOutput{}
			out.Body.Matches = []BookMatch{}
			seen := map[string]bool{}
			for _, raw := range in.Body.Hashes {
				hash := normHash(raw)
				if hash == "" || seen[hash] {
					continue
				}
				seen[hash] = true
				b, err := h.d.Store.BookByHash(ctx, hash)
				if errors.Is(err, store.ErrNotFound) {
					continue
				}
				if err != nil {
					return nil, internal(h.d, err)
				}
				if !b.Missing {
					out.Body.Matches = append(out.Body.Matches, BookMatch{Hash: hash, BookID: b.ID})
				}
			}
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "getBook", Method: http.MethodGet, Path: "/api/books/{id}",
		Summary: "Book details and chapters", Tags: tags, Security: secUser},
		func(ctx context.Context, in *BookIDInput) (*BookOutput, error) {
			b, err := h.loadBook(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			if p, err := h.d.Store.GetProgress(ctx, userFrom(ctx).ID, b.ID); err == nil {
				b.Progress = p
			}
			return &BookOutput{Body: h.detail(b)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "updateBook", Method: http.MethodPatch, Path: "/api/books/{id}",
		Summary: "Change the book type (e.g. mark as 专业书)", Tags: tags, Security: secAdmin},
		func(ctx context.Context, in *struct {
			ID   string `path:"id"`
			Body struct {
				Type string `json:"type" enum:"novel,pro,comic"`
			}
		}) (*BookOutput, error) {
			if err := h.d.Store.SetBookType(ctx, in.ID, in.Body.Type); err != nil {
				return nil, storeErr(h.d, err, "书籍")
			}
			b, err := h.loadBook(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			return &BookOutput{Body: h.detail(b)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "deleteBook", Method: http.MethodDelete, Path: "/api/books/{id}",
		Summary: "Remove a book from the shelf",
		Description: "Removes the book with its reading progress and bookmarks. A book in the uploads library is deleted from disk; " +
			"a book in any other library keeps its file, and later scans skip it until the same file is uploaded again.",
		Tags: tags, Security: secAdmin, DefaultStatus: http.StatusNoContent},
		func(ctx context.Context, in *BookIDInput) (*struct{}, error) {
			b, err := h.d.Store.BookByID(ctx, in.ID)
			if err != nil {
				return nil, storeErr(h.d, err, "书籍")
			}
			lib, err := h.d.Store.LibraryByID(ctx, b.LibraryID)
			if err != nil {
				return nil, storeErr(h.d, err, "书库")
			}
			if err := h.d.Library.DeleteBook(ctx, b, h.d.Uploads.IsDefault(lib)); err != nil {
				return nil, storeErr(h.d, err, "书籍")
			}
			return nil, nil
		})

	huma.Register(a, huma.Operation{OperationID: "getCover", Method: http.MethodGet, Path: "/api/books/{id}/cover",
		Summary: "Cover thumbnail (JPEG, 600px wide)", Tags: tags, Security: secUser, Responses: binary("Cover image", "image/jpeg")},
		func(ctx context.Context, in *BookIDInput) (*huma.StreamResponse, error) {
			b, err := h.loadBook(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			if b.CoverID == "" {
				return nil, huma.Error404NotFound("无封面")
			}
			p := library.CoverPath(h.d.Covers, b.CoverID)
			return &huma.StreamResponse{Body: func(hc huma.Context) {
				serveFile(hc, p, "cover.jpg", "image/jpeg", b.CoverID, 7*24*time.Hour)
			}}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "setCover", Method: http.MethodPut, Path: "/api/books/{id}/cover",
		Summary:     "Provide a cover for a book that has none",
		Description: "PDF covers are rendered by the client (pdf.js decodes JPEG 2000 / JBIG2 scans the server cannot) and uploaded here once. Accepts JPEG, PNG or WebP up to 5 MiB; refused with 409 when the book already has a cover.",
		Tags:        tags, Security: secUser, MaxBodyBytes: maxCoverBytes, DefaultStatus: http.StatusNoContent},
		func(ctx context.Context, in *struct {
			ID      string `path:"id"`
			RawBody []byte `contentType:"image/jpeg"`
		}) (*struct{}, error) {
			b, err := h.loadBook(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			if b.CoverID != "" {
				return nil, huma.Error409Conflict("这本书已有封面")
			}
			if len(in.RawBody) == 0 {
				return nil, huma.Error400BadRequest("空的图片")
			}
			if err := library.SaveCover(h.d.Covers, b.FileHash, in.RawBody); err != nil {
				return nil, huma.Error422UnprocessableEntity("无法识别的图片", err)
			}
			if _, err := h.d.Store.SetCoverIfMissing(ctx, b.ID, b.FileHash); err != nil {
				return nil, internal(h.d, err)
			}
			return nil, nil
		})

	huma.Register(a, huma.Operation{OperationID: "getBookFile", Method: http.MethodGet, Path: "/api/books/{id}/file",
		Summary:     "Download the book file (supports Range)",
		Description: "TXT books are served converted to EPUB unless `original=true`, so that every text format is read through the same engine and addressed with EPUB CFIs.",
		Tags:        tags, Security: secUser, Responses: binary("Book file", "application/octet-stream")},
		func(ctx context.Context, in *struct {
			ID       string `path:"id"`
			Original bool   `query:"original" doc:"Serve the original file even for TXT"`
		}) (*huma.StreamResponse, error) {
			b, err := h.loadBook(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			p, err := files.BookPath(b)
			if err != nil {
				return nil, huma.Error404NotFound("文件不可用")
			}
			name, mime, etag := path.Base(b.FilePath), formatMime[b.Format], b.FileHash
			if b.Format == "txt" && !in.Original {
				if p, err = h.d.Files.EPUBForTXT(b); err != nil {
					return nil, internal(h.d, err)
				}
				name, mime, etag = name+".epub", formatMime["epub"], b.FileHash+"-epub"
			}
			return &huma.StreamResponse{Body: func(hc huma.Context) {
				_, w := humachi.Unwrap(hc)
				w.Header().Set("Content-Disposition", fmt.Sprintf("inline; filename*=UTF-8''%s", pathEscape(name)))
				serveFile(hc, p, name, mime, etag, time.Hour)
			}}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "listPages", Method: http.MethodGet, Path: "/api/books/{id}/pages",
		Summary: "Comic page list with sizes and episodes", Tags: tags, Security: secUser},
		func(ctx context.Context, in *BookIDInput) (*PagesOutput, error) {
			b, err := h.loadBook(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			if !metadata.IsComicFormat(b.Format) {
				return nil, huma.Error400BadRequest("不是漫画")
			}
			l, err := h.d.Files.ComicLayout(b)
			if err != nil {
				return nil, internal(h.d, err)
			}
			out := &PagesOutput{}
			out.Body.Pages = make([]PageView, 0, len(l.Pages))
			for _, p := range l.Pages {
				out.Body.Pages = append(out.Body.Pages, PageView{Index: p.N, Width: p.Width, Height: p.Height, Chapter: p.Chapter})
			}
			out.Body.Chapters = make([]Chapter, 0, len(l.Chapters))
			for i, c := range l.Chapters {
				title := c.Title
				// Titles indexed at scan time include ComicInfo (e.g. "第 3 话 · 鸟居的另一边").
				if len(b.Chapters) == len(l.Chapters) && b.Chapters[i].Title != "" {
					title = b.Chapters[i].Title
				}
				out.Body.Chapters = append(out.Body.Chapters, Chapter{Index: i, Title: title, Href: strconv.Itoa(c.Start), PageCount: c.PageCount})
			}
			out.Body.Direction = b.Direction
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "getPage", Method: http.MethodGet, Path: "/api/books/{id}/pages/{n}",
		Summary: "One comic page, optionally scaled to a width", Description: "`w` is rounded up to 360/540/720/1080/1440/2160; scaled pages are cached on disk. Pages are never upscaled.",
		Tags: tags, Security: secUser, Responses: binary("Page image", "image/jpeg")},
		func(ctx context.Context, in *struct {
			ID string `path:"id"`
			N  int    `path:"n" minimum:"0"`
			W  int    `query:"w" minimum:"0" maximum:"4096" doc:"Target width in pixels; 0 for the original"`
		}) (*huma.StreamResponse, error) {
			b, err := h.loadBook(ctx, in.ID)
			if err != nil {
				return nil, err
			}
			pg, err := h.d.Files.ComicPage(b, in.N, in.W)
			if errors.Is(err, files.ErrPageRange) {
				return nil, huma.Error404NotFound("页码超出范围")
			}
			if err != nil {
				return nil, internal(h.d, err)
			}
			etag := fmt.Sprintf("%s-%d-%d", b.FileHash[:16], in.N, files.SnapWidth(in.W))
			return &huma.StreamResponse{Body: func(hc huma.Context) {
				r, w := humachi.Unwrap(hc)
				w.Header().Set("Content-Type", pg.Mime)
				w.Header().Set("ETag", `"`+etag+`"`)
				w.Header().Set("Cache-Control", "private, max-age=604800, immutable")
				http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(pg.Data))
			}}, nil
		})
}

// PageView is one comic page.
type PageView struct {
	Index   int `json:"index"`
	Width   int `json:"width"`
	Height  int `json:"height"`
	Chapter int `json:"chapter" doc:"Index into chapters"`
}

// PagesOutput lists comic pages.
type PagesOutput struct {
	Body struct {
		Direction string     `json:"direction" enum:"ltr,rtl,ttb"`
		Pages     []PageView `json:"pages"`
		Chapters  []Chapter  `json:"chapters"`
	}
}

func (h *handlers) detail(b *store.Book) BookDetail {
	m := parseMeta(b.MetaJSON)
	d := BookDetail{Book: h.toBook(b), Size: b.Size, Description: m.Description, Publisher: m.Publisher,
		Subjects: m.Subjects, LibraryID: b.LibraryID, Chapters: []Chapter{}}
	for _, c := range b.Chapters {
		d.Chapters = append(d.Chapters, Chapter{Index: c.Idx, Title: c.Title, Href: c.Href, PageCount: c.PageCount})
	}
	return d
}

func pathEscape(s string) string {
	var b bytes.Buffer
	for _, c := range []byte(s) {
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '-' || c == '_' {
			b.WriteByte(c)
		} else {
			fmt.Fprintf(&b, "%%%02X", c)
		}
	}
	return b.String()
}
