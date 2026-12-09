package files

import (
	"bytes"
	"errors"
	"image/png"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/store"
)

func fixtureBook(t *testing.T, name, hash string) *store.Book {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "archive", "testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	lib := t.TempDir()
	if err := os.WriteFile(filepath.Join(lib, name), b, 0o600); err != nil {
		t.Fatal(err)
	}
	return &store.Book{LibraryDir: lib, FilePath: name, FileHash: hash}
}

func TestCBRAndCB7Pages(t *testing.T) {
	cases := []struct {
		file   string
		pages  []string
		solid  bool
		height int // of the last page
	}{
		{"store-rar4.cbr", []string{"pages/p1.png", "pages/p2.png", "pages/p3.png", "pages/p9.png", "pages/p10.png"}, false, 180},
		{"store-rar5.cbr", []string{"第1话/001.png", "第1话/002.png", "第2话/001.png", "第2话/002.png"}, false, 400},
		{"solid.cb7", []string{"Ch.1/img1.png", "Ch.1/img2.png", "Ch.2/img11.png", "Ch.2/img12.png"}, true, 180},
	}
	for _, c := range cases {
		t.Run(c.file, func(t *testing.T) {
			cache := t.TempDir()
			s := NewService(cache)
			b := fixtureBook(t, c.file, "h-"+c.file)
			l, err := s.ComicLayout(b)
			if err != nil {
				t.Fatal(err)
			}
			var names []string
			for _, p := range l.Pages {
				names = append(names, p.Name)
			}
			if !reflect.DeepEqual(names, c.pages) || l.solid != c.solid {
				t.Fatalf("pages %q solid %v", names, l.solid)
			}
			last := l.Pages[len(l.Pages)-1]
			if last.Width != 120 || last.Height != c.height {
				t.Errorf("last page %dx%d", last.Width, last.Height)
			}
			// Original bytes, then a scaled JPEG.
			pg, err := s.ComicPage(b, 0, 0)
			if err != nil {
				t.Fatal(err)
			}
			if pg.Mime != "image/png" {
				t.Errorf("mime %s", pg.Mime)
			}
			if _, err := png.Decode(bytes.NewReader(pg.Data)); err != nil {
				t.Errorf("page 0 is not a PNG: %v", err)
			}
			if _, err := s.ComicPage(b, len(c.pages), 0); !errors.Is(err, ErrPageRange) {
				t.Errorf("out of range: %v", err)
			}
			// Solid archives are served from the extraction cache, which is
			// rebuilt if it disappears.
			if c.solid {
				if err := os.RemoveAll(filepath.Join(cache, "pages")); err != nil {
					t.Fatal(err)
				}
				if pg, err := s.ComicPage(b, 3, 0); err != nil || len(pg.Data) == 0 {
					t.Fatalf("after cache loss: %v", err)
				}
			}
		})
	}
}
