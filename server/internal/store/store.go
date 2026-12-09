// Package store is the data-access layer: hand-written SQL over database/sql,
// one file per aggregate. It knows nothing about HTTP.
package store

import (
	"database/sql"
	"errors"
	"time"

	"github.com/bishuan/Qingjian/server/internal/db"
	"github.com/google/uuid"
)

// ErrNotFound is returned when a row does not exist.
var ErrNotFound = errors.New("not found")

// ErrConflict is returned on a uniqueness violation.
var ErrConflict = errors.New("conflict")

// Store wraps the database pools.
type Store struct {
	r *sql.DB
	w *sql.DB
}

// New creates a Store.
func New(d *db.DB) *Store { return &Store{r: d.R, w: d.W} }

// NewID returns a time-ordered UUIDv7 string.
func NewID() string { return uuid.Must(uuid.NewV7()).String() }

// Now is the store's clock in unix milliseconds (overridable in tests).
var Now = func() int64 { return time.Now().UnixMilli() }

func notFound(err error) error {
	if errors.Is(err, sql.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

func b2i(b bool) int {
	if b {
		return 1
	}
	return 0
}
