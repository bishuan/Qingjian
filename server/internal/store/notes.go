package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
)

// Annotation kinds: a plain highlight (划线), a highlight with the reader's
// own thought (笔记 / 想法), and an AI explanation saved as a note.
const (
	KindHighlight = "highlight"
	KindNote      = "note"
	KindAI        = "ai"
)

// Annotation is a marked passage of a book.
type Annotation struct {
	ID        string
	BookID    string
	BookTitle string // joined
	Kind      string
	Locator   string // EPUB CFI range
	Chapter   string
	Quote     string
	Body      string
	Color     string
	Tags      []string
	Position  float64 // 0..1 through the book
	CreatedAt int64
	UpdatedAt int64
	// When the text (body, kind, tags) and the colour last changed (hybrid
	// logical clock). 0 on a save: inferred from what is stored (see
	// FillStamps).
	TextAt  int64
	ColorAt int64
}

// SameText reports whether two annotations carry the same text fields.
func SameText(a, b *Annotation) bool {
	return a.Body == b.Body && a.Kind == b.Kind && tagsJSON(a.Tags) == tagsJSON(b.Tags)
}

// FillStamps fills in the per-field stamps a save did not give: a field that
// is the same as stored keeps its stamp, a changed one takes the save's time.
// A REST client edits the version it read, so this tells a colour change
// from a text change; sync clients send their own stamps.
func FillStamps(a *Annotation, stored *Annotation) {
	if a.TextAt == 0 {
		a.TextAt = a.UpdatedAt
		if stored != nil && SameText(a, stored) {
			a.TextAt = stored.TextAt
		}
	}
	if a.ColorAt == 0 {
		a.ColorAt = a.UpdatedAt
		if stored != nil && a.Color == stored.Color {
			a.ColorAt = stored.ColorAt
		}
	}
	if a.TextAt > a.UpdatedAt {
		a.TextAt = a.UpdatedAt
	}
	if a.ColorAt > a.UpdatedAt {
		a.ColorAt = a.UpdatedAt
	}
}

// Idea is a 灵感: a short thought, optionally with the passage it came from.
type Idea struct {
	ID        string
	BookID    string // empty when the idea has no source (or the book was removed)
	BookTitle string // joined
	Kind      string // text / sticky / voice
	Body      string
	Locator   string
	Chapter   string
	Quote     string
	CreatedAt int64
	UpdatedAt int64
}

// NoteFilter narrows a list; empty fields are ignored.
type NoteFilter struct {
	BookID string
	Kind   string // annotations only
	Query  string
}

func tagsJSON(tags []string) string {
	if tags == nil {
		tags = []string{}
	}
	j, _ := json.Marshal(tags)
	return string(j)
}

func parseTags(s string) []string {
	out := []string{}
	_ = json.Unmarshal([]byte(s), &out)
	return out
}

// SaveAnnotation inserts or updates an annotation; the id may come from the
// client (offline creation). Last writer wins on UpdatedAt (0 means now): an
// older update leaves the stored row alone and a is overwritten with it, so
// the caller returns what is stored. An id owned by another user, or by
// another book, is ErrNotFound.
func (s *Store) SaveAnnotation(ctx context.Context, userID string, a *Annotation) error {
	if a.ID == "" {
		a.ID = NewID()
	}
	if a.UpdatedAt == 0 {
		a.UpdatedAt = Now()
	}
	observe(a.UpdatedAt)
	if a.CreatedAt == 0 || a.CreatedAt > a.UpdatedAt {
		a.CreatedAt = a.UpdatedAt
	}
	if a.TextAt == 0 || a.ColorAt == 0 {
		prev, err := s.annotation(ctx, userID, a.ID, true)
		if err != nil && !errors.Is(err, ErrNotFound) {
			return err
		}
		FillStamps(a, prev)
	} else {
		FillStamps(a, nil)
	}
	n, err := s.wq.SaveAnnotation(ctx, sqlcdb.SaveAnnotationParams{ID: a.ID, UserID: userID, BookID: a.BookID,
		Kind: a.Kind, Locator: a.Locator, Chapter: a.Chapter, Quote: a.Quote, Body: a.Body, Color: a.Color,
		Tags: tagsJSON(a.Tags), Position: a.Position, CreatedAt: a.CreatedAt, UpdatedAt: a.UpdatedAt,
		TextAt: a.TextAt, ColorAt: a.ColorAt})
	if err != nil {
		if isForeignKey(err) {
			return ErrNotFound
		}
		return err
	}
	stored, err := s.annotation(ctx, userID, a.ID, true)
	if n == 0 && (err != nil || stored.BookID != a.BookID) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if n > 0 {
		_ = s.record(ctx, userID, EntityAnnotation, a.ID)
	}
	*a = *stored
	return nil
}

// Annotation returns one live annotation of the user.
func (s *Store) Annotation(ctx context.Context, userID, id string) (*Annotation, error) {
	return s.annotation(ctx, userID, id, false)
}

func (s *Store) annotation(ctx context.Context, userID, id string, write bool) (*Annotation, error) {
	q := s.rq
	if write { // read our own write on the writer connection
		q = s.wq
	}
	r, err := q.AnnotationByID(ctx, sqlcdb.AnnotationByIDParams{ID: id, UserID: userID})
	if err != nil {
		return nil, notFound(err)
	}
	if r.DeletedAt.Valid && !write {
		return nil, ErrNotFound
	}
	return &Annotation{ID: r.ID, BookID: r.BookID, BookTitle: r.BookTitle, Kind: r.Kind, Locator: r.Locator,
		Chapter: r.Chapter, Quote: r.Quote, Body: r.Body, Color: r.Color, Tags: parseTags(r.Tags),
		Position: r.Position, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt, TextAt: r.TextAt,
		ColorAt: r.ColorAt}, nil
}

// Annotations lists the user's live annotations, newest first.
func (s *Store) Annotations(ctx context.Context, userID string, f NoteFilter) ([]Annotation, error) {
	rows, err := s.rq.ListAnnotations(ctx, sqlcdb.ListAnnotationsParams{UserID: userID, BookID: f.BookID,
		Kind: f.Kind, Query: f.Query})
	if err != nil {
		return nil, err
	}
	out := make([]Annotation, 0, len(rows))
	for _, r := range rows {
		out = append(out, Annotation{ID: r.ID, BookID: r.BookID, BookTitle: r.BookTitle, Kind: r.Kind,
			Locator: r.Locator, Chapter: r.Chapter, Quote: r.Quote, Body: r.Body, Color: r.Color,
			Tags: parseTags(r.Tags), Position: r.Position, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
			TextAt: r.TextAt, ColorAt: r.ColorAt})
	}
	return out, nil
}

// DeleteAnnotation tombstones an annotation now.
func (s *Store) DeleteAnnotation(ctx context.Context, userID, id string) error {
	return s.DeleteAnnotationAt(ctx, userID, id, 0)
}

// DeleteAnnotationAt tombstones an annotation as of `at` (0: now).
func (s *Store) DeleteAnnotationAt(ctx context.Context, userID, id string, at int64) error {
	if at == 0 {
		at = Now()
	}
	observe(at)
	if err := affected(s.wq.DeleteAnnotation(ctx, sqlcdb.DeleteAnnotationParams{
		Now: sql.NullInt64{Int64: at, Valid: true}, ID: id, UserID: userID})); err != nil {
		return err
	}
	_ = s.record(ctx, userID, EntityAnnotation, id)
	return nil
}

// SaveIdea inserts or updates an idea with the same rules as SaveAnnotation.
func (s *Store) SaveIdea(ctx context.Context, userID string, i *Idea) error {
	if i.ID == "" {
		i.ID = NewID()
	}
	if i.Kind == "" {
		i.Kind = "text"
	}
	if i.UpdatedAt == 0 {
		i.UpdatedAt = Now()
	}
	observe(i.UpdatedAt)
	if i.CreatedAt == 0 || i.CreatedAt > i.UpdatedAt {
		i.CreatedAt = i.UpdatedAt
	}
	n, err := s.wq.SaveIdea(ctx, sqlcdb.SaveIdeaParams{ID: i.ID, UserID: userID,
		BookID: sql.NullString{String: i.BookID, Valid: i.BookID != ""}, Kind: i.Kind, Body: i.Body,
		Locator: i.Locator, Chapter: i.Chapter, Quote: i.Quote, CreatedAt: i.CreatedAt, UpdatedAt: i.UpdatedAt})
	if err != nil {
		if isForeignKey(err) {
			return ErrNotFound
		}
		return err
	}
	stored, err := s.idea(ctx, userID, i.ID, true)
	if n == 0 && err != nil {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if n > 0 {
		_ = s.record(ctx, userID, EntityIdea, i.ID)
	}
	*i = *stored
	return nil
}

// Idea returns one live idea of the user.
func (s *Store) Idea(ctx context.Context, userID, id string) (*Idea, error) {
	return s.idea(ctx, userID, id, false)
}

func (s *Store) idea(ctx context.Context, userID, id string, write bool) (*Idea, error) {
	q := s.rq
	if write {
		q = s.wq
	}
	r, err := q.IdeaByID(ctx, sqlcdb.IdeaByIDParams{ID: id, UserID: userID})
	if err != nil {
		return nil, notFound(err)
	}
	if r.DeletedAt.Valid && !write {
		return nil, ErrNotFound
	}
	return &Idea{ID: r.ID, BookID: r.BookID.String, BookTitle: r.BookTitle, Kind: r.Kind, Body: r.Body,
		Locator: r.Locator, Chapter: r.Chapter, Quote: r.Quote, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt}, nil
}

// Ideas lists the user's live ideas, newest first.
func (s *Store) Ideas(ctx context.Context, userID string, f NoteFilter) ([]Idea, error) {
	rows, err := s.rq.ListIdeas(ctx, sqlcdb.ListIdeasParams{UserID: userID, BookID: f.BookID, Query: f.Query})
	if err != nil {
		return nil, err
	}
	out := make([]Idea, 0, len(rows))
	for _, r := range rows {
		out = append(out, Idea{ID: r.ID, BookID: r.BookID.String, BookTitle: r.BookTitle, Kind: r.Kind,
			Body: r.Body, Locator: r.Locator, Chapter: r.Chapter, Quote: r.Quote, CreatedAt: r.CreatedAt,
			UpdatedAt: r.UpdatedAt})
	}
	return out, nil
}

// DeleteIdea tombstones an idea now.
func (s *Store) DeleteIdea(ctx context.Context, userID, id string) error {
	return s.DeleteIdeaAt(ctx, userID, id, 0)
}

// DeleteIdeaAt tombstones an idea as of `at` (0: now).
func (s *Store) DeleteIdeaAt(ctx context.Context, userID, id string, at int64) error {
	if at == 0 {
		at = Now()
	}
	observe(at)
	if err := affected(s.wq.DeleteIdea(ctx, sqlcdb.DeleteIdeaParams{
		Now: sql.NullInt64{Int64: at, Valid: true}, ID: id, UserID: userID})); err != nil {
		return err
	}
	_ = s.record(ctx, userID, EntityIdea, id)
	return nil
}

func isForeignKey(err error) bool { return strings.Contains(err.Error(), "FOREIGN KEY") }
