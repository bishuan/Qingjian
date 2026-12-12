// Package store is the data-access layer. The SQL lives in queries/*.sql and
// is compiled by sqlc into the typed sqlcdb package (`make sqlc`); this
// package maps those rows to the domain types, one file per aggregate. It
// knows nothing about HTTP.
package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/db"
	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
	"github.com/google/uuid"
)

// ErrNotFound is returned when a row does not exist.
var ErrNotFound = errors.New("not found")

// ErrConflict is returned on a uniqueness violation.
var ErrConflict = errors.New("conflict")

// Store wraps the database pools: reads go to the read pool, writes to the
// single-connection write pool.
type Store struct {
	w  *sql.DB
	rq *sqlcdb.Queries
	wq *sqlcdb.Queries
	// onChange is told about every change recorded in the sync log.
	onChange ChangeFunc
}

// New creates a Store.
func New(d *db.DB) *Store { return &Store{w: d.W, rq: sqlcdb.New(d.R), wq: sqlcdb.New(d.W)} }

// tx runs fn with write queries bound to one transaction.
func (s *Store) tx(ctx context.Context, fn func(q *sqlcdb.Queries) error) error {
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	if err := fn(s.wq.WithTx(tx)); err != nil {
		return err
	}
	return tx.Commit()
}

// affected turns "no row changed" into ErrNotFound.
func affected(n int64, err error) error {
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

func conflict(err error) error {
	if err != nil && strings.Contains(err.Error(), "UNIQUE") {
		return ErrConflict
	}
	return err
}

// NewID returns a time-ordered UUIDv7 string.
func NewID() string { return uuid.Must(uuid.NewV7()).String() }

// Now is the store's clock in unix milliseconds: the hybrid logical clock
// (sync.go), so stamps never go backwards (overridable in tests).
var Now = func() int64 { return Clock.Now() }

func notFound(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func b2i(b bool) int64 {
	if b {
		return 1
	}
	return 0
}
