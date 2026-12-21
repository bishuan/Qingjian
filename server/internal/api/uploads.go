package api

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"strconv"

	"github.com/bishuan/Qingjian/server/internal/fsbrowse"
	"github.com/bishuan/Qingjian/server/internal/library"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/bishuan/Qingjian/server/internal/upload"
	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
)

// multipartOverhead allows for part headers and boundaries on top of the
// file-size limit when the request's Content-Length is checked up front.
const multipartOverhead = 64 << 10

// UploadInput gives the handler the raw request so the multipart body is
// streamed part by part instead of being parsed into memory by huma.
type UploadInput struct {
	req *http.Request
}

// Resolve captures the underlying request.
func (in *UploadInput) Resolve(ctx huma.Context) []error {
	in.req, _ = humachi.Unwrap(ctx)
	return nil
}

// UploadOutput is the indexed book. 201 when it was added, 200 when a book
// with identical content was already on the shelf.
type UploadOutput struct {
	Status int
	Body   struct {
		Status string     `json:"status" enum:"created,exists" doc:"created: a new book was added; exists: identical content was already on the shelf and nothing was stored"`
		Book   BookDetail `json:"book"`
	}
}

// UploadTarget describes where uploads are written.
type UploadTarget struct {
	LibraryID string `json:"libraryId" doc:"Empty until the default library is created by the first upload"`
	Name      string `json:"name"`
	Path      string `json:"path,omitempty" doc:"Only shown to admins"`
	IsDefault bool   `json:"isDefault" doc:"True for the default <data dir>/uploads library"`
}

// UploadSettingsOutput tells clients what they may upload and where it goes.
type UploadSettingsOutput struct {
	Body struct {
		MaxBytes   int64        `json:"maxBytes" doc:"Per-file size limit in bytes"`
		Extensions []string     `json:"extensions" doc:"Accepted file extensions, lower case with the dot"`
		Target     UploadTarget `json:"target"`
		Moved      int          `json:"moved,omitempty" doc:"After a change of the import location: books moved to it"`
		MoveFailed int          `json:"moveFailed,omitempty" doc:"After a change of the import location: books that could not be moved and stayed"`
	}
}

// DirEntry is a sub-directory in the directory browser.
type DirEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

// DirListingOutput lists the sub-directories of one directory.
type DirListingOutput struct {
	Body struct {
		Path      string     `json:"path" doc:"Resolved absolute path"`
		Parent    string     `json:"parent" doc:"Parent directory; empty at the browse root"`
		Root      string     `json:"root" doc:"The browse root (browse_root setting)"`
		Entries   []DirEntry `json:"entries"`
		Truncated bool       `json:"truncated" doc:"More than 1000 sub-directories; only the first are listed"`
	}
}

func (h *handlers) uploadTarget(ctx context.Context, admin bool) (UploadTarget, error) {
	im := h.d.Uploads
	lib, err := im.CurrentTarget(ctx)
	if err != nil {
		return UploadTarget{}, err
	}
	if lib == nil {
		// Default library: report it if it has been created already.
		if l, err := h.d.Store.LibraryByPath(ctx, im.DefaultPath()); err == nil {
			lib = l
		}
	}
	t := UploadTarget{IsDefault: lib == nil || im.IsDefault(lib), Name: upload.DefaultDirName}
	if admin {
		t.Path = im.DefaultPath()
	}
	if lib != nil {
		t.LibraryID, t.Name = lib.ID, lib.Name
		if admin {
			t.Path = lib.Path
		}
	}
	return t, nil
}

func (h *handlers) registerUploads(a huma.API) {
	huma.Register(a, huma.Operation{OperationID: "uploadBook", Method: http.MethodPost, Path: "/api/books/upload",
		Summary: "Upload a book file",
		Description: "Send one file as `multipart/form-data` in the field `file`. The body is streamed to disk " +
			"(never buffered in memory), checked against its extension's magic bytes, written to the upload target " +
			"library under a cleaned, non-colliding name and indexed immediately. Identical content already on the " +
			"shelf is not stored twice: the existing book is returned with `status: exists` and HTTP 200.\n\n" +
			"Errors: 400 malformed request, 413 larger than `maxBytes`, 415 extension not accepted, " +
			"422 content does not match the extension (`errors[0].message` = `content_mismatch`, `value` = detected type) or the file is empty (`empty_file`), 409 the target library is not writable, " +
			"507 the disk is full.",
		Tags: []string{"books"}, Security: secUser, DefaultStatus: http.StatusCreated,
		Responses: map[string]*huma.Response{"200": {Description: "Identical content was already on the shelf",
			Content: map[string]*huma.MediaType{"application/json": {Schema: &huma.Schema{Ref: "#/components/schemas/UploadOutputBody"}}}}},
	}, h.uploadBook)
	// Documented after registration: a request-body schema given to huma.Register
	// would make huma read and validate the whole body before the handler runs,
	// defeating streaming.
	if pi := a.OpenAPI().Paths["/api/books/upload"]; pi != nil && pi.Post != nil {
		pi.Post.RequestBody = &huma.RequestBody{Required: true, Content: map[string]*huma.MediaType{
			"multipart/form-data": {Schema: &huma.Schema{Type: "object", Required: []string{"file"},
				Properties: map[string]*huma.Schema{"file": {Type: "string", Format: "binary",
					Description: "The book file. Accepted: .epub .txt .cbz .cbr .cb7 .pdf .mobi .azw3 .fb2 .zip"}}}},
		}}
	}

	huma.Register(a, huma.Operation{OperationID: "getUploadSettings", Method: http.MethodGet, Path: "/api/uploads/settings",
		Summary: "Upload limits and target library", Tags: []string{"books"}, Security: secUser},
		func(ctx context.Context, _ *struct{}) (*UploadSettingsOutput, error) {
			return h.uploadSettings(ctx)
		})

	huma.Register(a, huma.Operation{OperationID: "updateUploadSettings", Method: http.MethodPut, Path: "/api/uploads/settings",
		Summary: "Change the upload target library", Description: "`libraryId` empty restores the default `<data dir>/uploads` library; " +
			"`path` (instead of `libraryId`) chooses a folder, registering it as a library when it is not one yet. The directory must be writable. " +
			"When the previous location is Qingjian's own (the default library, or a folder that was empty when it was chosen here), " +
			"the books imported there are moved to the new location with their progress and notes, and the old library and folder are removed once empty; " +
			"`moved` says how many books moved and `moveFailed` how many stayed behind.",
		Tags: []string{"books"}, Security: secAdmin},
		func(ctx context.Context, in *struct {
			Body struct {
				LibraryID string `json:"libraryId" maxLength:"64"`
				Path      string `json:"path,omitempty" maxLength:"4096" doc:"A folder to import into, instead of libraryId"`
			}
		}) (*UploadSettingsOutput, error) {
			var (
				mv  *upload.Move
				err error
			)
			if in.Body.Path != "" {
				mv, err = h.d.Uploads.SetTargetPath(ctx, in.Body.Path)
			} else {
				mv, err = h.d.Uploads.SetTarget(ctx, in.Body.LibraryID)
			}
			switch {
			case errors.Is(err, upload.ErrTargetNotWritable):
				return nil, huma.Error422UnprocessableEntity("该书库目录不可写，不能作为导入位置")
			case errors.Is(err, library.ErrNotAbsolute):
				return nil, huma.Error422UnprocessableEntity("请填写绝对路径")
			case errors.Is(err, library.ErrNotDir):
				return nil, huma.Error422UnprocessableEntity("目录不存在或无法读取")
			case errors.Is(err, library.ErrOverlap):
				return nil, huma.Error409Conflict("与已有书库目录重叠：" + err.Error())
			case err != nil:
				return nil, storeErr(h.d, err, "书库")
			}
			out, err := h.uploadSettings(ctx)
			if err != nil {
				return nil, err
			}
			if mv != nil {
				out.Body.Moved, out.Body.MoveFailed = mv.Moved, mv.Failed
			}
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "listDirectories", Method: http.MethodGet, Path: "/api/fs/dirs",
		Summary: "Browse server directories", Description: "Lists the sub-directories of `path` (default: the browse root) for choosing a library path. Confined to the `browse_root` setting (QJ_BROWSE_ROOT, default `/`).",
		Tags: []string{"libraries"}, Security: secAdmin},
		func(ctx context.Context, in *struct {
			Path   string `query:"path" maxLength:"4096" doc:"Absolute directory path; empty for the browse root"`
			Hidden bool   `query:"hidden" doc:"Include directories whose name starts with a dot"`
		}) (*DirListingOutput, error) {
			l, err := fsbrowse.List(h.d.Config.BrowseRoot, in.Path, in.Hidden, 1000)
			switch {
			case errors.Is(err, fsbrowse.ErrNotAbsolute):
				return nil, huma.Error422UnprocessableEntity("请填写绝对路径")
			case errors.Is(err, fsbrowse.ErrOutsideRoot):
				return nil, huma.Error403Forbidden("超出可浏览的范围：" + h.d.Config.BrowseRoot)
			case errors.Is(err, fsbrowse.ErrNotFound):
				return nil, huma.Error404NotFound("目录不存在")
			case errors.Is(err, fsbrowse.ErrNotDir):
				return nil, huma.Error422UnprocessableEntity("不是目录")
			case errors.Is(err, fsbrowse.ErrDenied):
				return nil, huma.Error403Forbidden("没有权限读取该目录")
			case err != nil:
				return nil, internal(h.d, err)
			}
			out := &DirListingOutput{}
			out.Body.Path, out.Body.Parent, out.Body.Root, out.Body.Truncated = l.Path, l.Parent, l.Root, l.Truncated
			out.Body.Entries = make([]DirEntry, 0, len(l.Entries))
			for _, e := range l.Entries {
				out.Body.Entries = append(out.Body.Entries, DirEntry{Name: e.Name, Path: e.Path})
			}
			return out, nil
		})
}

func (h *handlers) uploadSettings(ctx context.Context) (*UploadSettingsOutput, error) {
	t, err := h.uploadTarget(ctx, userFrom(ctx).Role == "admin")
	if err != nil {
		return nil, internal(h.d, err)
	}
	out := &UploadSettingsOutput{}
	out.Body.MaxBytes, out.Body.Extensions, out.Body.Target = h.d.Uploads.MaxBytes(), upload.Extensions, t
	return out, nil
}

func (h *handlers) uploadBook(ctx context.Context, in *UploadInput) (*UploadOutput, error) {
	limit := h.d.Uploads.MaxBytes()
	tooLarge := huma.NewError(http.StatusRequestEntityTooLarge, fmt.Sprintf("文件超过大小上限（%s）", humanBytes(limit)))
	r := in.req
	if r.ContentLength > limit+multipartOverhead {
		return nil, tooLarge
	}
	mediaType, params, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/form-data" || params["boundary"] == "" {
		return nil, huma.Error400BadRequest("请以 multipart/form-data 上传，字段名为 file")
	}
	mr := multipart.NewReader(r.Body, params["boundary"])
	var part *multipart.Part
	var place upload.Placement
	for {
		p, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			return nil, huma.Error400BadRequest("缺少 file 字段")
		}
		if err != nil {
			return nil, huma.Error400BadRequest("无法解析上传内容")
		}
		if p.FormName() == "file" && p.FileName() != "" {
			part = p
			break
		}
		// Fields sent before the file: the series to file it in (系列导入).
		switch p.FormName() {
		case "series", "volume":
			v, err := io.ReadAll(io.LimitReader(p, 1024))
			if err != nil {
				_ = p.Close()
				return nil, huma.Error400BadRequest("无法解析上传内容")
			}
			if p.FormName() == "series" {
				place.Series = string(v)
			} else {
				place.Volume = string(v)
			}
		}
		_ = p.Close()
	}
	defer func() { _ = part.Close() }()

	res, err := h.d.Uploads.Import(ctx, part.FileName(), part, place)
	var mismatch *upload.MismatchError
	switch {
	case err == nil:
	case errors.Is(err, upload.ErrUnsupportedType):
		return nil, huma.NewError(http.StatusUnsupportedMediaType, "不支持的文件格式")
	case errors.As(err, &mismatch):
		msg := "文件内容与扩展名 " + mismatch.Ext + " 不符"
		if mismatch.Detected != "" {
			msg += "（检测到 " + mismatch.Detected + "）"
		}
		// errors[0].message is a stable code for clients; value is the detected type.
		return nil, huma.Error422UnprocessableEntity(msg,
			&huma.ErrorDetail{Message: "content_mismatch", Location: "body.file", Value: mismatch.Detected})
	case errors.Is(err, upload.ErrEmpty):
		return nil, huma.Error422UnprocessableEntity("文件是空的", &huma.ErrorDetail{Message: "empty_file", Location: "body.file"})
	case errors.Is(err, upload.ErrTooLarge):
		return nil, tooLarge
	case errors.Is(err, upload.ErrNoSpace):
		return nil, huma.NewError(http.StatusInsufficientStorage, "服务器磁盘空间不足")
	case errors.Is(err, upload.ErrTargetNotWritable), errors.Is(err, upload.ErrTargetUnavailable):
		h.d.Log.Warn("upload: target", "err", err)
		return nil, huma.Error409Conflict("导入位置不可写，请在设置中更换导入书库")
	case ctx.Err() != nil:
		return nil, huma.Error400BadRequest("上传已中断")
	default:
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			return nil, tooLarge
		}
		if errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, multipart.ErrMessageTooLarge) {
			return nil, huma.Error400BadRequest("上传已中断")
		}
		return nil, internal(h.d, err)
	}
	b := res.Book
	if p, err := h.d.Store.GetProgress(ctx, userFrom(ctx).ID, b.ID); err == nil {
		b.Progress = p
	} else if !errors.Is(err, store.ErrNotFound) {
		return nil, internal(h.d, err)
	}
	out := &UploadOutput{Status: http.StatusCreated}
	out.Body.Status = string(res.Outcome)
	if res.Outcome == upload.Exists {
		out.Status = http.StatusOK
	}
	out.Body.Book = h.detail(b)
	return out, nil
}

func humanBytes(n int64) string {
	const unit = 1024
	if n < unit {
		return strconv.FormatInt(n, 10) + " B"
	}
	div, exp := int64(unit), 0
	for m := n / unit; m >= unit; m /= unit {
		div *= unit
		exp++
	}
	v := float64(n) / float64(div)
	s := strconv.FormatFloat(v, 'f', 1, 64)
	if v == float64(int64(v)) {
		s = strconv.FormatInt(int64(v), 10)
	}
	return s + " " + string("KMGTPE"[exp]) + "B"
}
