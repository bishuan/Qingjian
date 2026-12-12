package store

import (
	"context"
	"database/sql"
	"time"

	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
)

// Progress is a user's position in a book.
type Progress struct {
	BookID    string
	Locator   string // EPUB CFI, or the page number for comics
	Percent   float64
	Chapter   string
	DeviceID  string
	Finished  bool
	UpdatedAt int64
}

// Bookmark is a saved position.
type Bookmark struct {
	ID        string
	BookID    string
	Locator   string
	Label     string
	Chapter   string
	Percent   float64
	CreatedAt int64
	UpdatedAt int64
}

// GetProgress returns the user's progress for a book.
func (s *Store) GetProgress(ctx context.Context, userID, bookID string) (*Progress, error) {
	r, err := s.rq.GetProgress(ctx, sqlcdb.GetProgressParams{UserID: userID, BookID: bookID})
	if err != nil {
		return nil, notFound(err)
	}
	return &Progress{BookID: bookID, Locator: r.Locator, Percent: r.Percent, Chapter: r.Chapter,
		DeviceID: r.DeviceID, Finished: r.Finished == 1, UpdatedAt: r.UpdatedAt}, nil
}

// SaveProgress upserts progress. Last-writer-wins on updated_at: an update
// older than the stored one is ignored and the stored row is returned.
func (s *Store) SaveProgress(ctx context.Context, userID string, p *Progress) (*Progress, error) {
	if p.UpdatedAt == 0 {
		p.UpdatedAt = Now()
	}
	observe(p.UpdatedAt)
	n, err := s.wq.SaveProgress(ctx, sqlcdb.SaveProgressParams{UserID: userID, BookID: p.BookID, Locator: p.Locator,
		Percent: p.Percent, Chapter: p.Chapter, DeviceID: p.DeviceID, Finished: b2i(p.Finished),
		UpdatedAt: p.UpdatedAt})
	if err != nil {
		return nil, err
	}
	if n > 0 {
		_ = s.record(ctx, userID, EntityProgress, p.BookID)
	}
	return s.ProgressForSync(ctx, userID, p.BookID)
}

// AddReadingTime accumulates seconds read on a day (client local date).
func (s *Store) AddReadingTime(ctx context.Context, userID, bookID, day string, seconds int) error {
	if seconds <= 0 {
		return nil
	}
	return s.wq.AddReadingTime(ctx, sqlcdb.AddReadingTimeParams{UserID: userID, BookID: bookID, Day: day,
		Seconds: int64(seconds)})
}

// Stats summarises reading time.
type Stats struct {
	TodaySeconds int
	WeekSeconds  int
	StreakDays   int
}

// ReadingStats computes today / last-7-days totals and the streak of
// consecutive days (ending today or yesterday) with any reading.
func (s *Store) ReadingStats(ctx context.Context, userID string, today time.Time) (Stats, error) {
	rows, err := s.rq.ReadingDays(ctx, userID)
	if err != nil {
		return Stats{}, err
	}
	days := make(map[string]int, len(rows))
	for _, r := range rows {
		days[r.Day] = int(r.Seconds)
	}
	const layout = "2006-01-02"
	var st Stats
	st.TodaySeconds = days[today.Format(layout)]
	for i := 0; i < 7; i++ {
		st.WeekSeconds += days[today.AddDate(0, 0, -i).Format(layout)]
	}
	d := today
	if days[d.Format(layout)] == 0 {
		d = d.AddDate(0, 0, -1)
	}
	for days[d.Format(layout)] > 0 {
		st.StreakDays++
		d = d.AddDate(0, 0, -1)
	}
	return st, nil
}

// Bookmarks lists live bookmarks of a book.
func (s *Store) Bookmarks(ctx context.Context, userID, bookID string) ([]Bookmark, error) {
	rows, err := s.rq.Bookmarks(ctx, sqlcdb.BookmarksParams{UserID: userID, BookID: bookID})
	if err != nil {
		return nil, err
	}
	var out []Bookmark
	for _, r := range rows {
		out = append(out, Bookmark{ID: r.ID, BookID: r.BookID, Locator: r.Locator, Label: r.Label, Chapter: r.Chapter,
			Percent: r.Percent, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt})
	}
	return out, nil
}

// SaveBookmark inserts or updates a bookmark (the id may come from the
// client). Last writer wins on UpdatedAt (0 means now); b is overwritten with
// what is stored. An id that belongs to another user, or another book, is
// ErrNotFound.
func (s *Store) SaveBookmark(ctx context.Context, userID string, b *Bookmark) error {
	if b.ID == "" {
		b.ID = NewID()
	}
	if b.UpdatedAt == 0 {
		b.UpdatedAt = Now()
	}
	observe(b.UpdatedAt)
	if b.CreatedAt == 0 || b.CreatedAt > b.UpdatedAt {
		b.CreatedAt = b.UpdatedAt
	}
	n, err := s.wq.SaveBookmark(ctx, sqlcdb.SaveBookmarkParams{ID: b.ID, UserID: userID, BookID: b.BookID,
		Locator: b.Locator, Label: b.Label, Chapter: b.Chapter, Percent: b.Percent, CreatedAt: b.CreatedAt,
		UpdatedAt: b.UpdatedAt})
	if err != nil {
		if isForeignKey(err) {
			return ErrNotFound
		}
		return err
	}
	stored, err := s.BookmarkForSync(ctx, userID, b.ID)
	if err != nil || stored.BookID != b.BookID {
		return ErrNotFound
	}
	if n > 0 {
		_ = s.record(ctx, userID, EntityBookmark, b.ID)
	}
	*b = stored.Bookmark
	return nil
}

// DeleteBookmark tombstones a bookmark now.
func (s *Store) DeleteBookmark(ctx context.Context, userID, id string) error {
	return s.DeleteBookmarkAt(ctx, userID, id, 0)
}

// DeleteBookmarkAt tombstones a bookmark as of `at` (0: now).
func (s *Store) DeleteBookmarkAt(ctx context.Context, userID, id string, at int64) error {
	if at == 0 {
		at = Now()
	}
	observe(at)
	if err := affected(s.wq.DeleteBookmark(ctx, sqlcdb.DeleteBookmarkParams{Now: sql.NullInt64{Int64: at, Valid: true},
		ID: id, UserID: userID})); err != nil {
		return err
	}
	_ = s.record(ctx, userID, EntityBookmark, id)
	return nil
}
