package store_test

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/db"
	"github.com/bishuan/Qingjian/server/internal/store"
)

func open(t *testing.T) (*store.Store, context.Context) {
	t.Helper()
	ctx := context.Background()
	d, err := db.Open(ctx, filepath.Join(t.TempDir(), "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	return store.New(d), ctx
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func seed(t *testing.T, st *store.Store, ctx context.Context) (*store.User, *store.Library) {
	t.Helper()
	u := &store.User{Name: "Admin", PasswordHash: "x"}
	must(t, st.CreateFirstAdmin(ctx, u))
	lib := &store.Library{Name: "lib", Path: "/books", Shared: true}
	must(t, st.CreateLibrary(ctx, lib))
	return u, lib
}

func book(lib *store.Library, path, title, typ string, authors ...string) *store.Book {
	return &store.Book{LibraryID: lib.ID, Type: typ, Format: "epub", Title: title, Authors: authors,
		FilePath: path, FileHash: "h-" + path, Size: 1, ModTime: 1}
}

func TestUsersSessionsSettings(t *testing.T) {
	st, ctx := open(t)
	u, _ := seed(t, st, ctx)
	if err := st.CreateFirstAdmin(ctx, &store.User{Name: "second", PasswordHash: "x"}); !errors.Is(err, store.ErrConflict) {
		t.Fatalf("second first-admin: %v", err)
	}
	if err := st.CreateUser(ctx, &store.User{Name: "admin", PasswordHash: "x", Role: "member"}); !errors.Is(err, store.ErrConflict) {
		t.Fatalf("duplicate name (NOCASE): %v", err)
	}
	if got, err := st.UserByName(ctx, "ADMIN"); err != nil || got.ID != u.ID || got.Role != "admin" {
		t.Fatalf("UserByName: %+v %v", got, err)
	}
	if _, err := st.UserByID(ctx, "nope"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("UserByID missing: %v", err)
	}
	must(t, st.CreateSession(ctx, store.Session{TokenHash: "t1", UserID: u.ID, ExpiresAt: store.Now() + 60_000}, "ua"))
	must(t, st.CreateSession(ctx, store.Session{TokenHash: "t0", UserID: u.ID, ExpiresAt: store.Now() - 1}, "ua"))
	if got, err := st.SessionUser(ctx, "t1"); err != nil || got.ID != u.ID {
		t.Fatalf("SessionUser: %v", err)
	}
	if _, err := st.SessionUser(ctx, "t0"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("expired session: %v", err)
	}
	must(t, st.PurgeExpiredSessions(ctx))
	must(t, st.DeleteSession(ctx, "t1"))
	if _, err := st.SessionUser(ctx, "t1"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("deleted session: %v", err)
	}
	if v, err := st.Setting(ctx, "k"); err != nil || v != "" {
		t.Fatalf("absent setting: %q %v", v, err)
	}
	must(t, st.SetSetting(ctx, "k", "1"))
	must(t, st.SetSetting(ctx, "k", "2"))
	if v, _ := st.Setting(ctx, "k"); v != "2" {
		t.Fatalf("setting = %q", v)
	}
	if n, _ := st.CountUsers(ctx); n != 1 {
		t.Fatalf("CountUsers = %d", n)
	}
}

func TestBooksListFilterAndCover(t *testing.T) {
	st, ctx := open(t)
	u, lib := seed(t, st, ctx)
	a := book(lib, "a.epub", "Alice 100% Wonderland", "novel", "Lewis Carroll")
	a.Chapters = []store.Chapter{{Title: "One", Href: "c1"}, {Title: "Two", Href: "c2"}}
	must(t, st.UpsertBook(ctx, a))
	c := book(lib, "c.cbz", "狐灯夜行", "comic")
	must(t, st.UpsertBook(ctx, c))
	p := book(lib, "p.pdf", "Deep Learning", "pro", "Goodfellow")
	must(t, st.UpsertBook(ctx, p))

	// Upsert by (library, path) keeps the id and replaces chapters.
	again := book(lib, "a.epub", "Alice 100% Wonderland", "novel", "Lewis Carroll")
	again.Chapters = []store.Chapter{{Title: "Only", Href: "c1"}}
	must(t, st.UpsertBook(ctx, again))
	if again.ID != a.ID {
		t.Fatalf("upsert changed id %s → %s", a.ID, again.ID)
	}
	got, err := st.BookByID(ctx, a.ID)
	must(t, err)
	if len(got.Chapters) != 1 || got.Chapters[0].Title != "Only" || got.LibraryDir != "/books" ||
		len(got.Authors) != 1 || got.Authors[0] != "Lewis Carroll" {
		t.Fatalf("BookByID: %+v", got)
	}

	count := func(f store.BookFilter) int {
		t.Helper()
		f.UserID = u.ID
		bs, err := st.ListBooks(ctx, f)
		must(t, err)
		return len(bs)
	}
	for _, tc := range []struct {
		f    store.BookFilter
		want int
	}{
		{store.BookFilter{}, 3},
		{store.BookFilter{Type: "comic"}, 1},
		{store.BookFilter{Query: "carroll"}, 1}, // authors, case-insensitive
		{store.BookFilter{Query: "100%"}, 1},    // % is literal
		{store.BookFilter{Query: "1_0"}, 0},     // _ is literal
		{store.BookFilter{Query: "狐灯"}, 1},      // CJK substring
		{store.BookFilter{Type: "pro", Query: "alice"}, 0},
	} {
		if n := count(tc.f); n != tc.want {
			t.Errorf("ListBooks(%+v) = %d, want %d", tc.f, n, tc.want)
		}
	}

	// Progress joins and orders the shelf: the book read last comes first.
	_, err = st.SaveProgress(ctx, u.ID, &store.Progress{BookID: p.ID, Locator: "3", Percent: 0.5})
	must(t, err)
	bs, err := st.ListBooks(ctx, store.BookFilter{UserID: u.ID})
	must(t, err)
	if bs[0].ID != p.ID || bs[0].Progress == nil || bs[0].Progress.Percent != 0.5 || bs[1].Progress != nil {
		t.Fatalf("shelf order / progress: %+v", bs[0])
	}

	updated, err := st.SetCoverIfMissing(ctx, a.ID, "cover-1")
	must(t, err)
	if !updated {
		t.Fatal("SetCoverIfMissing did not set an empty cover")
	}
	if updated, _ := st.SetCoverIfMissing(ctx, a.ID, "cover-2"); updated {
		t.Fatal("SetCoverIfMissing replaced an existing cover")
	}
	if b, _ := st.BookByID(ctx, a.ID); b.CoverID != "cover-1" {
		t.Fatalf("cover = %q", b.CoverID)
	}

	must(t, st.SetMissing(ctx, []string{c.ID}))
	if n := count(store.BookFilter{}); n != 2 {
		t.Fatalf("missing book still listed: %d", n)
	}
	if bh, err := st.BookByHash(ctx, c.FileHash); err != nil || !bh.Missing {
		t.Fatalf("BookByHash missing: %+v %v", bh, err)
	}
	files, err := st.LibraryFiles(ctx, lib.ID)
	must(t, err)
	if !files["c.cbz"].Missing || files["a.epub"].ID != a.ID {
		t.Fatalf("LibraryFiles: %+v", files)
	}
	must(t, st.TouchBook(ctx, c.ID, 2, 2))
	must(t, st.MoveBook(ctx, p.ID, lib.ID, "moved/p.pdf", 1, 1))
	counts, err := st.TypeCounts(ctx)
	must(t, err)
	if counts["novel"] != 1 || counts["comic"] != 1 || counts["pro"] != 1 {
		t.Fatalf("TypeCounts: %v", counts)
	}
	must(t, st.SetBookType(ctx, a.ID, "pro"))
	if err := st.SetBookType(ctx, "nope", "pro"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("SetBookType missing: %v", err)
	}
}

func TestProgressBookmarksStats(t *testing.T) {
	st, ctx := open(t)
	u, lib := seed(t, st, ctx)
	b := book(lib, "a.epub", "A", "novel")
	must(t, st.UpsertBook(ctx, b))

	// Last writer wins on updated_at.
	_, err := st.SaveProgress(ctx, u.ID, &store.Progress{BookID: b.ID, Locator: "new", Percent: 0.6, UpdatedAt: 2000})
	must(t, err)
	got, err := st.SaveProgress(ctx, u.ID, &store.Progress{BookID: b.ID, Locator: "old", Percent: 0.1, UpdatedAt: 1000})
	must(t, err)
	if got.Locator != "new" || got.UpdatedAt != 2000 {
		t.Fatalf("older progress overwrote newer: %+v", got)
	}

	bm := &store.Bookmark{BookID: b.ID, Locator: "cfi", Label: "x"}
	must(t, st.SaveBookmark(ctx, u.ID, bm))
	other := &store.User{Name: "other", PasswordHash: "x", Role: "member"}
	must(t, st.CreateUser(ctx, other))
	if err := st.SaveBookmark(ctx, other.ID, &store.Bookmark{ID: bm.ID, BookID: b.ID, Locator: "hijack"}); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("bookmark of another user: %v", err)
	}
	list, err := st.Bookmarks(ctx, u.ID, b.ID)
	must(t, err)
	if len(list) != 1 || list[0].Locator != "cfi" {
		t.Fatalf("Bookmarks: %+v", list)
	}
	must(t, st.DeleteBookmark(ctx, u.ID, bm.ID))
	if err := st.DeleteBookmark(ctx, u.ID, bm.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("second delete: %v", err)
	}
	if list, _ := st.Bookmarks(ctx, u.ID, b.ID); len(list) != 0 {
		t.Fatalf("tombstoned bookmark listed: %+v", list)
	}

	today := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	for day, secs := range map[string]int{"2026-12-09": 60, "2026-12-08": 120, "2026-12-07": 30, "2026-12-01": 600} {
		must(t, st.AddReadingTime(ctx, u.ID, "web", b.ID, day, secs))
	}
	must(t, st.AddReadingTime(ctx, u.ID, "web", b.ID, "2026-12-09", 25))
	// A phone pushes its own total for the day twice (a retry): counted once,
	// added to the browser's time; a smaller total never lowers it.
	for _, n := range []int64{15, 15, 10} {
		if _, err := st.SetReadingTime(ctx, u.ID, "phone", b.ID, "2026-12-09", n); err != nil {
			t.Fatal(err)
		}
	}
	if r, err := st.ReadingForSync(ctx, u.ID, store.ReadingID(b.ID, "2026-12-09", "phone")); err != nil || r.Seconds != 15 {
		t.Fatalf("phone row: %+v %v", r, err)
	}
	stats, err := st.ReadingStats(ctx, u.ID, today)
	must(t, err)
	if stats.TodaySeconds != 100 || stats.WeekSeconds != 250 || stats.StreakDays != 3 {
		t.Fatalf("stats: %+v", stats)
	}
}

func TestLibrariesAndJobs(t *testing.T) {
	st, ctx := open(t)
	_, lib := seed(t, st, ctx)
	if err := st.CreateLibrary(ctx, &store.Library{Name: "dup", Path: "/books"}); !errors.Is(err, store.ErrConflict) {
		t.Fatalf("duplicate path: %v", err)
	}
	must(t, st.UpsertBook(ctx, book(lib, "a.epub", "A", "novel")))
	must(t, st.MarkScanned(ctx, lib.ID, errors.New("boom")))
	l, err := st.LibraryByPath(ctx, "/books")
	must(t, err)
	if l.BookCount != 1 || l.LastScanAt == 0 || l.LastError != "boom" || !l.Shared || l.Kind != "mixed" {
		t.Fatalf("library: %+v", l)
	}
	libs, err := st.Libraries(ctx)
	must(t, err)
	if len(libs) != 1 {
		t.Fatalf("Libraries: %+v", libs)
	}

	j, err := st.CreateJob(ctx, "scan", lib.ID)
	must(t, err)
	must(t, st.UpdateJob(ctx, j.ID, "running", 0.5, "", "{}"))
	must(t, st.UpdateJob(ctx, j.ID, "running", 0.7, "", "{}"))
	got, err := st.LatestJob(ctx, "scan", lib.ID)
	must(t, err)
	if got.Status != "running" || got.Progress != 0.7 {
		t.Fatalf("LatestJob: %+v", got)
	}
	must(t, st.FailStaleJobs(ctx))
	if got, _ := st.LatestJob(ctx, "scan", lib.ID); got.Status != "failed" || got.Error != "interrupted by restart" {
		t.Fatalf("FailStaleJobs: %+v", got)
	}
	if _, err := st.LatestJob(ctx, "scan", "other"); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("LatestJob missing: %v", err)
	}
	must(t, st.DeleteLibrary(ctx, lib.ID))
	if err := st.DeleteLibrary(ctx, lib.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("second delete: %v", err)
	}
}
