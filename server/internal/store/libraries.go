package store

import (
	"context"
	"database/sql"
	"strings"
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

const libCols = `l.id, l.name, l.path, l.kind, l.shared, l.created_at, coalesce(l.last_scan_at, 0), l.last_error,
	(SELECT count(*) FROM books b WHERE b.library_id = l.id AND b.missing = 0)`

func scanLibrary(row interface{ Scan(...any) error }) (*Library, error) {
	var l Library
	var shared int
	if err := row.Scan(&l.ID, &l.Name, &l.Path, &l.Kind, &shared, &l.CreatedAt, &l.LastScanAt, &l.LastError, &l.BookCount); err != nil {
		return nil, notFound(err)
	}
	l.Shared = shared == 1
	return &l, nil
}

// CreateLibrary inserts a library. Path must already be cleaned and absolute.
func (s *Store) CreateLibrary(ctx context.Context, l *Library) error {
	l.ID, l.CreatedAt = NewID(), Now()
	if l.Kind == "" {
		l.Kind = "mixed"
	}
	_, err := s.w.ExecContext(ctx,
		`INSERT INTO libraries (id, name, path, kind, shared, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
		l.ID, l.Name, l.Path, l.Kind, b2i(l.Shared), l.CreatedAt)
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return ErrConflict
	}
	return err
}

// Libraries lists all libraries.
func (s *Store) Libraries(ctx context.Context) ([]Library, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT `+libCols+` FROM libraries l ORDER BY l.created_at`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []Library
	for rows.Next() {
		l, err := scanLibrary(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *l)
	}
	return out, rows.Err()
}

// LibraryByID returns one library.
func (s *Store) LibraryByID(ctx context.Context, id string) (*Library, error) {
	return scanLibrary(s.r.QueryRowContext(ctx, `SELECT `+libCols+` FROM libraries l WHERE l.id = ?`, id))
}

// LibraryByPath returns the library registered at path.
func (s *Store) LibraryByPath(ctx context.Context, path string) (*Library, error) {
	return scanLibrary(s.r.QueryRowContext(ctx, `SELECT `+libCols+` FROM libraries l WHERE l.path = ?`, path))
}

// DeleteLibrary removes a library and (by cascade) its books.
func (s *Store) DeleteLibrary(ctx context.Context, id string) error {
	res, err := s.w.ExecContext(ctx, `DELETE FROM libraries WHERE id = ?`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// MarkScanned records the end of a scan.
func (s *Store) MarkScanned(ctx context.Context, id string, scanErr error) error {
	msg := ""
	if scanErr != nil {
		msg = scanErr.Error()
	}
	_, err := s.w.ExecContext(ctx, `UPDATE libraries SET last_scan_at = ?, last_error = ? WHERE id = ?`, Now(), msg, id)
	return err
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
	_, err := s.w.ExecContext(ctx,
		`INSERT INTO jobs (id, kind, payload, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
		j.ID, j.Kind, j.Payload, j.Status, j.CreatedAt, j.UpdatedAt)
	return j, err
}

// UpdateJob sets status, progress, error and result.
func (s *Store) UpdateJob(ctx context.Context, id, status string, progress float64, errMsg, result string) error {
	_, err := s.w.ExecContext(ctx,
		`UPDATE jobs SET status = ?, progress = ?, error = ?, result = ?, updated_at = ?,
		 attempts = attempts + CASE WHEN ? = 'running' AND status <> 'running' THEN 1 ELSE 0 END WHERE id = ?`,
		status, progress, errMsg, result, Now(), status, id)
	return err
}

// LatestJob returns the newest job of a kind whose payload equals payload.
func (s *Store) LatestJob(ctx context.Context, kind, payload string) (*Job, error) {
	var j Job
	err := s.r.QueryRowContext(ctx, `SELECT id, kind, payload, status, progress, error, result, created_at, updated_at
		FROM jobs WHERE kind = ? AND payload = ? ORDER BY created_at DESC LIMIT 1`, kind, payload).
		Scan(&j.ID, &j.Kind, &j.Payload, &j.Status, &j.Progress, &j.Error, &j.Result, &j.CreatedAt, &j.UpdatedAt)
	if err != nil {
		return nil, notFound(err)
	}
	return &j, nil
}

// FailStaleJobs marks jobs left running by a previous process as failed.
func (s *Store) FailStaleJobs(ctx context.Context) error {
	_, err := s.w.ExecContext(ctx, `UPDATE jobs SET status = 'failed', error = 'interrupted by restart', updated_at = ?
		WHERE status IN ('queued', 'running')`, Now())
	return err
}

var _ = sql.ErrNoRows
