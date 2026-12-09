package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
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

const bookCols = `b.id, b.library_id, b.type, b.format, b.title, b.authors, b.series, b.lang, b.direction,
	b.file_path, b.file_hash, b.size, b.mod_time, b.page_count, b.cover_id, b.meta_json, b.missing,
	b.added_at, b.updated_at, l.path`

func scanBook(row interface{ Scan(...any) error }, extra ...any) (*Book, error) {
	var b Book
	var authors string
	var missing int
	dest := []any{&b.ID, &b.LibraryID, &b.Type, &b.Format, &b.Title, &authors, &b.Series, &b.Lang, &b.Direction,
		&b.FilePath, &b.FileHash, &b.Size, &b.ModTime, &b.PageCount, &b.CoverID, &b.MetaJSON, &missing,
		&b.AddedAt, &b.UpdatedAt, &b.LibraryDir}
	if err := row.Scan(append(dest, extra...)...); err != nil {
		return nil, notFound(err)
	}
	_ = json.Unmarshal([]byte(authors), &b.Authors)
	b.Missing = missing == 1
	return &b, nil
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
	tx, err := s.w.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	now := Now()
	if b.ID == "" {
		var id string
		err := tx.QueryRowContext(ctx, `SELECT id FROM books WHERE library_id = ? AND file_path = ?`, b.LibraryID, b.FilePath).Scan(&id)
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
	_, err = tx.ExecContext(ctx, `
		INSERT INTO books (id, library_id, type, format, title, authors, series, lang, direction, file_path, file_hash,
			size, mod_time, page_count, cover_id, meta_json, missing, added_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
		ON CONFLICT(id) DO UPDATE SET library_id = excluded.library_id, type = excluded.type, format = excluded.format,
			title = excluded.title, authors = excluded.authors, series = excluded.series, lang = excluded.lang,
			direction = excluded.direction, file_path = excluded.file_path, file_hash = excluded.file_hash,
			size = excluded.size, mod_time = excluded.mod_time, page_count = excluded.page_count,
			cover_id = excluded.cover_id, meta_json = excluded.meta_json, missing = 0, updated_at = excluded.updated_at`,
		b.ID, b.LibraryID, b.Type, b.Format, b.Title, authorsJSON(b.Authors), b.Series, b.Lang, b.Direction, b.FilePath,
		b.FileHash, b.Size, b.ModTime, b.PageCount, b.CoverID, b.MetaJSON, b.AddedAt, b.UpdatedAt)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM chapters WHERE book_id = ?`, b.ID); err != nil {
		return err
	}
	for i, c := range b.Chapters {
		if _, err := tx.ExecContext(ctx, `INSERT INTO chapters (book_id, idx, title, href, page_count) VALUES (?, ?, ?, ?, ?)`,
			b.ID, i, c.Title, c.Href, c.PageCount); err != nil {
			return err
		}
	}
	return tx.Commit()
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
	rows, err := s.r.QueryContext(ctx, `SELECT id, file_path, size, mod_time, file_hash, missing FROM books WHERE library_id = ?`, libraryID)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]FileState{}
	for rows.Next() {
		var p string
		var st FileState
		var missing int
		if err := rows.Scan(&st.ID, &p, &st.Size, &st.ModTime, &st.Hash, &missing); err != nil {
			return nil, err
		}
		st.Missing = missing == 1
		out[p] = st
	}
	return out, rows.Err()
}

// BookByHash returns a present (non-missing) book with the given content hash.
func (s *Store) BookByHash(ctx context.Context, hash string) (*Book, error) {
	return scanBook(s.r.QueryRowContext(ctx, `SELECT `+bookCols+` FROM books b JOIN libraries l ON l.id = b.library_id
		WHERE b.file_hash = ? ORDER BY b.missing, b.added_at LIMIT 1`, hash))
}

// MoveBook re-points an existing book to a new location (file renamed or moved).
func (s *Store) MoveBook(ctx context.Context, id, libraryID, path string, size, modTime int64) error {
	_, err := s.w.ExecContext(ctx, `UPDATE books SET library_id = ?, file_path = ?, size = ?, mod_time = ?, missing = 0, updated_at = ? WHERE id = ?`,
		libraryID, path, size, modTime, Now(), id)
	return err
}

// SetCoverIfMissing sets the cover of a book that has none. It reports
// whether the book was updated.
func (s *Store) SetCoverIfMissing(ctx context.Context, id, coverID string) (bool, error) {
	res, err := s.w.ExecContext(ctx, `UPDATE books SET cover_id = ?, updated_at = ? WHERE id = ? AND cover_id = ''`, coverID, Now(), id)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// TouchBook updates size/mtime of an unchanged-content file and clears missing.
func (s *Store) TouchBook(ctx context.Context, id string, size, modTime int64) error {
	_, err := s.w.ExecContext(ctx, `UPDATE books SET size = ?, mod_time = ?, missing = 0 WHERE id = ?`, size, modTime, id)
	return err
}

// SetMissing flags books whose files disappeared. Missing books are hidden but
// keep progress, so they come back intact when the file reappears.
func (s *Store) SetMissing(ctx context.Context, ids []string) error {
	for _, id := range ids {
		if _, err := s.w.ExecContext(ctx, `UPDATE books SET missing = 1, updated_at = ? WHERE id = ?`, Now(), id); err != nil {
			return err
		}
	}
	return nil
}

// BookFilter narrows ListBooks.
type BookFilter struct {
	Type   string // novel / pro / comic, empty for all
	Query  string // title / author substring
	UserID string // joins this user's progress
}

// ListBooks returns present books with the user's progress.
func (s *Store) ListBooks(ctx context.Context, f BookFilter) ([]Book, error) {
	q := `SELECT ` + bookCols + `, p.locator, p.percent, p.chapter, p.finished, p.updated_at
		FROM books b JOIN libraries l ON l.id = b.library_id
		LEFT JOIN progress p ON p.book_id = b.id AND p.user_id = ?
		WHERE b.missing = 0`
	args := []any{f.UserID}
	if f.Type != "" {
		q += ` AND b.type = ?`
		args = append(args, f.Type)
	}
	if f.Query != "" {
		q += ` AND (b.title LIKE ? OR b.authors LIKE ? OR b.series LIKE ?)`
		like := "%" + strings.ReplaceAll(f.Query, "%", `\%`) + "%"
		args = append(args, like, like, like)
	}
	q += ` ORDER BY coalesce(p.updated_at, 0) DESC, b.added_at DESC, b.title`
	rows, err := s.r.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	var out []Book
	for rows.Next() {
		var loc, ch sql.NullString
		var pct sql.NullFloat64
		var fin, upd sql.NullInt64
		b, err := scanBook(rows, &loc, &pct, &ch, &fin, &upd)
		if err != nil {
			return nil, err
		}
		if loc.Valid {
			b.Progress = &Progress{BookID: b.ID, Locator: loc.String, Percent: pct.Float64, Chapter: ch.String,
				Finished: fin.Int64 == 1, UpdatedAt: upd.Int64}
		}
		out = append(out, *b)
	}
	return out, rows.Err()
}

// BookByID returns a book with its chapters.
func (s *Store) BookByID(ctx context.Context, id string) (*Book, error) {
	b, err := scanBook(s.r.QueryRowContext(ctx, `SELECT `+bookCols+` FROM books b JOIN libraries l ON l.id = b.library_id WHERE b.id = ?`, id))
	if err != nil {
		return nil, err
	}
	rows, err := s.r.QueryContext(ctx, `SELECT idx, title, href, page_count FROM chapters WHERE book_id = ? ORDER BY idx`, id)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var c Chapter
		if err := rows.Scan(&c.Idx, &c.Title, &c.Href, &c.PageCount); err != nil {
			return nil, err
		}
		b.Chapters = append(b.Chapters, c)
	}
	return b, rows.Err()
}

// SetBookType changes novel/pro/comic (manual "专业书" marking).
func (s *Store) SetBookType(ctx context.Context, id, typ string) error {
	res, err := s.w.ExecContext(ctx, `UPDATE books SET type = ?, updated_at = ? WHERE id = ?`, typ, Now(), id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// TypeCounts returns the number of present books per type.
func (s *Store) TypeCounts(ctx context.Context) (map[string]int, error) {
	rows, err := s.r.QueryContext(ctx, `SELECT type, count(*) FROM books WHERE missing = 0 GROUP BY type`)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	out := map[string]int{}
	for rows.Next() {
		var t string
		var n int
		if err := rows.Scan(&t, &n); err != nil {
			return nil, err
		}
		out[t] = n
	}
	return out, rows.Err()
}
