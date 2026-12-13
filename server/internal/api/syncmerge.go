package api

import (
	"strconv"

	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/google/uuid"
)

// Conflict rules of a push (技术方案 §8.3), pure so they are unit-tested.
//
// Records are compared whole on updatedAt, the hybrid logical clock (last
// writer wins; on a tie what is stored stays). Text is never lost: when the
// body of a note or an idea was changed on the server after the pushing
// device last synced it (base) and the pushing device changed it too, the
// newer body wins the record and the older one is kept as a separate
// conflict copy. Deletes are tombstones: a delete wins over an edit made
// before it, an edit made after a delete brings the record back.

// version is the part of a record the rules look at.
type version struct {
	UpdatedAt int64
	Deleted   bool
	Body      string
}

// Copy says whose body becomes the conflict copy.
type copyFrom int

const (
	copyNone copyFrom = iota
	copyStored
	copyIncoming
)

// decide returns whether the incoming version replaces the stored one (nil:
// none stored) and which body, if any, must be kept as a conflict copy.
// base is the stored updatedAt the pushing device last saw (0: unknown).
func decide(stored *version, in version, base int64) (apply bool, keep copyFrom) {
	if stored == nil {
		return !in.Deleted, copyNone
	}
	if in.Deleted {
		if stored.Deleted {
			return false, copyNone
		}
		// An edit after the delete survives (it is pulled back to the deleting device).
		return in.UpdatedAt >= stored.UpdatedAt, copyNone
	}
	if stored.Deleted {
		return in.UpdatedAt > stored.UpdatedAt, copyNone // edited after the delete: revive
	}
	concurrent := base > 0 && stored.UpdatedAt > base && in.Body != stored.Body &&
		stored.Body != "" && in.Body != ""
	if in.UpdatedAt > stored.UpdatedAt {
		if concurrent {
			return true, copyStored
		}
		return true, copyNone
	}
	if concurrent {
		return false, copyIncoming
	}
	return false, copyNone
}

// conflictCopyNamespace makes conflict copy ids deterministic: a retried
// push creates the same copy again instead of a second one.
var conflictCopyNamespace = uuid.MustParse("6f1c2a52-6a4b-4f0e-9a51-7d5c3b1e9a20")

func conflictCopyID(id string, loserUpdatedAt int64) string {
	return uuid.NewSHA1(conflictCopyNamespace, []byte(id+":"+strconv.FormatInt(loserUpdatedAt, 10))).String()
}

// ConflictTag marks an annotation that holds the losing side of a conflict;
// an idea gets ConflictPrefix in front of its text instead.
const (
	ConflictTag    = "冲突副本"
	ConflictPrefix = "【冲突副本】"
)

// Annotations merge field by field (技术方案 §8.3): the text (body, kind,
// tags) and the colour each carry their own stamp, so a colour changed on
// one device and the text changed on another both survive. Only when both
// devices changed the text since the pushing device last synced (base) is
// the older text kept as a conflict copy. The passage itself (locator,
// quote, chapter, position) follows the record's updatedAt.
type annotationMerge struct {
	out    store.Annotation  // the merged record (stamps included)
	write  bool              // out differs from what is stored
	fromIn bool              // out is the incoming record as pushed
	loser  *store.Annotation // the text to keep as a conflict copy, if any
}

// mergeAnnotation merges a live incoming annotation into a live stored one.
// Both carry their field stamps (store.FillStamps).
func mergeAnnotation(stored, in *store.Annotation, base int64) annotationMerge {
	m := annotationMerge{}
	rec := stored
	if in.UpdatedAt > stored.UpdatedAt {
		rec = in
	}
	m.out = *rec
	m.out.BookTitle = stored.BookTitle
	textIn := in.TextAt > stored.TextAt
	src := stored
	if textIn {
		src = in
	}
	m.out.Body, m.out.Kind, m.out.Tags, m.out.TextAt = src.Body, src.Kind, src.Tags, src.TextAt
	src = stored
	if in.ColorAt > stored.ColorAt {
		src = in
	}
	m.out.Color, m.out.ColorAt = src.Color, src.ColorAt
	if base > 0 && stored.TextAt > base && in.TextAt > base && in.Body != stored.Body &&
		in.Body != "" && stored.Body != "" {
		if textIn {
			m.loser = stored
		} else {
			m.loser = in
		}
	}
	switch {
	case sameAnnotation(&m.out, stored):
	case sameAnnotation(&m.out, in) && in.UpdatedAt > stored.UpdatedAt:
		m.write, m.fromIn = true, true
	default:
		m.write = true
	}
	return m
}

func sameAnnotation(a, b *store.Annotation) bool {
	return store.SameText(a, b) && a.Color == b.Color && a.Locator == b.Locator && a.Chapter == b.Chapter &&
		a.Quote == b.Quote && a.Position == b.Position
}

// Shelf groups merge field by field too (技术方案 §8.3): the name and the
// position each carry their own stamp, so a rename on one device and a
// reorder on another both survive. On a tie what is stored stays. Neither
// field is text worth a conflict copy.
type groupMerge struct {
	out    store.Group // the merged record (stamps included)
	write  bool        // out differs from what is stored
	fromIn bool        // out is the incoming record as pushed
}

// mergeGroup merges a live incoming group into a live stored one. Both
// carry their field stamps (store.FillGroupStamps).
func mergeGroup(stored, in *store.Group) groupMerge {
	m := groupMerge{out: *stored}
	if in.NameAt > stored.NameAt {
		m.out.Name, m.out.NameAt = in.Name, in.NameAt
	}
	if in.PositionAt > stored.PositionAt {
		m.out.Position, m.out.PositionAt = in.Position, in.PositionAt
	}
	switch {
	case m.out.Name == stored.Name && m.out.Position == stored.Position:
		// Nothing of the push is newer: what is stored stays.
	case m.out.Name == in.Name && m.out.Position == in.Position && in.UpdatedAt > stored.UpdatedAt:
		m.write, m.fromIn = true, true
		m.out.UpdatedAt = in.UpdatedAt
	default:
		m.write = true
	}
	return m
}
