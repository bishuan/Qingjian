package syncclient

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"sort"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/api"
	"github.com/bishuan/Qingjian/server/internal/store"
)

// Two-way replication between two endpoints of the sync protocol: a local
// library that is primary (the desktop's embedded engine) and a remote sync
// server. Each side keeps its own change log; a run pushes what changed on
// the local side since its cursor to the remote, then what changed on the
// remote since its cursor to the local side. Both servers apply a push with
// the same rules (last writer wins on the hybrid logical clock, conflict
// copies for text edited on both sides, field-level merges of highlights and
// shelf groups, tombstones), so nothing is merged here; this only moves
// changes, with their field stamps, and remembers which version both sides
// have.
//
// Books are not copied. Progress, bookmarks, notes, group memberships and
// reading time travel for the books both sides have (matched by content
// hash); ideas all travel, their source book mapped between the two ids;
// shelf groups and synced preferences travel as they are. Reading time is
// per device: each row is pushed under the device that read it, so totals
// add up on both sides without counting a device twice.

// State is what replication remembers between runs. Keep it with the local
// library, one per remote server and user.
type State struct {
	LocalCursor  int64 `json:"localCursor"`
	RemoteCursor int64 `json:"remoteCursor"`
	// Synced is, per record ("entity:id", the remote's id for progress), the
	// version (updatedAt) both sides are known to have. It is the base of a
	// push (detects edits on both sides) and stops a change from echoing back.
	Synced map[string]int64 `json:"synced"`
	// Links fingerprints the matched books: when it changes, both change
	// logs are read again from the start, so newly matched books catch up.
	Links string `json:"links"`
}

// Result counts what one run moved.
type Result struct {
	Up        int `json:"up"`
	Down      int `json:"down"`
	Conflicts int `json:"conflicts"`
	// Missing: changes for a book the other side does not have.
	Missing int `json:"missing"`
	// Linked: books matched on both sides.
	Linked int `json:"linked"`
	// BooksChanged: a library changed on either side (run again to re-match).
	BooksChanged bool `json:"booksChanged"`
}

// pushBatch keeps a push request well under the server's limit.
const pushBatch = 200

// Replicate runs one two-way pass. localBooks maps each local book id to the
// SHA-256 of its file. st is updated in place; save it after a nil error
// (after an error it is still consistent: cursors only move once a batch
// was applied).
func Replicate(ctx context.Context, local, remote *Client, deviceID string, localBooks map[string]string, st *State) (Result, error) {
	var res Result
	if st.Synced == nil {
		st.Synced = map[string]int64{}
	}
	hashes := make([]string, 0, len(localBooks))
	byHash := make(map[string]string, len(localBooks))
	for id, h := range localBooks {
		h = strings.ToLower(h)
		if h == "" {
			continue
		}
		if _, dup := byHash[h]; !dup {
			hashes = append(hashes, h)
		}
		byHash[h] = id
	}
	sort.Strings(hashes)
	matched, err := remote.Match(ctx, hashes)
	if err != nil {
		return res, err
	}
	toRemote := map[string]string{}
	toLocal := map[string]string{}
	pairs := make([]string, 0, len(matched))
	for h, rid := range matched {
		lid, ok := byHash[h]
		if !ok {
			continue
		}
		toRemote[lid], toLocal[rid] = rid, lid
		pairs = append(pairs, lid+"="+rid)
	}
	sort.Strings(pairs)
	sum := sha256.Sum256([]byte(strings.Join(pairs, "\n")))
	fp := hex.EncodeToString(sum[:])
	res.Linked = len(pairs)
	if fp != st.Links {
		st.LocalCursor, st.RemoteCursor, st.Links = 0, 0, fp
	}

	up := direction{src: local, dst: remote, books: toRemote, up: true}
	if err := up.run(ctx, deviceID, &st.LocalCursor, st, &res); err != nil {
		return res, err
	}
	down := direction{src: remote, dst: local, books: toLocal}
	if err := down.run(ctx, deviceID, &st.RemoteCursor, st, &res); err != nil {
		return res, err
	}
	return res, nil
}

type direction struct {
	src, dst *Client
	// books maps a source book id to the destination's.
	books map[string]string
	up    bool
}

type pending struct {
	key  string
	item PushItem
	// device pushes the item under this device id instead of the
	// replicator's (reading time keeps the device that read).
	device string
}

func (d direction) run(ctx context.Context, deviceID string, cursor *int64, st *State, res *Result) error {
	since := *cursor
	full := since == 0
	reset := false
	seen := map[string]bool{}
	var items []pending
	for {
		page, err := d.src.Pull(ctx, since, full && since > 0)
		if err != nil {
			return err
		}
		if page.Reset {
			reset, full = true, true
		}
		for i := range page.Changes {
			c := &page.Changes[i]
			if c.Entity == store.EntityBook {
				res.BooksChanged = true
				continue
			}
			key, ok := d.key(c)
			if !ok {
				continue
			}
			seen[key] = true
			if it, ok := d.convert(c, st.Synced[key]); ok {
				p := pending{key: key, item: it}
				if c.Entity == store.EntityReading && c.Reading != nil {
					p.device = c.Reading.DeviceID
				}
				items = append(items, p)
			}
		}
		since = page.Cursor
		if !page.More {
			break
		}
	}
	// A reset pull is complete: what both sides had and is not in it was
	// deleted on the source after its tombstone was purged.
	if reset {
		for key, at := range st.Synced {
			entity, id, _ := strings.Cut(key, ":")
			if seen[key] || at <= 0 {
				continue
			}
			switch entity {
			case store.EntityProgress, store.EntityPref, store.EntityReading:
				continue // never deleted on their own
			}
			id, ok := d.dstID(entity, id)
			if !ok {
				continue
			}
			items = append(items, pending{key: key, item: PushItem{Entity: entity, ID: id, Op: "delete", UpdatedAt: at, Base: at}})
		}
	}
	// Everything but reading time goes in log order under the replicator's
	// device (a group before the books put in it); reading time follows,
	// one run of pushes per device that read.
	var runs [][]pending
	var ordered []pending
	byDevice := map[string][]pending{}
	var devices []string
	for _, p := range items {
		if p.device == "" {
			ordered = append(ordered, p)
			continue
		}
		if _, ok := byDevice[p.device]; !ok {
			devices = append(devices, p.device)
		}
		byDevice[p.device] = append(byDevice[p.device], p)
	}
	runs = append(runs, ordered)
	for _, dev := range devices {
		runs = append(runs, byDevice[dev])
	}
	for _, run := range runs {
		dev := deviceID
		if len(run) > 0 && run[0].device != "" {
			dev = run[0].device
		}
		if err := d.push(ctx, dev, run, st, res); err != nil {
			return err
		}
	}
	*cursor = since
	return nil
}

func (d direction) push(ctx context.Context, deviceID string, items []pending, st *State, res *Result) error {
	for k := 0; k < len(items); k += pushBatch {
		batch := items[k:min(k+pushBatch, len(items))]
		list := make([]PushItem, len(batch))
		for j := range batch {
			list[j] = batch[j].item
		}
		out, err := d.dst.Push(ctx, deviceID, list)
		if err != nil {
			return err
		}
		for j, r := range out.Results {
			p := batch[j]
			switch r.Status {
			case "merged":
				// The destination merged it with its own version field by
				// field; the merge (newer) comes back the other way, based on
				// the version the source has now.
				st.Synced[p.key] = p.item.UpdatedAt
			case "applied", "conflict":
				if r.Status == "conflict" {
					res.Conflicts++
				}
				if r.UpdatedAt != p.item.UpdatedAt && r.Status == "conflict" {
					continue // the destination's text won; it comes back the other way
				}
				if d.up {
					res.Up++
				} else {
					res.Down++
				}
				if p.item.Op == "delete" {
					delete(st.Synced, p.key)
				} else {
					st.Synced[p.key] = p.item.UpdatedAt
				}
			case "missing":
				res.Missing++
			}
			// stale: the destination has a newer version, which travels the
			// other way. invalid: nothing to retry.
		}
	}
	return nil
}

// key names a record the same way in both directions: by the remote's ids.
func (d direction) key(c *Change) (string, bool) {
	id := c.ID
	if d.up {
		var ok bool
		if id, ok = d.mapID(c.Entity, id); !ok {
			return "", false
		}
	}
	return c.Entity + ":" + id, true
}

// mapID turns a source record id into the destination's: the ids that
// contain a book id (progress, member, reading) take the other side's book.
// false: a book the destination does not have, or a malformed id.
func (d direction) mapID(entity, id string) (string, bool) {
	switch entity {
	case store.EntityProgress:
		return d.book(id)
	case store.EntityMember:
		g, b, ok := store.SplitMemberID(id)
		if !ok {
			return "", false
		}
		if b, ok = d.book(b); !ok {
			return "", false
		}
		return store.MemberID(g, b), true
	case store.EntityReading:
		b, day, dev, ok := store.SplitReadingID(id)
		if !ok {
			return "", false
		}
		if b, ok = d.book(b); !ok {
			return "", false
		}
		return store.ReadingID(b, day, dev), true
	}
	return id, true
}

// dstID is the destination's id for a record named by its key (remote ids).
func (d direction) dstID(entity, id string) (string, bool) {
	if d.up {
		return id, true
	}
	return d.mapID(entity, id)
}

func (d direction) book(id string) (string, bool) {
	if id == "" {
		return "", false
	}
	v, ok := d.books[id]
	return v, ok
}

// convert turns a pulled change into the push that carries it to the other
// side; false when there is nothing to send (already there, a book the other
// side lacks, an entity this client does not know).
func (d direction) convert(c *Change, synced int64) (PushItem, bool) {
	if c.UpdatedAt != 0 && c.UpdatedAt == synced {
		return PushItem{}, false
	}
	it := PushItem{Entity: c.Entity, ID: c.ID, Op: "upsert", UpdatedAt: c.UpdatedAt, Base: synced}
	if c.Deleted {
		if synced == 0 || c.Entity == store.EntityProgress {
			return it, false // never shared, or a book's progress gone with the book
		}
		switch c.Entity {
		case store.EntityPref, store.EntityReading:
			return it, false // never deleted on their own (a book's reading goes with the book)
		case store.EntityMember:
			id, ok := d.mapID(c.Entity, c.ID)
			if !ok {
				return it, false
			}
			it.ID = id
			g, b, _ := store.SplitMemberID(id)
			it.Member = &api.SyncMember{GroupID: g, BookID: b}
		}
		it.Op = "delete"
		if it.UpdatedAt <= 0 {
			it.UpdatedAt = synced // tombstone purged: delete what both had
		}
		return it, true
	}
	if it.UpdatedAt <= 0 {
		return it, false
	}
	switch c.Entity {
	case store.EntityProgress:
		p := c.Progress
		rid, ok := d.book(c.ID)
		if p == nil || !ok || p.Locator == "" {
			return it, false
		}
		it.ID = rid
		it.Progress = &api.SyncProgressPush{Locator: p.Locator, Percent: clamp01(p.Percent), Chapter: p.Chapter, Finished: p.Finished}
	case store.EntityBookmark:
		b := c.Bookmark
		if b == nil || b.Locator == "" {
			return it, false
		}
		bid, ok := d.book(b.BookID)
		if !ok {
			return it, false
		}
		v := *b
		v.BookID, v.Percent = bid, clamp01(v.Percent)
		it.Bookmark = &v
	case store.EntityAnnotation:
		a := c.Annotation
		if a == nil || a.Locator == "" {
			return it, false
		}
		bid, ok := d.book(a.BookID)
		if !ok {
			return it, false
		}
		it.Annotation = &api.SyncAnnotationPush{BookID: bid, AnnotationInput: api.AnnotationInput{
			Kind: a.Kind, Locator: a.Locator, Chapter: a.Chapter, Quote: a.Quote, Body: a.Body,
			Color: a.Color, Tags: a.Tags, Position: clamp01(a.Position), CreatedAt: a.CreatedAt,
			TextAt: a.TextAt, ColorAt: a.ColorAt}}
	case store.EntityIdea:
		i := c.Idea
		if i == nil || strings.TrimSpace(i.Body) == "" || (i.Kind != "text" && i.Kind != "sticky") {
			return it, false
		}
		in := &api.IdeaInput{Kind: i.Kind, Body: i.Body, CreatedAt: i.CreatedAt}
		if bid, ok := d.book(i.BookID); ok {
			in.BookID, in.Locator, in.Chapter, in.Quote = bid, i.Locator, i.Chapter, i.Quote
		}
		it.Idea = in
	case store.EntityGroup:
		g := c.Group
		if g == nil || strings.TrimSpace(g.Name) == "" {
			return it, false
		}
		v := *g // the field stamps travel too: a rename and a reorder merge
		it.Group = &v
	case store.EntityMember:
		id, ok := d.mapID(c.Entity, c.ID)
		if !ok {
			return it, false
		}
		g, b, _ := store.SplitMemberID(id)
		it.ID, it.Member = id, &api.SyncMember{GroupID: g, BookID: b}
	case store.EntityPref:
		if c.Pref == nil {
			return it, false
		}
		it.Pref = &api.SyncPref{Value: c.Pref.Value}
	case store.EntityReading:
		r := c.Reading
		// A row without a device (an old client's) cannot be pushed under
		// its own device; leave it where it is rather than count it twice.
		if r == nil || r.DeviceID == "" || strings.Contains(r.DeviceID, "|") || r.Seconds <= 0 {
			return it, false
		}
		bid, ok := d.book(r.BookID)
		if !ok {
			return it, false
		}
		it.ID = bid
		it.Reading = &api.SyncReading{BookID: bid, Day: r.Day, Seconds: min(r.Seconds, 86400)}
	default:
		// An entity added to the protocol after this client: not carried yet.
		return it, false
	}
	return it, true
}

func clamp01(f float64) float64 {
	switch {
	case f < 0:
		return 0
	case f > 1:
		return 1
	}
	return f
}
