package store

import (
	"context"
	"database/sql"

	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
)

// Library is a registered book directory.
type Library struct {
	ID         string
	Name       string
	Path       string
	Kind       string
	Shared     bool
	CreatedAt  int64
	LastScanAt int64
	LastError  string
	BookCount  int
}

func libraryFrom(r sqlcdb.LibraryByIDRow) *Library {
	return &Library{ID: r.ID, Name: r.Name, Path: r.Path, Kind: r.Kind, Shared: r.Shared == 1,
		CreatedAt: r.CreatedAt, LastScanAt: r.LastScanAt, LastError: r.LastError, BookCount: int(r.BookCount)}
}

// CreateLibrary inserts a library. Path must already be cleaned and absolute.
func (s *Store) CreateLibrary(ctx context.Context, l *Library) error {
	l.ID, l.CreatedAt = NewID(), Now()
	if l.Kind == "" {
		l.Kind = "mixed"
	}
	return conflict(s.wq.CreateLibrary(ctx, sqlcdb.CreateLibraryParams{ID: l.ID, Name: l.Name, Path: l.Path,
		Kind: l.Kind, Shared: b2i(l.Shared), CreatedAt: l.CreatedAt}))
}

// Libraries lists all libraries.
func (s *Store) Libraries(ctx context.Context) ([]Library, error) {
	rows, err := s.rq.Libraries(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]Library, 0, len(rows))
	for _, r := range rows {
		out = append(out, *libraryFrom(sqlcdb.LibraryByIDRow(r)))
	}
	return out, nil
}

// LibraryByID returns one library.
func (s *Store) LibraryByID(ctx context.Context, id string) (*Library, error) {
	r, err := s.rq.LibraryByID(ctx, id)
	if err != nil {
		return nil, notFound(err)
	}
	return libraryFrom(r), nil
}

// LibraryByPath returns the library registered at path.
func (s *Store) LibraryByPath(ctx context.Context, path string) (*Library, error) {
	r, err := s.rq.LibraryByPath(ctx, path)
	if err != nil {
		return nil, notFound(err)
	}
	return libraryFrom(sqlcdb.LibraryByIDRow(r)), nil
}

// DeleteLibrary removes a library and (by cascade) its books.
func (s *Store) DeleteLibrary(ctx context.Context, id string) error {
	return affected(s.wq.DeleteLibrary(ctx, id))
}

// MarkScanned records the end of a scan.
func (s *Store) MarkScanned(ctx context.Context, id string, scanErr error) error {
	msg := ""
	if scanErr != nil {
		msg = scanErr.Error()
	}
	return s.wq.MarkScanned(ctx, sqlcdb.MarkScannedParams{LastScanAt: sql.NullInt64{Int64: Now(), Valid: true},
		LastError: msg, ID: id})
}

// Job is a background task record.
type Job struct {
	ID        string
	Kind      string
	Payload   string
	Status    string
	Progress  float64
	Error     string
	Result    string
	CreatedAt int64
	UpdatedAt int64
}

// CreateJob inserts a queued job.
func (s *Store) CreateJob(ctx context.Context, kind, payload string) (*Job, error) {
	j := &Job{ID: NewID(), Kind: kind, Payload: payload, Status: "queued", CreatedAt: Now()}
	j.UpdatedAt = j.CreatedAt
	err := s.wq.CreateJob(ctx, sqlcdb.CreateJobParams{ID: j.ID, Kind: j.Kind, Payload: j.Payload, Status: j.Status,
		CreatedAt: j.CreatedAt, UpdatedAt: j.UpdatedAt})
	return j, err
}

// UpdateJob sets status, progress, error and result.
func (s *Store) UpdateJob(ctx context.Context, id, status string, progress float64, errMsg, result string) error {
	return s.wq.UpdateJob(ctx, sqlcdb.UpdateJobParams{Status: status, Progress: progress, Error: errMsg,
		Result: result, UpdatedAt: Now(), ID: id})
}

// LatestJob returns the newest job of a kind whose payload equals payload.
func (s *Store) LatestJob(ctx context.Context, kind, payload string) (*Job, error) {
	r, err := s.rq.LatestJob(ctx, sqlcdb.LatestJobParams{Kind: kind, Payload: payload})
	if err != nil {
		return nil, notFound(err)
	}
	return &Job{ID: r.ID, Kind: r.Kind, Payload: r.Payload, Status: r.Status, Progress: r.Progress, Error: r.Error,
		Result: r.Result, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt}, nil
}

// FailStaleJobs marks jobs left running by a previous process as failed.
func (s *Store) FailStaleJobs(ctx context.Context) error {
	return s.wq.FailStaleJobs(ctx, Now())
}
