package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/store/sqlcdb"
)

// Group is one of a user's 书架分组 (shelf groups).
type Group struct {
	ID        string
	Name      string
	Position  float64 // groups are listed by position
	CreatedAt int64
	UpdatedAt int64
	DeletedAt int64 // 0: live
	// When the name and the position last changed (hybrid logical clock).
	// 0 on a save: inferred from what is stored (see FillGroupStamps).
	NameAt     int64
	PositionAt int64
}

// FillGroupStamps fills in the per-field stamps a save did not give: a
// field that is the same as stored keeps its stamp, a changed one takes the
// save's time. Stamps never run past UpdatedAt.
func FillGroupStamps(g *Group, stored *Group) {
	if g.NameAt == 0 {
		g.NameAt = g.UpdatedAt
		if stored != nil && stored.Name == g.Name && stored.NameAt > 0 {
			g.NameAt = stored.NameAt
		}
	}
	if g.PositionAt == 0 {
		g.PositionAt = g.UpdatedAt
		if stored != nil && stored.Position == g.Position && stored.PositionAt > 0 {
			g.PositionAt = stored.PositionAt
		}
	}
	g.NameAt = min(g.NameAt, g.UpdatedAt)
	g.PositionAt = min(g.PositionAt, g.UpdatedAt)
}

// Member says a book is in a group.
type Member struct {
	GroupID string
	BookID  string
}

// MemberID is the sync id of a book in a group.
func MemberID(groupID, bookID string) string { return groupID + "|" + bookID }

// SplitMemberID undoes MemberID.
func SplitMemberID(id string) (groupID, bookID string, ok bool) {
	g, b, ok := strings.Cut(id, "|")
	return g, b, ok && g != "" && b != ""
}

// Groups lists the user's live groups in order.
func (s *Store) Groups(ctx context.Context, userID string) ([]Group, error) {
	rows, err := s.rq.ListGroups(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := make([]Group, 0, len(rows))
	for _, r := range rows {
		out = append(out, Group{ID: r.ID, Name: r.Name, Position: r.Position, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
			NameAt: r.NameAt, PositionAt: r.PositionAt})
	}
	return out, nil
}

// Members lists the books in the user's live groups.
func (s *Store) Members(ctx context.Context, userID string) ([]Member, error) {
	rows, err := s.rq.ListMembers(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := make([]Member, 0, len(rows))
	for _, r := range rows {
		out = append(out, Member{GroupID: r.GroupID, BookID: r.BookID})
	}
	return out, nil
}

// GroupForSync returns a group of the user, tombstoned or not.
func (s *Store) GroupForSync(ctx context.Context, userID, id string) (*Group, error) {
	r, err := s.wq.GroupByID(ctx, id)
	if err != nil {
		return nil, notFound(err)
	}
	if r.UserID != userID {
		return nil, ErrNotFound
	}
	return &Group{ID: r.ID, Name: r.Name, Position: r.Position, CreatedAt: r.CreatedAt, UpdatedAt: r.UpdatedAt,
		DeletedAt: r.DeletedAt.Int64, NameAt: r.NameAt, PositionAt: r.PositionAt}, nil
}

// NextGroupPosition is a position after every live group.
func (s *Store) NextGroupPosition(ctx context.Context, userID string) (float64, error) {
	p, err := s.wq.MaxGroupPosition(ctx, userID)
	if err != nil {
		return 0, err
	}
	return p + 1, nil
}

// SaveGroup creates or updates a group (the id may come from the client).
// Last writer wins on UpdatedAt (0: now); g is overwritten with what is
// stored. Field stamps left 0 are inferred from what is stored
// (FillGroupStamps). An id owned by another user is ErrNotFound.
func (s *Store) SaveGroup(ctx context.Context, userID string, g *Group) error {
	if g.ID == "" {
		g.ID = NewID()
	}
	if g.UpdatedAt == 0 {
		g.UpdatedAt = Now()
	}
	observe(g.UpdatedAt)
	if g.CreatedAt == 0 || g.CreatedAt > g.UpdatedAt {
		g.CreatedAt = g.UpdatedAt
	}
	var prev *Group
	if g.NameAt == 0 || g.PositionAt == 0 {
		p, err := s.GroupForSync(ctx, userID, g.ID)
		if err != nil && !errors.Is(err, ErrNotFound) {
			return err
		}
		if p != nil && p.DeletedAt == 0 {
			prev = p
		}
	}
	FillGroupStamps(g, prev)
	n, err := s.wq.SaveGroup(ctx, sqlcdb.SaveGroupParams{ID: g.ID, UserID: userID, Name: g.Name, Position: g.Position,
		CreatedAt: g.CreatedAt, UpdatedAt: g.UpdatedAt, NameAt: g.NameAt, PositionAt: g.PositionAt})
	if err != nil {
		return err
	}
	stored, err := s.GroupForSync(ctx, userID, g.ID)
	if err != nil {
		return err
	}
	if n > 0 {
		_ = s.record(ctx, userID, EntityGroup, g.ID)
	}
	*g = *stored
	return nil
}

// DeleteGroupAt tombstones a group as of `at` (0: now). Its books stay in
// the table (a later edit brings the group back with them) but are not listed.
func (s *Store) DeleteGroupAt(ctx context.Context, userID, id string, at int64) error {
	if at == 0 {
		at = Now()
	}
	observe(at)
	if err := affected(s.wq.DeleteGroup(ctx, sqlcdb.DeleteGroupParams{Now: sql.NullInt64{Int64: at, Valid: true},
		ID: id, UserID: userID})); err != nil {
		return err
	}
	_ = s.record(ctx, userID, EntityGroup, id)
	return nil
}

// MemberState is a (group, book) pair as stored.
type MemberState struct {
	UpdatedAt int64
	DeletedAt int64 // 0: the book is in the group
}

// MemberForSync returns a pair's state.
func (s *Store) MemberForSync(ctx context.Context, userID, groupID, bookID string) (*MemberState, error) {
	r, err := s.wq.MemberRow(ctx, sqlcdb.MemberRowParams{UserID: userID, GroupID: groupID, BookID: bookID})
	if err != nil {
		return nil, notFound(err)
	}
	return &MemberState{UpdatedAt: r.UpdatedAt, DeletedAt: r.DeletedAt.Int64}, nil
}

// SetMember adds a book to a group (in = true) or takes it out, as of `at`
// (0: now). Last writer wins per pair; an older change is ignored. It
// reports whether the stored state changed; a book the server does not have
// is ErrNotFound.
func (s *Store) SetMember(ctx context.Context, userID, groupID, bookID string, in bool, at int64) (bool, error) {
	if at == 0 {
		at = Now()
	}
	observe(at)
	del := sql.NullInt64{}
	if !in {
		del = sql.NullInt64{Int64: at, Valid: true}
	}
	n, err := s.wq.SetMember(ctx, sqlcdb.SetMemberParams{UserID: userID, GroupID: groupID, BookID: bookID,
		UpdatedAt: at, DeletedAt: del})
	if err != nil {
		if isForeignKey(err) {
			return false, ErrNotFound
		}
		return false, err
	}
	if n > 0 {
		_ = s.record(ctx, userID, EntityMember, MemberID(groupID, bookID))
	}
	return n > 0, nil
}

// Pref is one synced preference: a JSON value with its stamp.
type Pref struct {
	Key       string
	Value     string
	UpdatedAt int64
}

// Prefs lists the user's synced preferences.
func (s *Store) Prefs(ctx context.Context, userID string) ([]Pref, error) {
	rows, err := s.wq.ListPrefs(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := make([]Pref, 0, len(rows))
	for _, r := range rows {
		out = append(out, Pref{Key: r.Key, Value: r.Value, UpdatedAt: r.UpdatedAt})
	}
	return out, nil
}

// PrefForSync returns one preference.
func (s *Store) PrefForSync(ctx context.Context, userID, key string) (*Pref, error) {
	r, err := s.wq.PrefRow(ctx, sqlcdb.PrefRowParams{UserID: userID, Key: key})
	if err != nil {
		return nil, notFound(err)
	}
	return &Pref{Key: key, Value: r.Value, UpdatedAt: r.UpdatedAt}, nil
}

// SavePref stores a preference when it is newer than the stored one (0: now)
// and returns what is stored. The caller checks the key and the value.
func (s *Store) SavePref(ctx context.Context, userID string, p Pref) (*Pref, error) {
	if p.UpdatedAt == 0 {
		p.UpdatedAt = Now()
	}
	observe(p.UpdatedAt)
	n, err := s.wq.SavePref(ctx, sqlcdb.SavePrefParams{UserID: userID, Key: p.Key, Value: p.Value, UpdatedAt: p.UpdatedAt})
	if err != nil {
		return nil, err
	}
	if n > 0 {
		_ = s.record(ctx, userID, EntityPref, p.Key)
	}
	stored, err := s.PrefForSync(ctx, userID, p.Key)
	if errors.Is(err, ErrNotFound) {
		return &p, nil
	}
	return stored, err
}
