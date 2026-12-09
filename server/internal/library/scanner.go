// Package library manages book directories: scanning, change detection,
// content-hash de-duplication, fsnotify watching and periodic verification.
package library

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/imaging"
	"github.com/bishuan/Qingjian/server/internal/metadata"
	"github.com/bishuan/Qingjian/server/internal/store"
)

// Result counts what a scan did.
type Result struct {
	Added      int      `json:"added"`
	Updated    int      `json:"updated"`
	Unchanged  int      `json:"unchanged"`
	Moved      int      `json:"moved"`
	Duplicates int      `json:"duplicates"`
	Missing    int      `json:"missing"`
	Failed     int      `json:"failed"`
	Errors     []string `json:"errors,omitempty"`

	relinked map[string]bool // book IDs re-pointed to a new path in this scan
}

func (r *Result) fail(rel string, err error) {
	r.Failed++
	if len(r.Errors) < 20 {
		r.Errors = append(r.Errors, rel+": "+err.Error())
	}
}

// Scanner indexes the files of one library at a time.
type Scanner struct {
	st        *store.Store
	coversDir string
	log       *slog.Logger
}

// NewScanner creates a Scanner writing cover thumbnails under coversDir.
func NewScanner(st *store.Store, coversDir string, log *slog.Logger) *Scanner {
	if log == nil {
		log = slog.Default()
	}
	return &Scanner{st: st, coversDir: coversDir, log: log}
}

// CoverPath returns where the cover of a file hash is stored.
func CoverPath(coversDir, id string) string {
	if len(id) < 2 {
		return filepath.Join(coversDir, id+".jpg")
	}
	return filepath.Join(coversDir, id[:2], id+".jpg")
}

// Progress receives the fraction of files processed.
type Progress func(done, total int)

// Scan walks the library, indexes new/changed files, re-links moved files
// (same content hash), skips duplicate content and flags vanished files.
func (s *Scanner) Scan(ctx context.Context, lib *store.Library, progress Progress) (*Result, error) {
	root := lib.Path
	if st, err := os.Stat(root); err != nil || !st.IsDir() {
		if err == nil {
			err = errors.New("not a directory")
		}
		return nil, fmt.Errorf("library %s: %w", root, err)
	}
	known, err := s.st.LibraryFiles(ctx, lib.ID)
	if err != nil {
		return nil, err
	}
	removed, err := s.st.RemovedPaths(ctx, lib.ID)
	if err != nil {
		return nil, err
	}

	var paths []string
	err = filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			s.log.Warn("scan: walk", "path", p, "err", err)
			if d != nil && d.IsDir() && p != root {
				return fs.SkipDir
			}
			return nil
		}
		name := d.Name()
		if p != root && (strings.HasPrefix(name, ".") || name == "@eaDir" || name == "#recycle") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.Type().IsRegular() && metadata.FormatOf(name) != "" {
			paths = append(paths, p)
		}
		return ctx.Err()
	})
	if err != nil {
		return nil, err
	}

	res := &Result{relinked: map[string]bool{}}
	seen := map[string]bool{}
	for i, p := range paths {
		if err := ctx.Err(); err != nil {
			return res, err
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			res.fail(p, err)
			continue
		}
		rel = filepath.ToSlash(rel)
		if removed[rel] {
			continue // removed from the shelf by the user; the file stays
		}
		seen[rel] = true
		if err := s.scanFile(ctx, lib, p, rel, "", known, res); err != nil {
			res.fail(rel, err)
			s.log.Warn("scan: file", "path", rel, "err", err)
		}
		if progress != nil {
			progress(i+1, len(paths))
		}
	}

	var gone []string
	for rel, st := range known {
		if !seen[rel] && !st.Missing && !res.relinked[st.ID] {
			gone = append(gone, st.ID)
		}
	}
	res.Missing = len(gone)
	if err := s.st.SetMissing(ctx, gone); err != nil {
		return res, err
	}
	return res, nil
}

// FileOutcome says what ScanFile did with one file.
type FileOutcome string

// Outcomes of ScanFile.
const (
	OutcomeAdded     FileOutcome = "added"     // new book indexed
	OutcomeUpdated   FileOutcome = "updated"   // known path, new content
	OutcomeUnchanged FileOutcome = "unchanged" // already indexed as-is
	OutcomeMoved     FileOutcome = "moved"     // re-linked a missing book with the same content
	OutcomeDuplicate FileOutcome = "duplicate" // same content already indexed elsewhere; not indexed
)

// ScanFile indexes one file of a library (used right after an upload) and
// returns the book that now holds its content. hash may be the precomputed
// SHA-256 of the file, which saves reading it a second time.
func (s *Scanner) ScanFile(ctx context.Context, lib *store.Library, abs, hash string) (*store.Book, FileOutcome, error) {
	rel, err := filepath.Rel(lib.Path, abs)
	if err != nil || rel == "." || strings.HasPrefix(rel, "..") {
		return nil, "", fmt.Errorf("library: %s is outside %s", abs, lib.Path)
	}
	rel = filepath.ToSlash(rel)
	// An explicit import of a file the user once removed brings it back.
	if err := s.st.ClearRemoved(ctx, lib.ID, rel); err != nil {
		return nil, "", err
	}
	known, err := s.st.LibraryFiles(ctx, lib.ID)
	if err != nil {
		return nil, "", err
	}
	res := &Result{relinked: map[string]bool{}}
	if err := s.scanFile(ctx, lib, abs, rel, hash, known, res); err != nil {
		return nil, "", err
	}
	var outcome FileOutcome
	switch {
	case res.Added > 0:
		outcome = OutcomeAdded
	case res.Updated > 0:
		outcome = OutcomeUpdated
	case res.Moved > 0:
		outcome = OutcomeMoved
	case res.Duplicates > 0:
		outcome = OutcomeDuplicate
	default:
		outcome = OutcomeUnchanged
	}
	if hash == "" {
		if hash, err = HashFile(abs); err != nil {
			return nil, "", err
		}
	}
	b, err := s.st.BookByHash(ctx, hash)
	if err != nil {
		return nil, "", err
	}
	return b, outcome, nil
}

func (s *Scanner) scanFile(ctx context.Context, lib *store.Library, abs, rel, hash string, known map[string]store.FileState, res *Result) error {
	info, err := os.Stat(abs)
	if err != nil {
		return err
	}
	size, mtime := info.Size(), info.ModTime().UnixMilli()
	prev, isKnown := known[rel]
	if isKnown && prev.Size == size && prev.ModTime == mtime {
		if prev.Missing {
			if err := s.st.TouchBook(ctx, prev.ID, size, mtime); err != nil {
				return err
			}
		}
		res.Unchanged++
		return nil
	}
	if hash == "" {
		if hash, err = HashFile(abs); err != nil {
			return err
		}
	}
	if isKnown && prev.Hash == hash {
		res.Unchanged++
		return s.st.TouchBook(ctx, prev.ID, size, mtime)
	}

	// Same content elsewhere: a move/rename if the old file is gone,
	// otherwise a duplicate that is not indexed twice.
	if other, err := s.st.BookByHash(ctx, hash); err == nil && (!isKnown || other.ID != prev.ID) {
		otherAbs := filepath.Join(other.LibraryDir, filepath.FromSlash(other.FilePath))
		if _, statErr := os.Stat(otherAbs); other.Missing || errors.Is(statErr, os.ErrNotExist) {
			if isKnown {
				if err := s.st.SetMissing(ctx, []string{prev.ID}); err != nil {
					return err
				}
			}
			res.Moved++
			res.relinked[other.ID] = true
			return s.st.MoveBook(ctx, other.ID, lib.ID, rel, size, mtime)
		}
		res.Duplicates++
		s.log.Info("scan: duplicate content skipped", "path", rel, "same_as", other.FilePath)
		return nil
	} else if err != nil && !errors.Is(err, store.ErrNotFound) {
		return err
	}

	b := &store.Book{LibraryID: lib.ID, FilePath: rel, FileHash: hash, Size: size, ModTime: mtime}
	if isKnown {
		b.ID = prev.ID
	}
	md, perr := metadata.Parse(abs)
	if perr != nil {
		// Index unreadable files anyway so the shelf can show them greyed out
		// with "无法打开" instead of silently hiding them.
		format := metadata.FormatOf(abs)
		md = &metadata.Metadata{Format: format, Title: metadata.TitleFromFilename(abs), Authors: []string{}, Direction: metadata.DirLTR, Type: metadata.TypeNovel}
		if metadata.IsComicFormat(format) {
			md.Type = metadata.TypeComic
		}
		res.fail(rel, perr)
	}
	b.Format, b.Type, b.Title, b.Authors = md.Format, md.Type, md.Title, md.Authors
	b.Series, b.Lang, b.Direction, b.PageCount = md.Series, md.Lang, md.Direction, md.PageCount
	for _, c := range md.Chapters {
		href := c.Href
		if metadata.IsComicFormat(md.Format) {
			href = fmt.Sprint(c.Start)
		}
		b.Chapters = append(b.Chapters, store.Chapter{Title: c.Title, Href: href, PageCount: c.PageCount})
	}
	meta := map[string]any{
		"description": md.Description, "publisher": md.Publisher, "subjects": md.Subjects,
		"seriesIndex": md.SeriesIndex, "identifier": md.Identifier, "encoding": md.Encoding,
		"fixedLayout": md.FixedLayout,
	}
	if perr != nil {
		meta["error"] = perr.Error()
	}
	mj, _ := json.Marshal(meta)
	b.MetaJSON = string(mj)
	if len(md.Cover) > 0 {
		if err := SaveCover(s.coversDir, hash, md.Cover); err != nil {
			s.log.Warn("scan: cover", "path", rel, "err", err)
		} else {
			b.CoverID = hash
		}
	} else if _, err := os.Stat(CoverPath(s.coversDir, hash)); err == nil {
		// A cover rendered client-side earlier (PDF) for the same content.
		b.CoverID = hash
	}
	if err := s.st.UpsertBook(ctx, b); err != nil {
		return err
	}
	if isKnown {
		res.Updated++
	} else {
		res.Added++
	}
	return nil
}

// SaveCover stores a 600px-wide JPEG thumbnail of img as the cover of the
// content hash.
func SaveCover(coversDir, hash string, img []byte) error {
	thumb, err := imaging.Thumbnail(img, 600, 85)
	if err != nil {
		return err
	}
	p := CoverPath(coversDir, hash)
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return err
	}
	tmp := p + ".tmp"
	if err := os.WriteFile(tmp, thumb, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, p)
}

// HashFile returns the hex SHA-256 of a file's content.
func HashFile(p string) (string, error) {
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
