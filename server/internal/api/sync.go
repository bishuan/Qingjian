package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/bishuan/Qingjian/server/internal/auth"
	"github.com/bishuan/Qingjian/server/internal/realtime"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/danielgtaylor/huma/v2"
	"github.com/go-chi/chi/v5"
)

// Sync (技术方案 §8): GET /api/sync/pull returns what changed after a cursor,
// POST /api/sync/push applies a device's local changes, and
// GET /api/sync/events (SSE) tells open clients that their cursor moved.

// Pull and push limits.
const (
	pullDefault = 500
	pullMax     = 1000
	pushMax     = 500
)

// DefaultHeartbeat is how often an idle event stream sends a comment, well
// under the 60 s idle timeout of common reverse proxies.
const DefaultHeartbeat = 25 * time.Second

// SyncProgress is a reading position in a pull.
type SyncProgress struct {
	BookID    string  `json:"bookId"`
	Locator   string  `json:"locator"`
	Percent   float64 `json:"percent"`
	Chapter   string  `json:"chapter"`
	DeviceID  string  `json:"deviceId"`
	Finished  bool    `json:"finished"`
	UpdatedAt int64   `json:"updatedAt"`
}

// SyncBookmark is a bookmark in a pull or a push.
type SyncBookmark struct {
	BookID    string  `json:"bookId" maxLength:"64"`
	Locator   string  `json:"locator" maxLength:"2048"`
	Label     string  `json:"label,omitempty" maxLength:"256"`
	Chapter   string  `json:"chapter,omitempty" maxLength:"256"`
	Percent   float64 `json:"percent,omitempty" minimum:"0" maximum:"1"`
	CreatedAt int64   `json:"createdAt,omitempty"`
}

// SyncBook says a book of the server's libraries was added, changed or removed.
type SyncBook struct {
	Title   string `json:"title"`
	Hash    string `json:"hash" doc:"SHA-256 of the file content"`
	Format  string `json:"format"`
	Type    string `json:"type"`
	Missing bool   `json:"missing"`
}

// SyncGroup is a shelf group in a pull or a push.
type SyncGroup struct {
	Name      string  `json:"name" minLength:"1" maxLength:"64"`
	Position  float64 `json:"position"`
	CreatedAt int64   `json:"createdAt,omitempty"`
	// Field stamps (技术方案 §8.3): a rename and a reorder made on different
	// devices both survive. 0 in a push: inferred (a field equal to the
	// server's keeps its stamp, a changed one takes updatedAt).
	NameAt     int64 `json:"nameAt,omitempty" doc:"When the name last changed (hybrid logical clock)"`
	PositionAt int64 `json:"positionAt,omitempty" doc:"When the position last changed (hybrid logical clock)"`
}

// SyncMember is a book in a group, in a pull or a push (deleted / op delete:
// the book was taken out).
type SyncMember struct {
	GroupID string `json:"groupId" minLength:"1" maxLength:"64"`
	BookID  string `json:"bookId" minLength:"1" maxLength:"64"`
}

// SyncPref is a synced preference (see getPrefs for the keys).
type SyncPref struct {
	Value any `json:"value"`
}

// SyncReading is one device's reading time for a book on a day. A push
// carries the device's own total (seconds), which never goes down; the
// server keeps the larger total, so totals of different devices add up and
// a repeated push counts once.
type SyncReading struct {
	BookID   string `json:"bookId" minLength:"1" maxLength:"64"`
	Day      string `json:"day" pattern:"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"`
	DeviceID string `json:"deviceId,omitempty" doc:"In a pull: the device that read (compare with your own id)"`
	Seconds  int64  `json:"seconds" minimum:"0" maximum:"86400"`
}

// SyncChange is one record that changed after the cursor, as it is now.
type SyncChange struct {
	Seq       int64  `json:"seq"`
	Entity    string `json:"entity" enum:"progress,bookmark,annotation,idea,book,group,member,pref,reading"`
	ID        string `json:"id" doc:"Record id; for progress the book id"`
	Deleted   bool   `json:"deleted" doc:"A tombstone (or a removed book / progress): delete it locally"`
	UpdatedAt int64  `json:"updatedAt" doc:"Hybrid logical clock, unix ms"`
	// One of these, matching entity, when not deleted (a deleted bookmark keeps its bookId).
	Progress   *SyncProgress `json:"progress,omitempty"`
	Bookmark   *SyncBookmark `json:"bookmark,omitempty"`
	Annotation *Annotation   `json:"annotation,omitempty"`
	Idea       *Idea         `json:"idea,omitempty"`
	Book       *SyncBook     `json:"book,omitempty"`
	Group      *SyncGroup    `json:"group,omitempty"`
	Member     *SyncMember   `json:"member,omitempty" doc:"Also on a deleted member: which pair left"`
	Pref       *SyncPref     `json:"pref,omitempty"`
	Reading    *SyncReading  `json:"reading,omitempty"`
}

// SyncPullOutput is one page of changes.
type SyncPullOutput struct {
	Body struct {
		Cursor  int64        `json:"cursor" doc:"Pass as since next time"`
		More    bool         `json:"more" doc:"More changes wait: pull again right away"`
		Reset   bool         `json:"reset" doc:"The cursor was older than the tombstone purge: this is a full pull from 0; records not in it were deleted"`
		Changes []SyncChange `json:"changes"`
	}
}

// SyncProgressPush is a position in a push.
type SyncProgressPush struct {
	Locator  string  `json:"locator" minLength:"1" maxLength:"2048"`
	Percent  float64 `json:"percent" minimum:"0" maximum:"1"`
	Chapter  string  `json:"chapter,omitempty" maxLength:"256"`
	Finished bool    `json:"finished,omitempty"`
}

// SyncAnnotationPush is an annotation in a push.
type SyncAnnotationPush struct {
	BookID string `json:"bookId" minLength:"1" maxLength:"64"`
	AnnotationInput
}

// SyncPushItem is one local change.
type SyncPushItem struct {
	Entity    string `json:"entity" enum:"progress,bookmark,annotation,idea,group,member,pref,reading"`
	ID        string `json:"id" minLength:"1" maxLength:"140" doc:"Record id; for progress and reading the book id, for a member groupId|bookId, for a pref its key"`
	Op        string `json:"op" enum:"upsert,delete"`
	UpdatedAt int64  `json:"updatedAt" minimum:"1" doc:"Hybrid logical clock of the change (for a delete: when it was deleted)"`
	Base      int64  `json:"base,omitempty" doc:"The record's updatedAt when this device last synced it (0: never); detects edits on both sides"`
	// The record, matching entity, for an upsert.
	Progress   *SyncProgressPush   `json:"progress,omitempty"`
	Bookmark   *SyncBookmark       `json:"bookmark,omitempty"`
	Annotation *SyncAnnotationPush `json:"annotation,omitempty"`
	Idea       *IdeaInput          `json:"idea,omitempty"`
	Group      *SyncGroup          `json:"group,omitempty"`
	Member     *SyncMember         `json:"member,omitempty" doc:"For a member, upsert (put the book in) or delete (take it out)"`
	Pref       *SyncPref           `json:"pref,omitempty"`
	Reading    *SyncReading        `json:"reading,omitempty"`
}

// SyncPushResult says what became of one change.
type SyncPushResult struct {
	Entity string `json:"entity"`
	ID     string `json:"id"`
	Status string `json:"status" enum:"applied,stale,merged,conflict,missing,invalid" doc:"applied: stored; stale: the server has a newer version (pull it); merged: an annotation or a shelf group was merged field by field with the server's (pull the result); conflict: both sides edited the text, the newer won and the older is in conflictId; missing: the book is not on the server; invalid: the change was malformed"`
	// The stored version after the push.
	UpdatedAt  int64  `json:"updatedAt"`
	ConflictID string `json:"conflictId,omitempty" doc:"The conflict copy holding the older text"`
	Error      string `json:"error,omitempty"`
}

// SyncPushOutput lists the results in input order.
type SyncPushOutput struct {
	Body struct {
		Results []SyncPushResult `json:"results"`
		Cursor  int64            `json:"cursor" doc:"The newest cursor after the push (pull to receive other devices' changes)"`
	}
}

func (h *handlers) registerSync(a huma.API, r chi.Router) {
	tags := []string{"sync"}
	huma.Register(a, huma.Operation{OperationID: "syncPull", Method: http.MethodGet, Path: "/api/sync/pull",
		Summary: "Changes after a cursor", Description: "Every record of the user that changed after `since` (their seq), as it is now, oldest first; deletes come as tombstones. Shared changes (books added to or removed from a library) are included. Keep `cursor` and pass it next time.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			Since int64 `query:"since" minimum:"0" doc:"The cursor of the last pull; 0 for everything"`
			Limit int   `query:"limit" minimum:"1" maximum:"1000" default:"500"`
			Full  bool  `query:"full" doc:"This is a further page of a full pull (one that began at 0 or with reset): never reset it"`
		}) (*SyncPullOutput, error) {
			return h.pull(ctx, userFrom(ctx).ID, in.Since, in.Limit, in.Full)
		})

	huma.Register(a, huma.Operation{OperationID: "syncPush", Method: http.MethodPost, Path: "/api/sync/push",
		Summary: "Apply local changes", Description: "Last writer wins per record on `updatedAt` (hybrid logical clock). When a note's or an idea's text was edited on both sides since `base`, the newer text wins and the older is saved as a conflict copy. A delete wins over edits made before it; an edit after a delete brings the record back.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			Body struct {
				DeviceID string         `json:"deviceId,omitempty" maxLength:"64"`
				Changes  []SyncPushItem `json:"changes" maxItems:"500"`
			}
		}) (*SyncPushOutput, error) {
			uid := userFrom(ctx).ID
			out := &SyncPushOutput{}
			out.Body.Results = make([]SyncPushResult, 0, len(in.Body.Changes))
			for i := range in.Body.Changes {
				res, err := h.pushOne(ctx, uid, in.Body.DeviceID, &in.Body.Changes[i])
				if err != nil {
					return nil, internal(h.d, err)
				}
				out.Body.Results = append(out.Body.Results, res)
			}
			cur, err := h.d.Store.SyncCursor(ctx, uid)
			if err != nil {
				return nil, internal(h.d, err)
			}
			out.Body.Cursor = cur
			return out, nil
		})

	// The event stream is a plain handler (huma would buffer it); it is listed
	// in the OpenAPI document by hand.
	a.OpenAPI().AddOperation(&huma.Operation{OperationID: "syncEvents", Method: http.MethodGet, Path: "/api/sync/events",
		Summary:     "Sync notifications (Server-Sent Events)",
		Description: "Stays open. Sends `event: hello` with the current cursor on connect, `event: changed` (`id` and `data.cursor`: the newest cursor) whenever the user's data changes on any device, and a `: ping` comment every 25 s. Only a notification: pull to get the changes. Reconnect with `Last-Event-ID` (or `?since=`) to hear at once about changes missed while disconnected. Same authentication as the rest of the API (session cookie or bearer token).",
		Tags:        tags, Security: secUser,
		Parameters: []*huma.Param{
			{Name: "since", In: "query", Schema: &huma.Schema{Type: "integer"}, Description: "Cursor the client has; same as Last-Event-ID"},
			{Name: "Last-Event-ID", In: "header", Schema: &huma.Schema{Type: "string"}},
		},
		Responses: map[string]*huma.Response{
			"200": {Description: "An event stream", Content: map[string]*huma.MediaType{
				"text/event-stream": {Schema: &huma.Schema{Type: "string"}},
			}},
			"401": {Description: "Not signed in"},
		}})
	r.Get("/api/sync/events", h.events)
}

func (h *handlers) pull(ctx context.Context, uid string, since int64, limit int, full bool) (*SyncPullOutput, error) {
	if limit <= 0 {
		limit = pullDefault
	}
	if limit > pullMax {
		limit = pullMax
	}
	out := &SyncPullOutput{}
	out.Body.Changes = []SyncChange{}
	floor, err := h.d.Store.SyncFloor(ctx)
	if err != nil {
		return nil, internal(h.d, err)
	}
	if since > 0 && since < floor && !full {
		since, out.Body.Reset = 0, true
	}
	changes, err := h.d.Store.Changes(ctx, uid, since, limit+1)
	if err != nil {
		return nil, internal(h.d, err)
	}
	if len(changes) > limit {
		changes, out.Body.More = changes[:limit], true
	}
	for _, c := range changes {
		sc, err := h.syncChange(ctx, uid, c)
		if err != nil {
			return nil, internal(h.d, err)
		}
		out.Body.Changes = append(out.Body.Changes, sc)
	}
	if n := len(changes); n > 0 {
		out.Body.Cursor = changes[n-1].Seq
	} else if out.Body.Cursor, err = h.d.Store.SyncCursor(ctx, uid); err != nil {
		return nil, internal(h.d, err)
	}
	if out.Body.Cursor < since {
		out.Body.Cursor = since
	}
	// The last page of a pull is past every purged change too.
	if !out.Body.More && out.Body.Cursor < floor {
		out.Body.Cursor = floor
	}
	return out, nil
}

// syncChange reads the record a change refers to as it is now.
func (h *handlers) syncChange(ctx context.Context, uid string, c store.Change) (SyncChange, error) {
	sc := SyncChange{Seq: c.Seq, Entity: c.Entity, ID: c.ID}
	gone := func(err error) (SyncChange, error) {
		if errors.Is(err, store.ErrNotFound) {
			sc.Deleted = true
			return sc, nil
		}
		return sc, err
	}
	switch c.Entity {
	case store.EntityProgress:
		p, err := h.d.Store.ProgressForSync(ctx, uid, c.ID)
		if err != nil {
			return gone(err)
		}
		sc.UpdatedAt = p.UpdatedAt
		sc.Progress = &SyncProgress{BookID: c.ID, Locator: p.Locator, Percent: p.Percent, Chapter: p.Chapter,
			DeviceID: p.DeviceID, Finished: p.Finished, UpdatedAt: p.UpdatedAt}
	case store.EntityBookmark:
		b, err := h.d.Store.BookmarkForSync(ctx, uid, c.ID)
		if err != nil {
			return gone(err)
		}
		sc.UpdatedAt, sc.Deleted = b.UpdatedAt, b.DeletedAt != 0
		sc.Bookmark = &SyncBookmark{BookID: b.BookID, Locator: b.Locator, Label: b.Label, Chapter: b.Chapter,
			Percent: b.Percent, CreatedAt: b.CreatedAt}
	case store.EntityAnnotation:
		a, err := h.d.Store.AnnotationForSync(ctx, uid, c.ID)
		if err != nil {
			return gone(err)
		}
		sc.UpdatedAt, sc.Deleted = a.UpdatedAt, a.DeletedAt != 0
		if !sc.Deleted {
			v := toAnnotation(&a.Annotation)
			sc.Annotation = &v
		}
	case store.EntityIdea:
		i, err := h.d.Store.IdeaForSync(ctx, uid, c.ID)
		if err != nil {
			return gone(err)
		}
		sc.UpdatedAt, sc.Deleted = i.UpdatedAt, i.DeletedAt != 0
		if !sc.Deleted {
			v := toIdea(&i.Idea)
			sc.Idea = &v
		}
	case store.EntityBook:
		b, err := h.d.Store.BookForSync(ctx, c.ID)
		if err != nil {
			return gone(err)
		}
		sc.UpdatedAt = b.UpdatedAt
		sc.Book = &SyncBook{Title: b.Title, Hash: b.Hash, Format: b.Format, Type: b.Type, Missing: b.Missing}
	case store.EntityGroup:
		g, err := h.d.Store.GroupForSync(ctx, uid, c.ID)
		if err != nil {
			return gone(err)
		}
		sc.UpdatedAt, sc.Deleted = g.UpdatedAt, g.DeletedAt != 0
		if !sc.Deleted {
			sc.Group = &SyncGroup{Name: g.Name, Position: g.Position, CreatedAt: g.CreatedAt,
				NameAt: g.NameAt, PositionAt: g.PositionAt}
		}
	case store.EntityMember:
		gid, bid, ok := store.SplitMemberID(c.ID)
		if !ok {
			return gone(store.ErrNotFound)
		}
		sc.Member = &SyncMember{GroupID: gid, BookID: bid}
		m, err := h.d.Store.MemberForSync(ctx, uid, gid, bid)
		if err != nil {
			return gone(err)
		}
		sc.UpdatedAt, sc.Deleted = m.UpdatedAt, m.DeletedAt != 0
	case store.EntityPref:
		p, err := h.d.Store.PrefForSync(ctx, uid, c.ID)
		if err != nil {
			return gone(err)
		}
		var v any
		if json.Unmarshal([]byte(p.Value), &v) != nil {
			return gone(store.ErrNotFound)
		}
		sc.UpdatedAt = p.UpdatedAt
		sc.Pref = &SyncPref{Value: v}
	case store.EntityReading:
		r, err := h.d.Store.ReadingForSync(ctx, uid, c.ID)
		if err != nil {
			return gone(err)
		}
		sc.UpdatedAt = r.UpdatedAt
		sc.Reading = &SyncReading{BookID: r.BookID, Day: r.Day, DeviceID: r.DeviceID, Seconds: r.Seconds}
	default:
		return sc, fmt.Errorf("sync: unknown entity %q", c.Entity)
	}
	return sc, nil
}

func (h *handlers) pushOne(ctx context.Context, uid, deviceID string, it *SyncPushItem) (SyncPushResult, error) {
	res := SyncPushResult{Entity: it.Entity, ID: it.ID}
	invalid := func(msg string) (SyncPushResult, error) {
		res.Status, res.Error = "invalid", msg
		return res, nil
	}
	at := clientTime(it.UpdatedAt)
	del := it.Op == "delete"
	switch it.Entity {
	case store.EntityProgress:
		if del {
			return invalid("progress cannot be deleted")
		}
		if it.Progress == nil {
			return invalid("progress missing")
		}
		if _, err := h.d.Store.BookByID(ctx, it.ID); err != nil {
			return h.missing(res, err)
		}
		p := it.Progress
		saved, err := h.d.Store.SaveProgress(ctx, uid, &store.Progress{BookID: it.ID, Locator: p.Locator,
			Percent: p.Percent, Chapter: p.Chapter, DeviceID: deviceID, Finished: p.Finished || p.Percent >= 0.999,
			UpdatedAt: at})
		if err != nil {
			return res, err
		}
		res.UpdatedAt = saved.UpdatedAt
		res.Status = status(saved.UpdatedAt == at)
		return res, nil

	case store.EntityBookmark:
		cur, err := h.d.Store.BookmarkForSync(ctx, uid, it.ID)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return res, err
		}
		var stored *version
		if cur != nil {
			stored = &version{UpdatedAt: cur.UpdatedAt, Deleted: cur.DeletedAt != 0}
		}
		apply, _ := decide(stored, version{UpdatedAt: at, Deleted: del}, it.Base)
		if !apply {
			return h.settled(res, stored, del)
		}
		if del {
			if err := h.d.Store.DeleteBookmarkAt(ctx, uid, it.ID, at); err != nil {
				return res, err
			}
			res.Status, res.UpdatedAt = "applied", at
			return res, nil
		}
		b := it.Bookmark
		if b == nil || b.Locator == "" {
			return invalid("bookmark missing")
		}
		bm := &store.Bookmark{ID: it.ID, BookID: b.BookID, Locator: b.Locator, Label: b.Label, Chapter: b.Chapter,
			Percent: b.Percent, CreatedAt: b.CreatedAt, UpdatedAt: at}
		if err := h.d.Store.SaveBookmark(ctx, uid, bm); err != nil {
			return h.missing(res, err)
		}
		res.Status, res.UpdatedAt = status(bm.UpdatedAt == at), bm.UpdatedAt
		return res, nil

	case store.EntityAnnotation:
		cur, err := h.d.Store.AnnotationForSync(ctx, uid, it.ID)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return res, err
		}
		var stored *version
		if cur != nil {
			stored = &version{UpdatedAt: cur.UpdatedAt, Deleted: cur.DeletedAt != 0, Body: cur.Body}
		}
		in := version{UpdatedAt: at, Deleted: del}
		var a *store.Annotation
		if !del {
			ap := it.Annotation
			if ap == nil || ap.Locator == "" {
				return invalid("annotation missing")
			}
			if cur != nil && cur.BookID != ap.BookID {
				return invalid("annotation belongs to another book")
			}
			body := strings.TrimSpace(ap.Body)
			a = &store.Annotation{ID: it.ID, BookID: ap.BookID, Kind: normalizeKind(ap.Kind, body), Locator: ap.Locator,
				Chapter: ap.Chapter, Quote: ap.Quote, Body: body, Color: defaultString(ap.Color, "teal"),
				Tags: cleanTags(ap.Tags), Position: ap.Position, CreatedAt: ap.CreatedAt, UpdatedAt: at,
				TextAt: clientTime(ap.TextAt), ColorAt: clientTime(ap.ColorAt)}
			in.Body = body
			if cur != nil && cur.DeletedAt == 0 {
				return h.pushAnnotationMerge(ctx, uid, res, &cur.Annotation, a, it.Base)
			}
		}
		// A new record, a delete, or an edit of a tombstone: the record rules.
		apply, _ := decide(stored, in, it.Base)
		if !apply {
			return h.settled(res, stored, del)
		}
		if del {
			if err := h.d.Store.DeleteAnnotationAt(ctx, uid, it.ID, at); err != nil {
				return res, err
			}
			res.Status, res.UpdatedAt = "applied", at
			return res, nil
		}
		if err := h.d.Store.SaveAnnotation(ctx, uid, a); err != nil {
			return h.missing(res, err)
		}
		res.Status, res.UpdatedAt = status(a.UpdatedAt == at), a.UpdatedAt
		return res, nil

	case store.EntityIdea:
		cur, err := h.d.Store.IdeaForSync(ctx, uid, it.ID)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return res, err
		}
		var stored *version
		if cur != nil {
			stored = &version{UpdatedAt: cur.UpdatedAt, Deleted: cur.DeletedAt != 0, Body: cur.Body}
		}
		in := version{UpdatedAt: at, Deleted: del}
		var idea *store.Idea
		if !del {
			ip := it.Idea
			if ip == nil || strings.TrimSpace(ip.Body) == "" {
				return invalid("idea missing")
			}
			idea = &store.Idea{ID: it.ID, BookID: ip.BookID, Kind: defaultString(ip.Kind, "text"),
				Body: strings.TrimSpace(ip.Body), Locator: ip.Locator, Chapter: ip.Chapter, Quote: ip.Quote,
				CreatedAt: ip.CreatedAt, UpdatedAt: at}
			in.Body = idea.Body
		}
		apply, keep := decide(stored, in, it.Base)
		if keep != copyNone {
			loser := &cur.Idea
			if keep == copyIncoming {
				loser = idea
			}
			id, err := h.ideaCopy(ctx, uid, loser)
			if err != nil {
				return res, err
			}
			res.ConflictID = id
		}
		if !apply {
			r, err := h.settled(res, stored, del)
			if res.ConflictID != "" {
				r.Status = "conflict"
			}
			return r, err
		}
		if del {
			if err := h.d.Store.DeleteIdeaAt(ctx, uid, it.ID, at); err != nil {
				return res, err
			}
			res.Status, res.UpdatedAt = "applied", at
			return res, nil
		}
		if err := h.saveIdeaLoose(ctx, uid, idea); err != nil {
			return res, err
		}
		res.Status, res.UpdatedAt = status(idea.UpdatedAt == at), idea.UpdatedAt
		if res.ConflictID != "" {
			res.Status = "conflict"
		}
		return res, nil

	case store.EntityGroup:
		cur, err := h.d.Store.GroupForSync(ctx, uid, it.ID)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return res, err
		}
		var stored *version
		if cur != nil {
			stored = &version{UpdatedAt: cur.UpdatedAt, Deleted: cur.DeletedAt != 0}
		}
		var g *store.Group
		if !del {
			gp := it.Group
			if gp == nil || cleanGroupName(gp.Name) == "" {
				return invalid("group missing")
			}
			g = &store.Group{ID: it.ID, Name: cleanGroupName(gp.Name), Position: gp.Position,
				CreatedAt: gp.CreatedAt, UpdatedAt: at, NameAt: clientTime(gp.NameAt), PositionAt: clientTime(gp.PositionAt)}
			if cur != nil && cur.DeletedAt == 0 {
				return h.pushGroupMerge(ctx, uid, res, cur, g)
			}
		}
		// A new group, a delete, or an edit of a tombstone: the record rules.
		if apply, _ := decide(stored, version{UpdatedAt: at, Deleted: del}, it.Base); !apply {
			return h.settled(res, stored, del)
		}
		if del {
			if err := h.d.Store.DeleteGroupAt(ctx, uid, it.ID, at); err != nil {
				return res, err
			}
			res.Status, res.UpdatedAt = "applied", at
			return res, nil
		}
		if err := h.d.Store.SaveGroup(ctx, uid, g); err != nil {
			return res, err
		}
		res.Status, res.UpdatedAt = status(g.UpdatedAt == at), g.UpdatedAt
		return res, nil

	case store.EntityMember:
		m := it.Member
		if m == nil {
			gid, bid, ok := store.SplitMemberID(it.ID)
			if !ok {
				return invalid("member missing")
			}
			m = &SyncMember{GroupID: gid, BookID: bid}
		}
		if store.MemberID(m.GroupID, m.BookID) != it.ID {
			return invalid("member id is not groupId|bookId")
		}
		if g, err := h.d.Store.GroupForSync(ctx, uid, m.GroupID); err == nil && g == nil {
			return invalid("group of another user")
		} else if err != nil && !errors.Is(err, store.ErrNotFound) {
			return res, err
		}
		changed, err := h.d.Store.SetMember(ctx, uid, m.GroupID, m.BookID, !del, at)
		if err != nil {
			return h.missing(res, err)
		}
		res.Status, res.UpdatedAt = "applied", at
		if !changed {
			if st, err := h.d.Store.MemberForSync(ctx, uid, m.GroupID, m.BookID); err == nil {
				res.UpdatedAt = st.UpdatedAt
				if st.UpdatedAt != at || (st.DeletedAt != 0) != del {
					res.Status = "stale"
				}
			}
		}
		return res, nil

	case store.EntityPref:
		if del || it.Pref == nil {
			return invalid("a preference is only set")
		}
		v, ok := checkPref(it.ID, it.Pref.Value)
		if !ok {
			return invalid("preference not synced: " + it.ID)
		}
		p, err := h.d.Store.SavePref(ctx, uid, store.Pref{Key: it.ID, Value: v, UpdatedAt: at})
		if err != nil {
			return res, err
		}
		res.Status, res.UpdatedAt = status(p.UpdatedAt == at && p.Value == v), p.UpdatedAt
		return res, nil

	case store.EntityReading:
		r := it.Reading
		if del || r == nil || !dayRe.MatchString(r.Day) || r.BookID != it.ID {
			return invalid("reading missing")
		}
		if deviceID == "" || strings.Contains(deviceID, "|") {
			return invalid("reading needs a deviceId")
		}
		if _, err := h.d.Store.SetReadingTime(ctx, uid, deviceID, it.ID, r.Day, r.Seconds); err != nil {
			return h.missing(res, err)
		}
		res.Status, res.UpdatedAt = "applied", at
		return res, nil
	}
	return invalid("unknown entity")
}

// pushAnnotationMerge applies a pushed annotation over a live stored one,
// field by field (mergeAnnotation).
func (h *handlers) pushAnnotationMerge(ctx context.Context, uid string, res SyncPushResult, stored,
	in *store.Annotation, base int64) (SyncPushResult, error) {
	at := in.UpdatedAt
	store.FillStamps(in, stored)
	store.Clock.Observe(at)
	m := mergeAnnotation(stored, in, base)
	if m.loser != nil {
		id, err := h.annotationCopy(ctx, uid, m.out, m.loser)
		if err != nil {
			return res, err
		}
		res.ConflictID = id
	}
	done := func(st string) (SyncPushResult, error) {
		res.Status = st
		if res.ConflictID != "" {
			res.Status = "conflict"
		}
		return res, nil
	}
	if !m.write {
		res.UpdatedAt = stored.UpdatedAt
		return done("stale")
	}
	out := m.out
	if !m.fromIn {
		out.UpdatedAt = store.Now() // after both versions: every device pulls the merge
	}
	if err := h.d.Store.SaveAnnotation(ctx, uid, &out); err != nil {
		return h.missing(res, err)
	}
	res.UpdatedAt = out.UpdatedAt
	switch {
	case m.fromIn && out.UpdatedAt == at:
		return done("applied")
	case m.fromIn:
		return done("stale")
	default:
		return done("merged")
	}
}

// pushGroupMerge applies a pushed group over a live stored one, field by
// field (mergeGroup).
func (h *handlers) pushGroupMerge(ctx context.Context, uid string, res SyncPushResult, stored, in *store.Group) (SyncPushResult, error) {
	at := in.UpdatedAt
	store.FillGroupStamps(in, stored)
	store.Clock.Observe(at)
	m := mergeGroup(stored, in)
	if !m.write {
		res.Status, res.UpdatedAt = "stale", stored.UpdatedAt
		return res, nil
	}
	out := m.out
	if !m.fromIn {
		out.UpdatedAt = store.Now() // after both versions: every device pulls the merge
	}
	if err := h.d.Store.SaveGroup(ctx, uid, &out); err != nil {
		return res, err
	}
	res.UpdatedAt = out.UpdatedAt
	switch {
	case m.fromIn && out.UpdatedAt == at:
		res.Status = "applied"
	case m.fromIn:
		res.Status = "stale"
	default:
		res.Status = "merged"
	}
	return res, nil
}

func status(applied bool) string {
	if applied {
		return "applied"
	}
	return "stale"
}

// settled reports a change the stored version beat (or that changes nothing).
func (h *handlers) settled(res SyncPushResult, stored *version, del bool) (SyncPushResult, error) {
	res.Status = "stale"
	if stored != nil {
		res.UpdatedAt = stored.UpdatedAt
		if del && stored.Deleted {
			res.Status = "applied" // already deleted
		}
	} else if del {
		res.Status = "applied" // never here: nothing to delete
	}
	return res, nil
}

func (h *handlers) missing(res SyncPushResult, err error) (SyncPushResult, error) {
	if errors.Is(err, store.ErrNotFound) {
		res.Status = "missing"
		return res, nil
	}
	return res, err
}

// saveIdeaLoose saves an idea; a source book the server does not have is dropped.
func (h *handlers) saveIdeaLoose(ctx context.Context, uid string, i *store.Idea) error {
	err := h.d.Store.SaveIdea(ctx, uid, i)
	if errors.Is(err, store.ErrNotFound) && i.BookID != "" {
		i.BookID = ""
		err = h.d.Store.SaveIdea(ctx, uid, i)
	}
	return err
}

// annotationCopy keeps the losing text of a conflict as a note on the same passage.
func (h *handlers) annotationCopy(ctx context.Context, uid string, winner store.Annotation, loser *store.Annotation) (string, error) {
	c := winner
	c.ID = conflictCopyID(winner.ID, loser.UpdatedAt)
	c.Body = loser.Body
	c.Kind = normalizeKind(store.KindNote, loser.Body)
	c.Tags = cleanTags(append(append([]string{}, loser.Tags...), ConflictTag))
	c.CreatedAt, c.UpdatedAt = 0, store.Now()
	c.TextAt, c.ColorAt = 0, 0 // a new record: stamped as of now
	if err := h.d.Store.SaveAnnotation(ctx, uid, &c); err != nil {
		return "", err
	}
	return c.ID, nil
}

// ideaCopy keeps the losing text of a conflict as another idea.
func (h *handlers) ideaCopy(ctx context.Context, uid string, loser *store.Idea) (string, error) {
	c := *loser
	c.ID = conflictCopyID(loser.ID, loser.UpdatedAt)
	body := ConflictPrefix + loser.Body
	if r := []rune(body); len(r) > 4000 {
		body = string(r[:4000])
	}
	c.Body = body
	c.CreatedAt, c.UpdatedAt = 0, store.Now()
	if err := h.saveIdeaLoose(ctx, uid, &c); err != nil {
		return "", err
	}
	return c.ID, nil
}

// --- event stream ---

func (h *handlers) broker() realtime.Broker { return h.d.Broker }

func bearerOrCookie(r *http.Request) string {
	if v := r.Header.Get("Authorization"); strings.HasPrefix(v, "Bearer ") {
		return strings.TrimSpace(strings.TrimPrefix(v, "Bearer "))
	}
	if c, err := r.Cookie(SessionCookie); err == nil {
		return c.Value
	}
	return ""
}

func (h *handlers) events(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	token := bearerOrCookie(r)
	u, err := h.d.Auth.Authenticate(ctx, token)
	if err != nil {
		if !errors.Is(err, auth.ErrUnauthenticated) {
			h.d.Log.Error("sync events auth", "err", err)
		}
		w.Header().Set("Content-Type", "application/problem+json")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte(`{"title":"Unauthorized","status":401,"detail":"请先登录"}`))
		return
	}
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	// The stream outlives any server write timeout.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})

	ch, cancel := h.broker().Subscribe(u.ID)
	defer cancel()

	last := int64(-1)
	if v := r.Header.Get("Last-Event-ID"); v != "" {
		last, _ = strconv.ParseInt(v, 10, 64)
	} else if v := r.URL.Query().Get("since"); v != "" {
		last, _ = strconv.ParseInt(v, 10, 64)
	}
	cur, err := h.d.Store.SyncCursor(ctx, u.ID)
	if err != nil {
		h.d.Log.Error("sync events", "err", err)
		http.Error(w, "服务器内部错误", http.StatusInternalServerError)
		return
	}

	hd := w.Header()
	hd.Set("Content-Type", "text/event-stream; charset=utf-8")
	hd.Set("Cache-Control", "no-cache, no-transform")
	hd.Set("Connection", "keep-alive")
	hd.Set("X-Accel-Buffering", "no") // nginx: do not buffer this response
	w.WriteHeader(http.StatusOK)

	send := func(event string, seq int64) bool {
		n := strconv.FormatInt(seq, 10)
		_, err := w.Write([]byte("id: " + n + "\nevent: " + event + "\ndata: {\"cursor\":" + n + "}\n\n"))
		if err == nil {
			flusher.Flush()
		}
		return err == nil
	}
	if _, err := fmt.Fprint(w, "retry: 3000\n\n"); err != nil {
		return
	}
	sent := cur
	if last >= 0 && cur > last {
		if !send("changed", cur) {
			return
		}
	} else if !send("hello", cur) {
		return
	}

	beat := h.d.SSEHeartbeat
	if beat <= 0 {
		beat = DefaultHeartbeat
	}
	t := time.NewTicker(beat)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case seq := <-ch:
			if seq <= sent {
				continue
			}
			sent = seq
			if !send("changed", seq) {
				return
			}
		case <-t.C:
			// A signed-out or expired session ends the stream; the client's
			// reconnect then gets 401.
			if _, err := h.d.Auth.Authenticate(ctx, token); err != nil {
				return
			}
			if _, err := fmt.Fprint(w, ": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}
