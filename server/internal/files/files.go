// Package files serves book content: safe path resolution inside libraries,
// TXT→EPUB conversion, and comic pages scaled by width with an on-disk cache.
package files

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"image"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"

	"github.com/bishuan/Qingjian/server/internal/imaging"
	"github.com/bishuan/Qingjian/server/internal/metadata"
	"github.com/bishuan/Qingjian/server/internal/store"
	"golang.org/x/sync/singleflight"
)

// ErrOutsideLibrary is returned when a stored path escapes its library root.
var ErrOutsideLibrary = errors.New("files: path escapes library")

// ErrPageRange is returned for a page number outside the comic.
var ErrPageRange = errors.New("files: page out of range")

// SafePath joins a library root and a book's relative path, rejecting any
// result (after resolving symlinks) that is not inside the root.
func SafePath(root, rel string) (string, error) {
	if rel == "" || filepath.IsAbs(rel) || strings.Contains(rel, "\x00") {
		return "", ErrOutsideLibrary
	}
	p := filepath.Join(root, filepath.FromSlash(rel))
	if !inside(root, p) {
		return "", ErrOutsideLibrary
	}
	realRoot, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	realP, err := filepath.EvalSymlinks(p)
	if err != nil {
		return "", err
	}
	if !inside(realRoot, realP) {
		return "", ErrOutsideLibrary
	}
	return realP, nil
}

func inside(root, p string) bool {
	rel, err := filepath.Rel(root, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

// Service provides derived content backed by cacheDir.
type Service struct {
	cacheDir string
	group    singleflight.Group

	mu      sync.Mutex
	layouts map[string]*Layout // by file hash
	order   []string
}

// NewService creates a Service.
func NewService(cacheDir string) *Service {
	return &Service{cacheDir: cacheDir, layouts: map[string]*Layout{}}
}

// BookPath resolves the absolute path of a book file.
func BookPath(b *store.Book) (string, error) {
	return SafePath(b.LibraryDir, b.FilePath)
}

// EPUBForTXT returns the path of a cached EPUB converted from a TXT book.
func (s *Service) EPUBForTXT(b *store.Book) (string, error) {
	src, err := BookPath(b)
	if err != nil {
		return "", err
	}
	out := filepath.Join(s.cacheDir, "txt", b.FileHash+".epub")
	if _, err := os.Stat(out); err == nil {
		return out, nil
	}
	_, err, _ = s.group.Do("txt:"+b.FileHash, func() (any, error) {
		if err := os.MkdirAll(filepath.Dir(out), 0o755); err != nil {
			return nil, err
		}
		var buf bytes.Buffer
		if err := metadata.TXTToEPUB(src, &buf); err != nil {
			return nil, err
		}
		tmp := out + ".tmp"
		if err := os.WriteFile(tmp, buf.Bytes(), 0o644); err != nil {
			return nil, err
		}
		return nil, os.Rename(tmp, out)
	})
	return out, err
}

// PageInfo describes one comic page.
type PageInfo struct {
	N       int    `json:"n"`
	Width   int    `json:"width"`
	Height  int    `json:"height"`
	Chapter int    `json:"chapter"`
	Name    string `json:"-"`
}

// Layout is the page list of a comic archive.
type Layout struct {
	Pages    []PageInfo
	Chapters []metadata.Chapter
}

// ComicLayout lists the pages of a CBZ (cached per content hash).
func (s *Service) ComicLayout(b *store.Book) (*Layout, error) {
	s.mu.Lock()
	if l, ok := s.layouts[b.FileHash]; ok {
		s.mu.Unlock()
		return l, nil
	}
	s.mu.Unlock()
	v, err, _ := s.group.Do("layout:"+b.FileHash, func() (any, error) {
		p, err := BookPath(b)
		if err != nil {
			return nil, err
		}
		zr, err := zip.OpenReader(p)
		if err != nil {
			return nil, err
		}
		defer func() { _ = zr.Close() }()
		files := map[string]*zip.File{}
		var names []string
		for _, f := range zr.File {
			files[f.Name] = f
			names = append(names, f.Name)
		}
		cl := metadata.LayoutComic(names)
		l := &Layout{Chapters: cl.Chapters}
		for i, pg := range cl.Pages {
			info := PageInfo{N: i, Chapter: pg.Chapter, Name: pg.Name}
			if rc, err := files[pg.Name].Open(); err == nil {
				if cfg, _, err := image.DecodeConfig(rc); err == nil {
					info.Width, info.Height = cfg.Width, cfg.Height
				}
				_ = rc.Close()
			}
			l.Pages = append(l.Pages, info)
		}
		s.mu.Lock()
		s.layouts[b.FileHash] = l
		s.order = append(s.order, b.FileHash)
		if len(s.order) > 64 { // small LRU-ish bound
			delete(s.layouts, s.order[0])
			s.order = s.order[1:]
		}
		s.mu.Unlock()
		return l, nil
	})
	if err != nil {
		return nil, err
	}
	return v.(*Layout), nil
}

// widthBuckets bound the number of cached variants per page.
var widthBuckets = []int{360, 540, 720, 1080, 1440, 2160}

// SnapWidth rounds a requested width up to the nearest bucket.
func SnapWidth(w int) int {
	if w <= 0 {
		return 0
	}
	for _, b := range widthBuckets {
		if w <= b {
			return b
		}
	}
	return widthBuckets[len(widthBuckets)-1]
}

// Page is image bytes ready to send.
type Page struct {
	Data []byte
	Mime string
	Path string // cached file, if any
}

// ComicPage returns page n, scaled to (bucketed) width w when narrower than
// the original. Scaled pages are cached as JPEG under cache/pages/<hash>/.
func (s *Service) ComicPage(b *store.Book, n, w int) (*Page, error) {
	l, err := s.ComicLayout(b)
	if err != nil {
		return nil, err
	}
	if n < 0 || n >= len(l.Pages) {
		return nil, ErrPageRange
	}
	info := l.Pages[n]
	w = SnapWidth(w)
	scale := w > 0 && info.Width > w
	cached := filepath.Join(s.cacheDir, "pages", b.FileHash, fmt.Sprintf("%d-%d.jpg", n, w))
	if scale {
		if data, err := os.ReadFile(cached); err == nil {
			return &Page{Data: data, Mime: "image/jpeg", Path: cached}, nil
		}
	}
	key := fmt.Sprintf("page:%s:%d:%d", b.FileHash, n, w)
	v, err, _ := s.group.Do(key, func() (any, error) {
		raw, err := readEntry(b, info.Name)
		if err != nil {
			return nil, err
		}
		if !scale {
			return &Page{Data: raw, Mime: mimeOf(info.Name)}, nil
		}
		img, _, err := imaging.Decode(raw)
		if err != nil {
			return nil, err
		}
		var out bytes.Buffer
		if err := imaging.EncodeJPEG(&out, imaging.FitWidth(img, w), 85); err != nil {
			return nil, err
		}
		if err := os.MkdirAll(filepath.Dir(cached), 0o755); err == nil {
			tmp := cached + ".tmp"
			if os.WriteFile(tmp, out.Bytes(), 0o644) == nil {
				_ = os.Rename(tmp, cached)
			}
		}
		return &Page{Data: out.Bytes(), Mime: "image/jpeg", Path: cached}, nil
	})
	if err != nil {
		return nil, err
	}
	return v.(*Page), nil
}

func readEntry(b *store.Book, name string) ([]byte, error) {
	p, err := BookPath(b)
	if err != nil {
		return nil, err
	}
	zr, err := zip.OpenReader(p)
	if err != nil {
		return nil, err
	}
	defer func() { _ = zr.Close() }()
	for _, f := range zr.File {
		if f.Name == name {
			if f.UncompressedSize64 > 100<<20 {
				return nil, imaging.ErrTooLarge
			}
			rc, err := f.Open()
			if err != nil {
				return nil, err
			}
			defer func() { _ = rc.Close() }()
			return io.ReadAll(io.LimitReader(rc, 100<<20))
		}
	}
	return nil, ErrPageRange
}

func mimeOf(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".png":
		return "image/png"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	case ".avif":
		return "image/avif"
	case ".bmp":
		return "image/bmp"
	default:
		return "image/jpeg"
	}
}
