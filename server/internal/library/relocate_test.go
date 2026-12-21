package library

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/store"
)

func TestRelocateMovesBooksAndKeepsProgress(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	writeEPUB(t, filepath.Join(f.root, "a.epub"), "甲", false)
	writeEPUB(t, filepath.Join(f.root, "sub", "b.epub"), "乙", false)
	f.scan(t)
	bs := f.books(t)
	if len(bs) != 2 {
		t.Fatalf("books %d", len(bs))
	}
	u := &store.User{Name: "u", PasswordHash: "x"}
	if err := f.st.CreateFirstAdmin(ctx, u); err != nil {
		t.Fatal(err)
	}
	if _, err := f.st.SaveProgress(ctx, u.ID, &store.Progress{BookID: bs[0].ID, Locator: "epubcfi(/6/2)", Percent: 0.3}); err != nil {
		t.Fatal(err)
	}

	dst := t.TempDir()
	// A file of the same name is already there: it is kept, the book gets "a (2).epub".
	if err := os.WriteFile(filepath.Join(dst, "a.epub"), []byte("theirs"), 0o644); err != nil {
		t.Fatal(err)
	}
	to := &store.Library{Name: "new", Path: dst, Kind: "mixed"}
	if err := f.st.CreateLibrary(ctx, to); err != nil {
		t.Fatal(err)
	}
	m := NewManager(f.st, f.scanner, nil, Options{})
	res, err := m.Relocate(ctx, f.lib, to)
	if err != nil || res.Moved != 2 || res.Failed != 0 {
		t.Fatalf("relocate %+v %v", res, err)
	}
	if got, _ := os.ReadFile(filepath.Join(dst, "a.epub")); string(got) != "theirs" {
		t.Fatal("an existing file was overwritten")
	}
	paths := map[string]bool{}
	for _, b := range f.books(t) {
		if b.LibraryID != to.ID || b.Missing {
			t.Fatalf("book not re-pointed: %+v", b)
		}
		if _, err := os.Stat(filepath.Join(dst, filepath.FromSlash(b.FilePath))); err != nil {
			t.Fatalf("file of %s: %v", b.Title, err)
		}
		paths[b.FilePath] = true
	}
	if !paths["a (2).epub"] || !paths["sub/b.epub"] {
		t.Fatalf("paths %v", paths)
	}
	if _, err := os.Stat(filepath.Join(f.root, "a.epub")); !os.IsNotExist(err) {
		t.Fatal("source file left behind")
	}
	p, err := f.st.GetProgress(ctx, u.ID, bs[0].ID)
	if err != nil || p.Percent != 0.3 {
		t.Fatalf("progress lost: %+v %v", p, err)
	}
	// The emptied folder goes, a folder with something else in it stays.
	if !RemoveEmptyDirs(f.root, func(n string) bool { return n == ".qj-upload-1.part" }) {
		t.Fatal("empty library folder not removed")
	}
	if RemoveEmptyDirs(dst, nil) {
		t.Fatal("a folder with files was removed")
	}
}

func TestCopyIntoKeepsContentAndTime(t *testing.T) {
	dir := t.TempDir()
	src, dst := filepath.Join(dir, "s"), filepath.Join(dir, "d")
	if err := os.WriteFile(src, []byte("书"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(dst, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := copyInto(src, dst); err != nil {
		t.Fatal(err)
	}
	a, _ := os.Stat(src)
	b, _ := os.Stat(dst)
	got, _ := os.ReadFile(dst)
	if string(got) != "书" || !a.ModTime().Equal(b.ModTime()) {
		t.Fatalf("copy %q %v %v", got, a.ModTime(), b.ModTime())
	}
}
