package store_test

import (
	"errors"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/store"
)

func TestGroupsMembersPrefs(t *testing.T) {
	st, ctx := open(t)
	u, lib := seed(t, st, ctx)
	other := &store.User{Name: "other", PasswordHash: "x", Role: "member"}
	must(t, st.CreateUser(ctx, other))
	b := book(lib, "a.epub", "呐喊", "novel")
	must(t, st.UpsertBook(ctx, b))

	g := &store.Group{ID: "g-1", Name: "鲁迅", Position: 1, UpdatedAt: 1000}
	must(t, st.SaveGroup(ctx, u.ID, g))
	// An older rename loses; another user cannot take the id.
	must(t, st.SaveGroup(ctx, u.ID, &store.Group{ID: "g-1", Name: "旧名", Position: 1, UpdatedAt: 900}))
	if gs, _ := st.Groups(ctx, u.ID); len(gs) != 1 || gs[0].Name != "鲁迅" {
		t.Fatalf("groups %+v", gs)
	}
	if err := st.SaveGroup(ctx, other.ID, &store.Group{ID: "g-1", Name: "x", UpdatedAt: 5000}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("other user's save: %v", err)
	}

	// Membership: last writer wins per pair.
	if ch, err := st.SetMember(ctx, u.ID, "g-1", b.ID, true, 2000); err != nil || !ch {
		t.Fatalf("add: %v %v", ch, err)
	}
	if ch, _ := st.SetMember(ctx, u.ID, "g-1", b.ID, false, 1500); ch {
		t.Fatal("an older removal must not win")
	}
	if ms, _ := st.Members(ctx, u.ID); len(ms) != 1 || ms[0].BookID != b.ID {
		t.Fatalf("members %+v", ms)
	}
	if _, err := st.SetMember(ctx, u.ID, "g-1", "no-such-book", true, 0); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("unknown book: %v", err)
	}
	must(t, st.DeleteGroupAt(ctx, u.ID, "g-1", 3000))
	if ms, _ := st.Members(ctx, u.ID); len(ms) != 0 {
		t.Fatalf("a deleted group lists no books: %+v", ms)
	}
	if gs, _ := st.Groups(ctx, u.ID); len(gs) != 0 {
		t.Fatalf("deleted group listed: %+v", gs)
	}

	// Preferences: per key, the newer stamp wins.
	if p, _ := st.SavePref(ctx, u.ID, store.Pref{Key: "reader.fontSize", Value: "20", UpdatedAt: 1000}); p.Value != "20" {
		t.Fatalf("pref %+v", p)
	}
	if p, _ := st.SavePref(ctx, u.ID, store.Pref{Key: "reader.fontSize", Value: "16", UpdatedAt: 900}); p.Value != "20" {
		t.Fatalf("older pref won: %+v", p)
	}
	if ps, _ := st.Prefs(ctx, other.ID); len(ps) != 0 {
		t.Fatalf("other user sees prefs: %+v", ps)
	}

	// Tombstones of groups and members are purged with the others.
	must(t, st.PurgeTombstones(ctx, 1<<62))
	if _, err := st.GroupForSync(ctx, u.ID, "g-1"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("purged group: %v", err)
	}
}

func TestAnnotationFieldStamps(t *testing.T) {
	st, ctx := open(t)
	u, lib := seed(t, st, ctx)
	b := book(lib, "a.epub", "呐喊", "novel")
	must(t, st.UpsertBook(ctx, b))
	a := &store.Annotation{ID: "n-1", BookID: b.ID, Kind: store.KindNote, Locator: "epubcfi(/6/4)", Body: "想法",
		Color: "teal", UpdatedAt: 1000}
	must(t, st.SaveAnnotation(ctx, u.ID, a))
	if a.TextAt != 1000 || a.ColorAt != 1000 {
		t.Fatalf("new record stamps: %+v", a)
	}
	// A colour-only save keeps the text's stamp.
	c := *a
	c.Color, c.UpdatedAt, c.TextAt, c.ColorAt = "rose", 2000, 0, 0
	must(t, st.SaveAnnotation(ctx, u.ID, &c))
	if c.TextAt != 1000 || c.ColorAt != 2000 {
		t.Fatalf("colour edit stamps: %+v", c)
	}
	// A text save keeps the colour's stamp.
	d := c
	d.Body, d.UpdatedAt, d.TextAt, d.ColorAt = "新想法", 3000, 0, 0
	must(t, st.SaveAnnotation(ctx, u.ID, &d))
	if d.TextAt != 3000 || d.ColorAt != 2000 {
		t.Fatalf("text edit stamps: %+v", d)
	}
}
