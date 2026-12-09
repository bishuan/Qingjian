package store

import (
	"context"
	"database/sql"
	"time"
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
	UpdatedAt int64
}

// GetProgress returns the user's progress for a book.
func (s *Store) GetProgress(ctx context.Context, userID, bookID string) (*Progress, error) {
	p := Progress{BookID: bookID}
	var fin int
	err := s.r.QueryRowContext(ctx, `SELECT locator, percent, chapter, device_id, finished, updated_at
		FROM progress WHERE user_id = ? AND book_id = ?`, userID, bookID).
		Scan(&p.Locator, &p.Percent, &p.Chapter, &p.DeviceID, &fin, &p.UpdatedAt)
	if err != nil {
		return nil, notFound(err)
	}
	p.Finished = fin == 1
	return &p, nil
}

// SaveProgress upserts progress. Last-writer-wins on updated_at: an update
// older than the stored one is ignored and the stored row is returned.
func (s *Store) SaveProgress(ctx context.Context, userID string, p *Progress) (*Progress, error) {
	if p.UpdatedAt == 0 {
		p.UpdatedAt = Now()
	}
	_, err := s.w.ExecContext(ctx, `
		INSERT INTO progress (user_id, book_id, locator, percent, chapter, device_id, finished, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, book_id) DO UPDATE SET locator = excluded.locator, percent = excluded.percent,
			chapter = excluded.chapter, device_id = excluded.device_id, finished = excluded.finished,
			updated_at = excluded.updated_at
		WHERE excluded.updated_at >= progress.updated_at`,
		userID, p.BookID, p.Locator, p.Percent, p.Chapter, p.DeviceID, b2i(p.Finished), p.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return s.GetProgress(ctx, userID, p.BookID)
}

// AddReadingTime accumulates seconds read on a day (client local date).
func (s *Store) AddReadingTime(ctx context.Context, userID, bookID, day string, seconds int) error {
	if seconds <= 0 {
		return nil
	}
	_, err := s.w.ExecContext(ctx, `INSERT INTO reading_sessions (user_id, book_id, day, seconds) VALUES (?, ?, ?, ?)
		ON CONFLICT(user_id, book_id, day) DO UPDATE SET seconds = seconds + excluded.seconds`, userID, bookID, day, seconds)
	return err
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
	rows, err := s.r.QueryContext(ctx, `SELECT day, sum(seconds) FROM reading_sessions WHERE user_id = ? GROUP BY day`, userID)
	if err != nil {
		return Stats{}, err
	}
	defer func() { _ = rows.Close() }()
	days := map[string]int{}
	for rows.Next() {
		var d string
		var n int
		if err := rows.Scan(&d, &n); err != nil {
			return Stats{}, err
		}
		days[d] = n
	}
	if err := rows.Err(); err != nil {
		return Stats{}, err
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
	rows, err := s.r.QueryContext(ctx, `SELECT id, book_id, locator, label, updated_at FROM bookmarks
		WHERE user_id = ? AND book_id = ? AND deleted_at IS NULL ORDER BY updated_at`, userID, bookID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []Bookmark
	for rows.Next() {
		var b Bookmark
		if err := rows.Scan(&b.ID, &b.BookID, &b.Locator, &b.Label, &b.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// SaveBookmark inserts or updates a bookmark (the id may come from the client).
func (s *Store) SaveBookmark(ctx context.Context, userID string, b *Bookmark) error {
	if b.ID == "" {
		b.ID = NewID()
	}
	b.UpdatedAt = Now()
	res, err := s.w.ExecContext(ctx, `INSERT INTO bookmarks (id, user_id, book_id, locator, label, updated_at) VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET locator = excluded.locator, label = excluded.label, updated_at = excluded.updated_at,
			deleted_at = NULL WHERE bookmarks.user_id = excluded.user_id`,
		b.ID, userID, b.BookID, b.Locator, b.Label, b.UpdatedAt)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound // id belongs to another user
	}
	return nil
}

// DeleteBookmark tombstones a bookmark.
func (s *Store) DeleteBookmark(ctx context.Context, userID, id string) error {
	res, err := s.w.ExecContext(ctx, `UPDATE bookmarks SET deleted_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
		Now(), Now(), id, userID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

var _ = sql.ErrNoRows
