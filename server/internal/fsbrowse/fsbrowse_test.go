package fsbrowse

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func names(l *Listing) []string {
	out := []string{}
	for _, e := range l.Entries {
		out = append(out, e.Name)
	}
	return out
}

func TestList(t *testing.T) {
	root, _ := filepath.EvalSymlinks(t.TempDir())
	outside, _ := filepath.EvalSymlinks(t.TempDir())
	for _, d := range []string{"books/第10卷", "books/第2卷", "comics", ".hidden", "books/z"} {
		if err := os.MkdirAll(filepath.Join(root, d), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	_ = os.WriteFile(filepath.Join(root, "file.epub"), []byte("x"), 0o644)
	_ = os.Symlink(filepath.Join(root, "comics"), filepath.Join(root, "link-in"))
	_ = os.Symlink(outside, filepath.Join(root, "link-out"))

	l, err := List(root, "", false, 100)
	if err != nil {
		t.Fatal(err)
	}
	if got := names(l); len(got) != 3 || got[0] != "books" || got[1] != "comics" || got[2] != "link-in" {
		t.Fatalf("root entries %v", got)
	}
	if l.Parent != "" || l.Path != root || l.Root != root {
		t.Fatalf("root listing %+v", l)
	}
	if l, _ := List(root, "", true, 100); len(l.Entries) != 4 {
		t.Fatalf("hidden: %v", names(l))
	}

	l, err = List(root, filepath.Join(root, "books"), false, 100)
	if err != nil {
		t.Fatal(err)
	}
	if got := names(l); got[0] != "z" || got[1] != "第2卷" || got[2] != "第10卷" || l.Parent != root {
		t.Fatalf("natural order / parent: %v %s", got, l.Parent)
	}
	if l, _ := List(root, filepath.Join(root, "books"), false, 2); !l.Truncated || len(l.Entries) != 2 {
		t.Fatalf("limit: %+v", l)
	}

	for p, want := range map[string]error{
		"relative":                ErrNotAbsolute,
		filepath.Join(root, ".."): ErrOutsideRoot,
		filepath.Join(root, "books", "..", "..", "etc"): ErrOutsideRoot,
		outside:                          ErrOutsideRoot,
		filepath.Join(root, "link-out"):  ErrOutsideRoot,
		filepath.Join(root, "missing"):   ErrNotFound,
		filepath.Join(root, "file.epub"): ErrNotDir,
	} {
		if _, err := List(root, p, false, 100); !errors.Is(err, want) {
			t.Errorf("%s: got %v want %v", p, err, want)
		}
	}
	// A symlink inside the root that points inside the root resolves to its target.
	if l, err := List(root, filepath.Join(root, "link-in"), false, 100); err != nil || l.Path != filepath.Join(root, "comics") {
		t.Fatalf("link-in: %v %+v", err, l)
	}
}
