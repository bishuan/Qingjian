package api

import (
	"testing"

	"github.com/bishuan/Qingjian/server/internal/store"
)

func TestDecide(t *testing.T) {
	live := func(at int64, body string) *version { return &version{UpdatedAt: at, Body: body} }
	dead := func(at int64) *version { return &version{UpdatedAt: at, Deleted: true} }
	cases := []struct {
		name   string
		stored *version
		in     version
		base   int64
		apply  bool
		keep   copyFrom
	}{
		{"new record", nil, version{UpdatedAt: 5, Body: "a"}, 0, true, copyNone},
		{"delete of unknown record", nil, version{UpdatedAt: 5, Deleted: true}, 0, false, copyNone},
		{"newer wins", live(10, "a"), version{UpdatedAt: 20, Body: "b"}, 10, true, copyNone},
		{"older loses", live(30, "a"), version{UpdatedAt: 20, Body: "a"}, 30, false, copyNone},
		{"tie keeps stored", live(30, "a"), version{UpdatedAt: 30, Body: "a"}, 30, false, copyNone},
		{"both edited, incoming newer: stored body copied", live(30, "server"), version{UpdatedAt: 40, Body: "phone"}, 10, true, copyStored},
		{"both edited, stored newer: incoming body copied", live(50, "server"), version{UpdatedAt: 40, Body: "phone"}, 10, false, copyIncoming},
		{"same text on both sides is no conflict", live(50, "same"), version{UpdatedAt: 40, Body: "same"}, 10, false, copyNone},
		{"server unchanged since base: plain update", live(10, "old"), version{UpdatedAt: 40, Body: "new"}, 10, true, copyNone},
		{"unknown base: plain LWW", live(30, "server"), version{UpdatedAt: 40, Body: "phone"}, 0, true, copyNone},
		{"an emptied body is not copied", live(30, ""), version{UpdatedAt: 40, Body: "phone"}, 10, true, copyNone},
		{"delete after edit wins", live(10, "a"), version{UpdatedAt: 20, Deleted: true}, 10, true, copyNone},
		{"edit after delete survives the delete", live(30, "a"), version{UpdatedAt: 20, Deleted: true}, 10, false, copyNone},
		{"delete twice", dead(10), version{UpdatedAt: 20, Deleted: true}, 10, false, copyNone},
		{"edit after delete revives", dead(10), version{UpdatedAt: 20, Body: "b"}, 5, true, copyNone},
		{"edit before delete stays deleted", dead(30), version{UpdatedAt: 20, Body: "b"}, 5, false, copyNone},
	}
	for _, c := range cases {
		apply, keep := decide(c.stored, c.in, c.base)
		if apply != c.apply || keep != c.keep {
			t.Errorf("%s: apply=%v keep=%v, want %v %v", c.name, apply, keep, c.apply, c.keep)
		}
	}
}

func TestConflictCopyIDDeterministic(t *testing.T) {
	a, b := conflictCopyID("x", 1), conflictCopyID("x", 1)
	if a != b || a == conflictCopyID("x", 2) || a == conflictCopyID("y", 1) {
		t.Fatal("conflict copy ids must be stable per record and version")
	}
}

func TestMergeAnnotation(t *testing.T) {
	ann := func(at, textAt, colorAt int64, body, color string) *store.Annotation {
		return &store.Annotation{ID: "n", BookID: "b", Kind: normalizeKind("", body), Locator: "cfi", Body: body,
			Color: color, Tags: []string{}, UpdatedAt: at, TextAt: textAt, ColorAt: colorAt}
	}
	// Phone (synced at 1000) changed the colour at 2000; the Web changed the text at 3000.
	stored := ann(3000, 3000, 1000, "网页改的", "teal")
	m := mergeAnnotation(stored, ann(2000, 1000, 2000, "原文", "rose"), 1000)
	if !m.write || m.fromIn || m.loser != nil || m.out.Body != "网页改的" || m.out.Color != "rose" {
		t.Fatalf("colour vs text: %+v", m)
	}
	// The other way round: the phone's newer text, the server's colour.
	m = mergeAnnotation(ann(2000, 1000, 2000, "原文", "rose"), ann(3000, 3000, 1000, "手机改的", "teal"), 1000)
	if !m.write || m.loser != nil || m.out.Body != "手机改的" || m.out.Color != "rose" {
		t.Fatalf("text vs colour: %+v", m)
	}
	// Both changed the text: the newer wins, the older is the copy; colours merge as usual.
	m = mergeAnnotation(ann(3000, 3000, 1000, "网页改的", "teal"), ann(2000, 2000, 2000, "手机改的", "blue"), 1000)
	if m.loser == nil || m.loser.Body != "手机改的" || m.out.Body != "网页改的" || m.out.Color != "blue" {
		t.Fatalf("both texts: %+v", m)
	}
	// A plain newer edit is applied as pushed; a repeat changes nothing.
	m = mergeAnnotation(ann(1000, 1000, 1000, "a", "teal"), ann(2000, 2000, 1000, "b", "teal"), 1000)
	if !m.write || !m.fromIn || m.loser != nil {
		t.Fatalf("plain edit: %+v", m)
	}
	m = mergeAnnotation(ann(2000, 2000, 1000, "b", "teal"), ann(2000, 2000, 1000, "b", "teal"), 1000)
	if m.write || m.loser != nil {
		t.Fatalf("repeat: %+v", m)
	}
}
