package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/bishuan/Qingjian/server/internal/library"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/danielgtaylor/huma/v2"
)

// ScanStatus is the latest scan job of a library.
type ScanStatus struct {
	Status   string          `json:"status" enum:"idle,queued,running,done,failed"`
	Progress float64         `json:"progress"`
	Error    string          `json:"error,omitempty"`
	Result   *library.Result `json:"result,omitempty"`
	At       int64           `json:"at" doc:"Unix ms of the last update"`
}

// Library is a book directory.
type Library struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	Path       string     `json:"path"`
	Kind       string     `json:"kind" enum:"books,comics,mixed"`
	Shared     bool       `json:"shared"`
	BookCount  int        `json:"bookCount"`
	LastScanAt int64      `json:"lastScanAt" doc:"Unix ms, 0 if never scanned"`
	LastError  string     `json:"lastError,omitempty"`
	Scan       ScanStatus `json:"scan"`
}

func (h *handlers) toLibrary(ctx context.Context, l *store.Library) Library {
	out := Library{ID: l.ID, Name: l.Name, Path: l.Path, Kind: l.Kind, Shared: l.Shared, BookCount: l.BookCount,
		LastScanAt: l.LastScanAt, LastError: l.LastError, Scan: ScanStatus{Status: "idle"}}
	if j, err := h.d.Store.LatestJob(ctx, "scan", l.ID); err == nil {
		out.Scan = ScanStatus{Status: j.Status, Progress: j.Progress, Error: j.Error, At: j.UpdatedAt}
		var r library.Result
		if json.Unmarshal([]byte(j.Result), &r) == nil && j.Status == "done" {
			out.Scan.Result = &r
		}
	}
	if h.d.Library.Scanning(l.ID) && out.Scan.Status != "running" {
		out.Scan.Status = "queued"
	}
	return out
}

// LibraryOutput wraps one library.
type LibraryOutput struct{ Body Library }

// LibrariesOutput lists libraries.
type LibrariesOutput struct {
	Body struct {
		Libraries []Library `json:"libraries"`
	}
}

// LibraryIDInput addresses a library.
type LibraryIDInput struct {
	ID string `path:"id"`
}

func (h *handlers) registerLibraries(a huma.API) {
	tags := []string{"libraries"}
	huma.Register(a, huma.Operation{OperationID: "listLibraries", Method: http.MethodGet, Path: "/api/libraries",
		Summary: "List book directories", Tags: tags, Security: secAdmin},
		func(ctx context.Context, _ *struct{}) (*LibrariesOutput, error) {
			libs, err := h.d.Store.Libraries(ctx)
			if err != nil {
				return nil, internal(h.d, err)
			}
			out := &LibrariesOutput{}
			out.Body.Libraries = []Library{}
			for i := range libs {
				out.Body.Libraries = append(out.Body.Libraries, h.toLibrary(ctx, &libs[i]))
			}
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "createLibrary", Method: http.MethodPost, Path: "/api/libraries",
		Summary: "Add a book directory", Description: "The path must be an absolute directory readable by the server (e.g. the /books mount). A scan starts immediately.",
		Tags: tags, Security: secAdmin, DefaultStatus: http.StatusCreated},
		func(ctx context.Context, in *struct {
			Body struct {
				Name   string `json:"name,omitempty" maxLength:"64"`
				Path   string `json:"path" minLength:"1" maxLength:"4096"`
				Kind   string `json:"kind,omitempty" enum:"books,comics,mixed" default:"mixed"`
				Shared *bool  `json:"shared,omitempty" doc:"Shared with all users (multi-user mode)"`
			}
		}) (*LibraryOutput, error) {
			shared := true
			if in.Body.Shared != nil {
				shared = *in.Body.Shared
			}
			l, err := h.d.Library.Add(ctx, in.Body.Name, in.Body.Path, in.Body.Kind, shared)
			switch {
			case errors.Is(err, library.ErrNotAbsolute):
				return nil, huma.Error422UnprocessableEntity("请填写绝对路径，例如 /books")
			case errors.Is(err, library.ErrNotDir):
				return nil, huma.Error422UnprocessableEntity("目录不存在或无法读取")
			case errors.Is(err, library.ErrOverlap):
				return nil, huma.Error409Conflict("与已有书库目录重叠：" + err.Error())
			case err != nil:
				return nil, storeErr(h.d, err, "书库")
			}
			full, err := h.d.Store.LibraryByID(ctx, l.ID)
			if err != nil {
				return nil, internal(h.d, err)
			}
			return &LibraryOutput{Body: h.toLibrary(ctx, full)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "deleteLibrary", Method: http.MethodDelete, Path: "/api/libraries/{id}",
		Summary: "Remove a book directory", Description: "Removes the library and its books from the index. Files on disk are never touched.",
		Tags: tags, Security: secAdmin, DefaultStatus: http.StatusNoContent},
		func(ctx context.Context, in *LibraryIDInput) (*struct{}, error) {
			if err := h.d.Library.Remove(ctx, in.ID); err != nil {
				return nil, storeErr(h.d, err, "书库")
			}
			return nil, nil
		})

	huma.Register(a, huma.Operation{OperationID: "scanLibrary", Method: http.MethodPost, Path: "/api/libraries/{id}/scan",
		Summary: "Scan a book directory now", Tags: tags, Security: secAdmin, DefaultStatus: http.StatusAccepted},
		func(ctx context.Context, in *LibraryIDInput) (*LibraryOutput, error) {
			l, err := h.d.Store.LibraryByID(ctx, in.ID)
			if err != nil {
				return nil, storeErr(h.d, err, "书库")
			}
			h.d.Library.Enqueue(l.ID)
			return &LibraryOutput{Body: h.toLibrary(ctx, l)}, nil
		})
}
