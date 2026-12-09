package library

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/db"
	"github.com/bishuan/Qingjian/server/internal/metadata"
	"github.com/bishuan/Qingjian/server/internal/store"
)

type fixture struct {
	st      *store.Store
	scanner *Scanner
	root    string
	covers  string
	lib     *store.Library
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	d, err := db.Open(context.Background(), filepath.Join(t.TempDir(), "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	st := store.New(d)
	f := &fixture{st: st, root: t.TempDir(), covers: t.TempDir()}
	f.scanner = NewScanner(st, f.covers, nil)
	f.lib = &store.Library{Name: "test", Path: f.root, Kind: "mixed"}
	if err := st.CreateLibrary(context.Background(), f.lib); err != nil {
		t.Fatal(err)
	}
	return f
}

func (f *fixture) scan(t *testing.T) *Result {
	t.Helper()
	res, err := f.scanner.Scan(context.Background(), f.lib, nil)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func (f *fixture) books(t *testing.T) []store.Book {
	t.Helper()
	bs, err := f.st.ListBooks(context.Background(), store.BookFilter{})
	if err != nil {
		t.Fatal(err)
	}
	return bs
}

func writeEPUB(t *testing.T, path, title string, withCover bool) {
	t.Helper()
	var cover []byte
	if withCover {
		var b bytes.Buffer
		if err := jpeg.Encode(&b, image.NewRGBA(image.Rect(0, 0, 40, 60)), nil); err != nil {
			t.Fatal(err)
		}
		cover = b.Bytes()
	}
	var buf bytes.Buffer
	if err := metadata.BuildEPUB(&buf, metadata.EPUBSpec{Title: title, Authors: []string{"作者"}, Lang: "zh", Cover: cover,
		Sections: []metadata.TextSection{{Title: "第一章", Paras: []string{title}}}}); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestScanAddsBooksAndCovers(t *testing.T) {
	f := newFixture(t)
	writeEPUB(t, filepath.Join(f.root, "小说", "a.epub"), "甲", true)
	if err := os.WriteFile(filepath.Join(f.root, "b.txt"), []byte("第一章 开始\n正文"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.root, "ignored.docx"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	writeEPUB(t, filepath.Join(f.root, ".hidden", "c.epub"), "隐藏", false)

	res := f.scan(t)
	if res.Added != 2 || res.Failed != 0 {
		t.Fatalf("result %+v", res)
	}
	bs := f.books(t)
	if len(bs) != 2 {
		t.Fatalf("books %d", len(bs))
	}
	var epub store.Book
	for _, b := range bs {
		if b.Format == "epub" {
			epub = b
		}
	}
	if epub.Title != "甲" || epub.CoverID == "" || epub.FilePath != "小说/a.epub" {
		t.Fatalf("epub book %+v", epub)
	}
	if _, err := os.Stat(CoverPath(f.covers, epub.CoverID)); err != nil {
		t.Fatalf("cover thumbnail missing: %v", err)
	}
	full, err := f.st.BookByID(context.Background(), epub.ID)
	if err != nil || len(full.Chapters) != 1 {
		t.Fatalf("chapters: %v %+v", err, full)
	}

	// Second scan: nothing changed, nothing re-hashed.
	res = f.scan(t)
	if res.Unchanged != 2 || res.Added != 0 {
		t.Fatalf("rescan %+v", res)
	}
}

func TestScanDeduplicatesByContentHash(t *testing.T) {
	f := newFixture(t)
	writeEPUB(t, filepath.Join(f.root, "a.epub"), "同一本", false)
	b, _ := os.ReadFile(filepath.Join(f.root, "a.epub"))
	if err := os.WriteFile(filepath.Join(f.root, "copy", "a (1).epub"), b, 0o644); err != nil {
		if err := os.MkdirAll(filepath.Join(f.root, "copy"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(f.root, "copy", "a (1).epub"), b, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	res := f.scan(t)
	if res.Added != 1 || res.Duplicates != 1 {
		t.Fatalf("result %+v", res)
	}
	if n := len(f.books(t)); n != 1 {
		t.Fatalf("want 1 book, got %d", n)
	}
}

func TestScanDetectsMoveAndKeepsProgress(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	old := filepath.Join(f.root, "a.epub")
	writeEPUB(t, old, "会移动", false)
	f.scan(t)
	bs := f.books(t)
	id := bs[0].ID

	u := &store.User{Name: "u", PasswordHash: "x"}
	if err := f.st.CreateFirstAdmin(ctx, u); err != nil {
		t.Fatal(err)
	}
	if _, err := f.st.SaveProgress(ctx, u.ID, &store.Progress{BookID: id, Locator: "epubcfi(/6/2)", Percent: 0.4}); err != nil {
		t.Fatal(err)
	}

	if err := os.MkdirAll(filepath.Join(f.root, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(old, filepath.Join(f.root, "sub", "renamed.epub")); err != nil {
		t.Fatal(err)
	}
	res := f.scan(t)
	if res.Moved != 1 || res.Added != 0 {
		t.Fatalf("result %+v", res)
	}
	b, err := f.st.BookByID(ctx, id)
	if err != nil || b.FilePath != "sub/renamed.epub" || b.Missing {
		t.Fatalf("moved book %+v %v", b, err)
	}
	p, err := f.st.GetProgress(ctx, u.ID, id)
	if err != nil || p.Percent != 0.4 {
		t.Fatalf("progress lost: %+v %v", p, err)
	}
}

func TestScanFlagsMissingAndRestores(t *testing.T) {
	f := newFixture(t)
	p := filepath.Join(f.root, "a.epub")
	writeEPUB(t, p, "会消失", false)
	f.scan(t)
	data, _ := os.ReadFile(p)
	if err := os.Remove(p); err != nil {
		t.Fatal(err)
	}
	res := f.scan(t)
	if res.Missing != 1 || len(f.books(t)) != 0 {
		t.Fatalf("missing not flagged: %+v", res)
	}
	if err := os.WriteFile(p, data, 0o644); err != nil {
		t.Fatal(err)
	}
	f.scan(t)
	if len(f.books(t)) != 1 {
		t.Fatal("restored file should reappear")
	}
}

func TestScanContentChangeUpdates(t *testing.T) {
	f := newFixture(t)
	p := filepath.Join(f.root, "a.epub")
	writeEPUB(t, p, "第一版", false)
	f.scan(t)
	writeEPUB(t, p, "第二版", false)
	future := time.Now().Add(time.Hour)
	if err := os.Chtimes(p, future, future); err != nil {
		t.Fatal(err)
	}
	res := f.scan(t)
	if res.Updated != 1 {
		t.Fatalf("result %+v", res)
	}
	if bs := f.books(t); len(bs) != 1 || bs[0].Title != "第二版" {
		t.Fatalf("books %+v", bs)
	}
}

func TestScanBrokenFileIsIndexedWithError(t *testing.T) {
	f := newFixture(t)
	if err := os.WriteFile(filepath.Join(f.root, "broken.epub"), []byte("garbage"), 0o644); err != nil {
		t.Fatal(err)
	}
	res := f.scan(t)
	if res.Failed != 1 {
		t.Fatalf("result %+v", res)
	}
	bs := f.books(t)
	if len(bs) != 1 || bs[0].Title != "broken" || !bytes.Contains([]byte(bs[0].MetaJSON), []byte(`"error"`)) {
		t.Fatalf("broken book %+v", bs)
	}
}

func TestManagerAddValidatesAndWatches(t *testing.T) {
	f := newFixture(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	m := NewManager(f.st, f.scanner, nil, Options{Watch: true, Debounce: 50 * time.Millisecond})
	m.scanDone = make(chan string, 16)
	if err := m.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer m.Close()
	<-m.scanDone // initial scan of the fixture library

	if _, err := m.Add(ctx, "", "relative/path", "", true); !errors.Is(err, ErrNotAbsolute) {
		t.Fatalf("want ErrNotAbsolute, got %v", err)
	}
	if _, err := m.Add(ctx, "", filepath.Join(f.root, "nope"), "", true); !errors.Is(err, ErrNotDir) {
		t.Fatalf("want ErrNotDir, got %v", err)
	}
	if err := os.MkdirAll(filepath.Join(f.root, "inner"), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := m.Add(ctx, "", filepath.Join(f.root, "inner"), "", true); err == nil {
		t.Fatal("nested library must be rejected")
	}

	// A file dropped into the watched folder triggers a scan via fsnotify.
	writeEPUB(t, filepath.Join(f.root, "new.epub"), "新书", false)
	select {
	case <-m.scanDone:
	case <-time.After(5 * time.Second):
		t.Fatal("fsnotify did not trigger a scan")
	}
	if len(f.books(t)) != 1 {
		t.Fatal("new book not indexed after watch event")
	}
	job, err := f.st.LatestJob(ctx, "scan", f.lib.ID)
	if err != nil || job.Status != "done" {
		t.Fatalf("job %+v %v", job, err)
	}
}
