package store

import (
	"context"
	"database/sql"
	"errors"
	"strconv"

	"github.com/bishuan/Qingjian/server/internal/hlc"
	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
)

// Clock is the hybrid logical clock behind Now: server-side stamps never go
// backwards and order after every client timestamp the store has accepted
// (技术方案 §8).
var Clock = hlc.New(nil)

// Sync entities: what a change in the sync log refers to.
const (
	EntityProgress   = "progress"   // id: the book id (one position per user and book)
	EntityBookmark   = "bookmark"   // id: the bookmark id
	EntityAnnotation = "annotation" // id: the annotation id
	EntityIdea       = "idea"       // id: the idea id
	EntityBook       = "book"       // id: the book id; shared by every user (user id '')
	EntityGroup      = "group"      // id: the shelf group id
	EntityMember     = "member"     // id: MemberID(group, book)
	EntityPref       = "pref"       // id: the preference key
	EntityReading    = "reading"    // id: ReadingID(book, day, device)
)

// TombstoneTTL is how long deleted records stay as tombstones (90 days).
const TombstoneTTL int64 = 90 * 24 * 60 * 60 * 1000

const floorKey = "sync.floor"

// ChangeFunc is told about every recorded change: userID ” means every user.
type ChangeFunc func(userID string, seq int64)

// OnChange sets the function told about each change (the SSE hub). Set it
// before serving; nil turns notifications off.
func (s *Store) OnChange(f ChangeFunc) { s.onChange = f }

// observe lets a client timestamp move the clock forward.
func observe(ts int64) {
	if ts > 0 {
		Clock.Observe(ts)
	}
}

// record moves a record's row in the change log to a new seq and notifies.
// Errors are returned but callers treat the data write as done: a missing
// change row only delays that record until it changes again.
func (s *Store) record(ctx context.Context, userID, entity, id string) error {
	var seq int64
	err := s.tx(ctx, func(q *sqlcdb.Queries) error {
		if err := q.ForgetChange(ctx, sqlcdb.ForgetChangeParams{UserID: userID, Entity: entity, EntityID: id}); err != nil {
			return err
		}
		var err error
		seq, err = q.InsertChange(ctx, sqlcdb.InsertChangeParams{UserID: userID, Entity: entity, EntityID: id,
			ChangedAt: Now()})
		return err
	})
	if err == nil && s.onChange != nil {
		s.onChange(userID, seq)
	}
	return err
}

// Change is one entry of a pull: which record changed, at which seq.
type Change struct {
	Seq    int64
	Entity string
	ID     string
}

// Changes returns up to limit changes the user sees after since, oldest first.
func (s *Store) Changes(ctx context.Context, userID string, since int64, limit int) ([]Change, error) {
	rows, err := s.wq.ChangesSince(ctx, sqlcdb.ChangesSinceParams{UserID: userID, Since: since, Lim: int64(limit)})
	if err != nil {
		return nil, err
	}
	out := make([]Change, 0, len(rows))
	for _, r := range rows {
		out = append(out, Change{Seq: r.Seq, Entity: r.Entity, ID: r.EntityID})
	}
	return out, nil
}

// SyncCursor is the newest seq the user sees (0: nothing yet).
func (s *Store) SyncCursor(ctx context.Context, userID string) (int64, error) {
	return s.wq.SyncCursor(ctx, userID)
}

// SyncFloor is the highest seq a tombstone purge removed: a client whose
// cursor is below it (and above 0) may have missed a delete and must pull
// everything again.
func (s *Store) SyncFloor(ctx context.Context) (int64, error) {
	v, err := s.wq.Setting(ctx, floorKey)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, nil
		}
		return 0, err
	}
	n, _ := strconv.ParseInt(v, 10, 64)
	return n, nil
}

// PurgeTombstones forgets records deleted before `before` (unix ms) with
// their change-log rows, and raises the sync floor past them.
func (s *Store) PurgeTombstones(ctx context.Context, before int64) error {
	b := sql.NullInt64{Int64: before, Valid: true}
	return s.tx(ctx, func(q *sqlcdb.Queries) error {
		maxSeq, err := q.PurgeableMaxSeq(ctx, b)
		if err != nil {
			return err
		}
		if maxSeq == 0 {
			return nil
		}
		if err := q.PurgeChanges(ctx, b); err != nil {
			return err
		}
		for _, f := range []func(context.Context, sql.NullInt64) error{
			q.PurgeAnnotationTombstones, q.PurgeIdeaTombstones, q.PurgeBookmarkTombstones,
			q.PurgeGroupTombstones, q.PurgeMemberTombstones,
		} {
			if err := f(ctx, b); err != nil {
				return err
			}
		}
		cur := int64(0)
		if v, err := q.Setting(ctx, floorKey); err == nil {
			cur, _ = strconv.ParseInt(v, 10, 64)
		}
		if maxSeq > cur {
			return q.SetSetting(ctx, sqlcdb.SetSettingParams{Key: floorKey, Value: strconv.FormatInt(maxSeq, 10)})
		}
		return nil
	})
}

// SyncBookmark is a bookmark with its tombstone, for a pull.
type SyncBookmark struct {
	Bookmark
	DeletedAt int64 // 0: live
}

// BookmarkForSync returns a bookmark of the user, tombstoned or not.
func (s *Store) BookmarkForSync(ctx context.Context, userID, id string) (*SyncBookmark, error) {
	r, err := s.wq.BookmarkByID(ctx, sqlcdb.BookmarkByIDParams{ID: id, UserID: userID})
	if err != nil {
		return nil, notFound(err)
	}
	return &SyncBookmark{Bookmark: Bookmark{ID: r.ID, BookID: r.BookID, Locator: r.Locator, Label: r.Label,
		Chapter: r.Chapter, Percent: r.Percent, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt},
		DeletedAt: r.DeletedAt.Int64}, nil
}

// SyncAnnotation is an annotation with its tombstone.
type SyncAnnotation struct {
	Annotation
	DeletedAt int64
}

// AnnotationForSync returns an annotation of the user, tombstoned or not.
func (s *Store) AnnotationForSync(ctx context.Context, userID, id string) (*SyncAnnotation, error) {
	r, err := s.wq.AnnotationByID(ctx, sqlcdb.AnnotationByIDParams{ID: id, UserID: userID})
	if err != nil {
		return nil, notFound(err)
	}
	return &SyncAnnotation{Annotation: Annotation{ID: r.ID, BookID: r.BookID, BookTitle: r.BookTitle, Kind: r.Kind,
		Locator: r.Locator, Chapter: r.Chapter, Quote: r.Quote, Body: r.Body, Color: r.Color, Tags: parseTags(r.Tags),
		Position: r.Position, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt, TextAt: r.TextAt, ColorAt: r.ColorAt},
		DeletedAt: r.DeletedAt.Int64}, nil
}

// SyncIdea is an idea with its tombstone.
type SyncIdea struct {
	Idea
	DeletedAt int64
}

// IdeaForSync returns an idea of the user, tombstoned or not.
func (s *Store) IdeaForSync(ctx context.Context, userID, id string) (*SyncIdea, error) {
	r, err := s.wq.IdeaByID(ctx, sqlcdb.IdeaByIDParams{ID: id, UserID: userID})
	if err != nil {
		return nil, notFound(err)
	}
	return &SyncIdea{Idea: Idea{ID: r.ID, BookID: r.BookID.String, BookTitle: r.BookTitle, Kind: r.Kind, Body: r.Body,
		Locator: r.Locator, Chapter: r.Chapter, Quote: r.Quote, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt},
		DeletedAt: r.DeletedAt.Int64}, nil
}

// ProgressForSync reads progress on the writer (a pull right after a push sees it).
func (s *Store) ProgressForSync(ctx context.Context, userID, bookID string) (*Progress, error) {
	r, err := s.wq.GetProgress(ctx, sqlcdb.GetProgressParams{UserID: userID, BookID: bookID})
	if err != nil {
		return nil, notFound(err)
	}
	return &Progress{BookID: bookID, Locator: r.Locator, Percent: r.Percent, Chapter: r.Chapter,
		DeviceID: r.DeviceID, Finished: r.Finished == 1, UpdatedAt: r.UpdatedAt}, nil
}

// SyncBook is what a pull says about a book of the server's libraries.
type SyncBook struct {
	ID        string
	Title     string
	Hash      string
	Format    string
	Type      string
	Missing   bool
	UpdatedAt int64
}

// BookForSync returns the book, or ErrNotFound when it was removed.
func (s *Store) BookForSync(ctx context.Context, id string) (*SyncBook, error) {
	r, err := s.wq.SyncBook(ctx, id)
	if err != nil {
		return nil, notFound(err)
	}
	return &SyncBook{ID: r.ID, Title: r.Title, Hash: r.FileHash, Format: r.Format, Type: r.Type,
		Missing: r.Missing == 1, UpdatedAt: r.UpdatedAt}, nil
}
