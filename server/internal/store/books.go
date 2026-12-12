package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
)

// Book is a file in a library plus its parsed metadata.
type Book struct {
	ID         string
	LibraryID  string
	Type       string // novel / pro / comic
	Format     string // epub / txt / pdf / cbz
	Title      string
	Authors    []string
	Series     string
	Lang       string
	Direction  string // ltr / rtl / ttb
	FilePath   string // relative to the library root
	FileHash   string
	Size       int64
	ModTime    int64
	PageCount  int
	CoverID    string
	MetaJSON   string
	Missing    bool
	AddedAt    int64
	UpdatedAt  int64
	Chapters   []Chapter
	Progress   *Progress // joined for the current user, may be nil
	LibraryDir string    // joined library root
}

// Chapter is an EPUB TOC entry or a comic episode.
type Chapter struct {
	Idx       int
	Title     string
	Href      string
	PageCount int
}

// bookFrom maps a book row (books joined with its library's root).
func bookFrom(r sqlcdb.BookByIDRow) *Book {
	b := &Book{ID: r.ID, LibraryID: r.LibraryID, Type: r.Type, Format: r.Format, Title: r.Title,
		Series: r.Series, Lang: r.Lang, Direction: r.Direction, FilePath: r.FilePath, FileHash: r.FileHash,
		Size: r.Size, ModTime: r.ModTime, PageCount: int(r.PageCount), CoverID: r.CoverID, MetaJSON: r.MetaJson,
		Missing: r.Missing == 1, AddedAt: r.AddedAt, UpdatedAt: r.UpdatedAt, LibraryDir: r.LibraryDir}
	_ = json.Unmarshal([]byte(r.Authors), &b.Authors)
	return b
}

func authorsJSON(a []string) string {
	if a == nil {
		a = []string{}
	}
	j, _ := json.Marshal(a)
	return string(j)
}

// UpsertBook inserts or updates a book (keyed by library and path) and
// replaces its chapters, all in one transaction.
func (s *Store) UpsertBook(ctx context.Context, b *Book) error {
	if err := s.upsertBook(ctx, b); err != nil {
		return err
	}
	_ = s.record(ctx, "", EntityBook, b.ID)
	return nil
}

func (s *Store) upsertBook(ctx context.Context, b *Book) error {
	return s.tx(ctx, func(q *sqlcdb.Queries) error {
		now := Now()
		if b.ID == "" {
			id, err := q.BookIDByPath(ctx, sqlcdb.BookIDByPathParams{LibraryID: b.LibraryID, FilePath: b.FilePath})
			switch {
			case err == nil:
				b.ID = id
			case errors.Is(err, sql.ErrNoRows):
				b.ID = NewID()
				b.AddedAt = now
			default:
				return err
			}
		}
		if b.AddedAt == 0 {
			b.AddedAt = now
		}
		b.UpdatedAt = now
		if b.MetaJSON == "" {
			b.MetaJSON = "{}"
		}
		if err := q.UpsertBook(ctx, sqlcdb.UpsertBookParams{ID: b.ID, LibraryID: b.LibraryID, Type: b.Type,
			Format: b.Format, Title: b.Title, Authors: authorsJSON(b.Authors), Series: b.Series, Lang: b.Lang,
			Direction: b.Direction, FilePath: b.FilePath, FileHash: b.FileHash, Size: b.Size, ModTime: b.ModTime,
			PageCount: int64(b.PageCount), CoverID: b.CoverID, MetaJson: b.MetaJSON, AddedAt: b.AddedAt,
			UpdatedAt: b.UpdatedAt}); err != nil {
			return err
		}
		if err := q.DeleteChapters(ctx, b.ID); err != nil {
			return err
		}
		for i, c := range b.Chapters {
			if err := q.InsertChapter(ctx, sqlcdb.InsertChapterParams{BookID: b.ID, Idx: int64(i), Title: c.Title,
				Href: c.Href, PageCount: int64(c.PageCount)}); err != nil {
				return err
			}
		}
		return nil
	})
}

// FileState is the cheap change-detection key of a known file.
type FileState struct {
	ID      string
	Size    int64
	ModTime int64
	Hash    string
	Missing bool
}

// LibraryFiles returns path -> state for every book of a library.
func (s *Store) LibraryFiles(ctx context.Context, libraryID string) (map[string]FileState, error) {
	rows, err := s.rq.LibraryFiles(ctx, libraryID)
	if err != nil {
		return nil, err
	}
	out := make(map[string]FileState, len(rows))
	for _, r := range rows {
		out[r.FilePath] = FileState{ID: r.ID, Size: r.Size, ModTime: r.ModTime, Hash: r.FileHash, Missing: r.Missing == 1}
	}
	return out, nil
}

// BookByHash returns the book with the given content hash, present ones first.
func (s *Store) BookByHash(ctx context.Context, hash string) (*Book, error) {
	r, err := s.rq.BookByHash(ctx, hash)
	if err != nil {
		return nil, notFound(err)
	}
	return bookFrom(sqlcdb.BookByIDRow(r)), nil
}

// MoveBook re-points an existing book to a new location (file renamed or moved).
func (s *Store) MoveBook(ctx context.Context, id, libraryID, path string, size, modTime int64) error {
	return s.wq.MoveBook(ctx, sqlcdb.MoveBookParams{LibraryID: libraryID, FilePath: path, Size: size,
		ModTime: modTime, UpdatedAt: Now(), ID: id})
}

// SetCoverIfMissing sets the cover of a book that has none. It reports
// whether the book was updated.
func (s *Store) SetCoverIfMissing(ctx context.Context, id, coverID string) (bool, error) {
	n, err := s.wq.SetCoverIfMissing(ctx, sqlcdb.SetCoverIfMissingParams{CoverID: coverID, UpdatedAt: Now(), ID: id})
	return n > 0, err
}

// TouchBook updates size/mtime of an unchanged-content file and clears missing.
func (s *Store) TouchBook(ctx context.Context, id string, size, modTime int64) error {
	return s.wq.TouchBook(ctx, sqlcdb.TouchBookParams{Size: size, ModTime: modTime, ID: id})
}

// SetMissing flags books whose files disappeared. Missing books are hidden but
// keep progress, so they come back intact when the file reappears.
func (s *Store) SetMissing(ctx context.Context, ids []string) error {
	for _, id := range ids {
		if err := s.wq.SetMissing(ctx, sqlcdb.SetMissingParams{UpdatedAt: Now(), ID: id}); err != nil {
			return err
		}
		_ = s.record(ctx, "", EntityBook, id)
	}
	return nil
}

// BookFilter narrows ListBooks.
type BookFilter struct {
	Type   string // novel / pro / comic, empty for all
	Query  string // title / author / series substring (ASCII case-insensitive)
	UserID string // joins this user's progress
}

// ListBooks returns present books with the user's progress.
func (s *Store) ListBooks(ctx context.Context, f BookFilter) ([]Book, error) {
	rows, err := s.rq.ListBooks(ctx, sqlcdb.ListBooksParams{UserID: f.UserID, Type: f.Type, Query: f.Query})
	if err != nil {
		return nil, err
	}
	out := make([]Book, 0, len(rows))
	for _, r := range rows {
		b := bookFrom(sqlcdb.BookByIDRow{ID: r.ID, LibraryID: r.LibraryID, Type: r.Type, Format: r.Format,
			Title: r.Title, Authors: r.Authors, Series: r.Series, Lang: r.Lang, Direction: r.Direction,
			FilePath: r.FilePath, FileHash: r.FileHash, Size: r.Size, ModTime: r.ModTime, PageCount: r.PageCount,
			CoverID: r.CoverID, MetaJson: r.MetaJson, Missing: r.Missing, AddedAt: r.AddedAt, UpdatedAt: r.UpdatedAt,
			LibraryDir: r.LibraryDir})
		if r.ProgressLocator.Valid {
			b.Progress = &Progress{BookID: b.ID, Locator: r.ProgressLocator.String, Percent: r.ProgressPercent.Float64,
				Chapter: r.ProgressChapter.String, Finished: r.ProgressFinished.Int64 == 1,
				UpdatedAt: r.ProgressUpdatedAt.Int64}
		}
		out = append(out, *b)
	}
	return out, nil
}

// BookByID returns a book with its chapters.
func (s *Store) BookByID(ctx context.Context, id string) (*Book, error) {
	r, err := s.rq.BookByID(ctx, id)
	if err != nil {
		return nil, notFound(err)
	}
	b := bookFrom(r)
	chapters, err := s.rq.Chapters(ctx, id)
	if err != nil {
		return nil, err
	}
	for _, c := range chapters {
		b.Chapters = append(b.Chapters, Chapter{Idx: int(c.Idx), Title: c.Title, Href: c.Href, PageCount: int(c.PageCount)})
	}
	return b, nil
}

// SetBookType changes novel/pro/comic (manual "专业书" marking).
func (s *Store) SetBookType(ctx context.Context, id, typ string) error {
	return affected(s.wq.SetBookType(ctx, sqlcdb.SetBookTypeParams{Type: typ, UpdatedAt: Now(), ID: id}))
}

// TypeCounts returns the number of present books per type.
func (s *Store) TypeCounts(ctx context.Context) (map[string]int, error) {
	rows, err := s.rq.TypeCounts(ctx)
	if err != nil {
		return nil, err
	}
	out := make(map[string]int, len(rows))
	for _, r := range rows {
		out[r.Type] = int(r.N)
	}
	return out, nil
}

// DeleteBook removes a book from the index (progress, bookmarks and chapters
// go with it by cascade). When keepFile is set the book's path is remembered
// so a later scan of its library skips the file that is still on disk.
func (s *Store) DeleteBook(ctx context.Context, b *Book, keepFile bool) error {
	if err := s.deleteBook(ctx, b, keepFile); err != nil {
		return err
	}
	_ = s.record(ctx, "", EntityBook, b.ID)
	return nil
}

func (s *Store) deleteBook(ctx context.Context, b *Book, keepFile bool) error {
	return s.tx(ctx, func(q *sqlcdb.Queries) error {
		if err := affected(q.DeleteBook(ctx, b.ID)); err != nil {
			return err
		}
		if !keepFile {
			return nil
		}
		return q.AddRemovedBook(ctx, sqlcdb.AddRemovedBookParams{
			LibraryID: b.LibraryID, FilePath: b.FilePath, FileHash: b.FileHash, RemovedAt: Now(),
		})
	})
}

// CoverInUse reports whether any book still points at the cover id.
func (s *Store) CoverInUse(ctx context.Context, coverID string) (bool, error) {
	n, err := s.rq.CoverInUse(ctx, coverID)
	return n > 0, err
}

// RemovedPaths returns the library-relative paths the user removed from the
// shelf (see DeleteBook).
func (s *Store) RemovedPaths(ctx context.Context, libraryID string) (map[string]bool, error) {
	ps, err := s.rq.RemovedPaths(ctx, libraryID)
	if err != nil {
		return nil, err
	}
	out := make(map[string]bool, len(ps))
	for _, p := range ps {
		out[p] = true
	}
	return out, nil
}

// ClearRemoved forgets a removed path, so the file is indexed again.
func (s *Store) ClearRemoved(ctx context.Context, libraryID, path string) error {
	return s.wq.ClearRemovedBook(ctx, sqlcdb.ClearRemovedBookParams{LibraryID: libraryID, FilePath: path})
}
