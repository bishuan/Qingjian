package store_test

import (
	"errors"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/store"
)

func TestAnnotations(t *testing.T) {
	st, ctx := open(t)
	u, lib := seed(t, st, ctx)
	other := &store.User{Name: "other", PasswordHash: "x", Role: "member"}
	must(t, st.CreateUser(ctx, other))
	b1 := book(lib, "a.epub", "呐喊", "novel")
	b2 := book(lib, "b.epub", "Deep Learning", "pro")
	must(t, st.UpsertBook(ctx, b1))
	must(t, st.UpsertBook(ctx, b2))

	h := &store.Annotation{BookID: b1.ID, Kind: store.KindHighlight, Locator: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
		Chapter: "故乡", Quote: "我冒了严寒", Color: "teal", Position: 0.4, UpdatedAt: 1000}
	must(t, st.SaveAnnotation(ctx, u.ID, h))
	if h.ID == "" || h.BookTitle != "呐喊" || h.CreatedAt != 1000 || len(h.Tags) != 0 {
		t.Fatalf("saved %+v", h)
	}
	n := &store.Annotation{ID: "client-id-1", BookID: b2.ID, Kind: store.KindNote, Locator: "epubcfi(/6/2!/4/2,/1:0,/1:3)",
		Quote: "Backprop", Body: "chain rule", Tags: []string{"核心概念"}, Color: "amber", UpdatedAt: 2000}
	must(t, st.SaveAnnotation(ctx, u.ID, n))
	ai := &store.Annotation{BookID: b2.ID, Kind: store.KindAI, Locator: "epubcfi(/6/2!/4/4,/1:0,/1:3)", Quote: "ReLU",
		Body: "an AI explanation", UpdatedAt: 3000}
	must(t, st.SaveAnnotation(ctx, u.ID, ai))

	all, err := st.Annotations(ctx, u.ID, store.NoteFilter{})
	must(t, err)
	if len(all) != 3 || all[0].ID != ai.ID || all[2].ID != h.ID {
		t.Fatalf("newest first: %+v", all)
	}
	for _, c := range []struct {
		f    store.NoteFilter
		want int
	}{
		{store.NoteFilter{BookID: b2.ID}, 2},
		{store.NoteFilter{Kind: store.KindAI}, 1},
		{store.NoteFilter{Query: "CHAIN"}, 1}, // ASCII case-insensitive
		{store.NoteFilter{Query: "核心"}, 1},    // tags
		{store.NoteFilter{Query: "呐喊"}, 1},    // book title
		{store.NoteFilter{Query: "故乡"}, 1},    // chapter
		{store.NoteFilter{Query: "%"}, 0},     // literal, not a wildcard
		{store.NoteFilter{BookID: b1.ID, Kind: store.KindNote}, 0},
	} {
		got, err := st.Annotations(ctx, u.ID, c.f)
		must(t, err)
		if len(got) != c.want {
			t.Errorf("%+v: %d results, want %d", c.f, len(got), c.want)
		}
	}

	// Per-user isolation: another user sees nothing, cannot read, update or delete.
	if got, _ := st.Annotations(ctx, other.ID, store.NoteFilter{}); len(got) != 0 {
		t.Fatalf("other user sees %d annotations", len(got))
	}
	if _, err := st.Annotation(ctx, other.ID, h.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("other user reads: %v", err)
	}
	steal := &store.Annotation{ID: h.ID, BookID: b1.ID, Kind: store.KindNote, Locator: "x", Body: "mine", UpdatedAt: 9000}
	if err := st.SaveAnnotation(ctx, other.ID, steal); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("other user overwrites: %v", err)
	}
	if err := st.DeleteAnnotation(ctx, other.ID, h.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("other user deletes: %v", err)
	}
	// The same id cannot move to another book.
	moved := &store.Annotation{ID: h.ID, BookID: b2.ID, Kind: store.KindHighlight, Locator: "x", UpdatedAt: 9000}
	if err := st.SaveAnnotation(ctx, u.ID, moved); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("moved to another book: %v", err)
	}

	// Last writer wins: a stale update returns the stored row unchanged.
	stale := &store.Annotation{ID: n.ID, BookID: b2.ID, Kind: store.KindNote, Locator: n.Locator, Body: "old", UpdatedAt: 1500}
	must(t, st.SaveAnnotation(ctx, u.ID, stale))
	if stale.Body != "chain rule" || stale.UpdatedAt != 2000 {
		t.Fatalf("stale write won: %+v", stale)
	}
	newer := *n
	newer.Body, newer.Color, newer.UpdatedAt = "chain rule, twice", "blue", 2500
	must(t, st.SaveAnnotation(ctx, u.ID, &newer))
	if got, _ := st.Annotation(ctx, u.ID, n.ID); got.Body != "chain rule, twice" || got.Color != "blue" || got.CreatedAt != 2000 {
		t.Fatalf("update: %+v", got)
	}

	// Delete is a tombstone; a newer save brings the row back.
	must(t, st.DeleteAnnotation(ctx, u.ID, h.ID))
	if err := st.DeleteAnnotation(ctx, u.ID, h.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("double delete: %v", err)
	}
	if _, err := st.Annotation(ctx, u.ID, h.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("deleted still readable: %v", err)
	}
	if got, _ := st.Annotations(ctx, u.ID, store.NoteFilter{}); len(got) != 2 {
		t.Fatalf("after delete: %d", len(got))
	}
	back := *h
	back.UpdatedAt = store.Now() + 1000
	must(t, st.SaveAnnotation(ctx, u.ID, &back))
	if got, _ := st.Annotations(ctx, u.ID, store.NoteFilter{}); len(got) != 3 {
		t.Fatalf("after revive: %d", len(got))
	}

	// Unknown book: not found (foreign key).
	if err := st.SaveAnnotation(ctx, u.ID, &store.Annotation{BookID: "nope", Kind: store.KindHighlight, Locator: "x"}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("unknown book: %v", err)
	}

	// Removing the book removes its annotations.
	must(t, st.DeleteBook(ctx, b2, true))
	if got, _ := st.Annotations(ctx, u.ID, store.NoteFilter{}); len(got) != 1 {
		t.Fatalf("after book delete: %d", len(got))
	}
}

func TestIdeas(t *testing.T) {
	st, ctx := open(t)
	u, lib := seed(t, st, ctx)
	other := &store.User{Name: "other", PasswordHash: "x", Role: "member"}
	must(t, st.CreateUser(ctx, other))
	b := book(lib, "a.epub", "呐喊", "novel")
	must(t, st.UpsertBook(ctx, b))

	quick := &store.Idea{Body: "读书笔记可以按「概念—例子—疑问」三栏整理。", UpdatedAt: 1000}
	must(t, st.SaveIdea(ctx, u.ID, quick))
	if quick.Kind != "text" || quick.BookID != "" || quick.BookTitle != "" {
		t.Fatalf("quick idea %+v", quick)
	}
	sourced := &store.Idea{Body: "希望本是无所谓有", BookID: b.ID, Locator: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
		Chapter: "故乡", Quote: "其实地上本没有路", Kind: "sticky", UpdatedAt: 2000}
	must(t, st.SaveIdea(ctx, u.ID, sourced))
	if sourced.BookTitle != "呐喊" {
		t.Fatalf("sourced idea %+v", sourced)
	}
	list, err := st.Ideas(ctx, u.ID, store.NoteFilter{})
	must(t, err)
	if len(list) != 2 || list[0].ID != sourced.ID {
		t.Fatalf("ideas %+v", list)
	}
	if got, _ := st.Ideas(ctx, u.ID, store.NoteFilter{Query: "地上"}); len(got) != 1 {
		t.Fatalf("query quote: %d", len(got))
	}
	if got, _ := st.Ideas(ctx, u.ID, store.NoteFilter{BookID: b.ID}); len(got) != 1 {
		t.Fatalf("by book: %d", len(got))
	}
	if got, _ := st.Ideas(ctx, other.ID, store.NoteFilter{}); len(got) != 0 {
		t.Fatalf("other user sees %d ideas", len(got))
	}
	if err := st.SaveIdea(ctx, other.ID, &store.Idea{ID: quick.ID, Body: "x", UpdatedAt: 9000}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("other user overwrites: %v", err)
	}
	if err := st.DeleteIdea(ctx, other.ID, quick.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("other user deletes: %v", err)
	}
	if err := st.SaveIdea(ctx, u.ID, &store.Idea{Body: "x", BookID: "nope"}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("unknown book: %v", err)
	}

	// Removing the book keeps the idea and drops its source.
	must(t, st.DeleteBook(ctx, b, true))
	got, err := st.Idea(ctx, u.ID, sourced.ID)
	must(t, err)
	if got.BookID != "" || got.BookTitle != "" || got.Body != sourced.Body {
		t.Fatalf("after book delete: %+v", got)
	}
	must(t, st.DeleteIdea(ctx, u.ID, quick.ID))
	if got, _ := st.Ideas(ctx, u.ID, store.NoteFilter{}); len(got) != 1 {
		t.Fatalf("after delete: %d", len(got))
	}
}
