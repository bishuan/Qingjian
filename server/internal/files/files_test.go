package files

import (
	"archive/zip"
	"bytes"
	"errors"
	"image"
	"image/jpeg"
	"os"
	"path/filepath"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/store"
)

func TestSafePath(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "ok.epub"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "secret"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "secret"), filepath.Join(root, "link.epub")); err != nil {
		t.Fatal(err)
	}
	if _, err := SafePath(root, "ok.epub"); err != nil {
		t.Errorf("valid path rejected: %v", err)
	}
	for _, rel := range []string{"../x", "/etc/passwd", "a/../../x", "link.epub", ""} {
		if _, err := SafePath(root, rel); err == nil {
			t.Errorf("%q must be rejected", rel)
		}
	}
}

func makeCBZ(t *testing.T, dir string) *store.Book {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, name := range []string{"p2.jpg", "p10.jpg", "p1.jpg"} {
		w, _ := zw.Create(name)
		img := image.NewRGBA(image.Rect(0, 0, 1600, 2400))
		if err := jpeg.Encode(w, img, nil); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "c.cbz"), buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	return &store.Book{LibraryDir: dir, FilePath: "c.cbz", FileHash: "abc123"}
}

func TestComicPagesScaledAndCached(t *testing.T) {
	lib := t.TempDir()
	cache := t.TempDir()
	b := makeCBZ(t, lib)
	s := NewService(cache)
	l, err := s.ComicLayout(b)
	if err != nil {
		t.Fatal(err)
	}
	if len(l.Pages) != 3 || l.Pages[0].Name != "p1.jpg" || l.Pages[2].Name != "p10.jpg" || l.Pages[0].Width != 1600 {
		t.Fatalf("layout %+v", l.Pages)
	}
	pg, err := s.ComicPage(b, 1, 1000) // snaps to 1080
	if err != nil {
		t.Fatal(err)
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(pg.Data))
	if err != nil || cfg.Width != 1080 || cfg.Height != 1620 {
		t.Fatalf("scaled page %+v %v", cfg, err)
	}
	if _, err := os.Stat(filepath.Join(cache, "pages", "abc123", "1-1080.jpg")); err != nil {
		t.Fatal("scaled page not cached")
	}
	orig, err := s.ComicPage(b, 0, 0)
	if err != nil || orig.Mime != "image/jpeg" {
		t.Fatal(err)
	}
	if c, _, _ := image.DecodeConfig(bytes.NewReader(orig.Data)); c.Width != 1600 {
		t.Fatal("w=0 must return the original")
	}
	if _, err := s.ComicPage(b, 3, 0); !errors.Is(err, ErrPageRange) {
		t.Fatalf("want ErrPageRange, got %v", err)
	}
}

func TestSnapWidth(t *testing.T) {
	for in, want := range map[int]int{0: 0, 100: 360, 360: 360, 361: 540, 1080: 1080, 5000: 2160} {
		if got := SnapWidth(in); got != want {
			t.Errorf("SnapWidth(%d) = %d, want %d", in, got, want)
		}
	}
}

func TestEPUBForTXT(t *testing.T) {
	lib := t.TempDir()
	if err := os.WriteFile(filepath.Join(lib, "a.txt"), []byte("第一章 起\n内容"), 0o644); err != nil {
		t.Fatal(err)
	}
	s := NewService(t.TempDir())
	p, err := s.EPUBForTXT(&store.Book{LibraryDir: lib, FilePath: "a.txt", FileHash: "h1"})
	if err != nil {
		t.Fatal(err)
	}
	zr, err := zip.OpenReader(p)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = zr.Close() }()
	if zr.File[0].Name != "mimetype" {
		t.Fatal("not an EPUB")
	}
}
