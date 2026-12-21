package library

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/store"
)

// RelocateResult counts what Relocate did.
type RelocateResult struct {
	Moved  int      `json:"moved"`
	Failed int      `json:"failed"`
	Errors []string `json:"errors,omitempty"`
}

// Relocate moves the file of every book in library from into library to
// (keeping its path inside the library, with " (2)" and so on added when
// the name is taken there) and re-points the book, so its progress, notes
// and cover stay. A rename is tried first; across disks (C: to D:) the file
// is copied, synced and only then removed from from. Books whose file is
// already gone are left where they are. Both libraries are locked, so no
// scan sees a file half-way.
func (m *Manager) Relocate(ctx context.Context, from, to *store.Library) (*RelocateResult, error) {
	if from.ID == to.ID {
		return &RelocateResult{}, nil
	}
	// Always lock in the same order, so two relocations cannot deadlock.
	first, second := from.ID, to.ID
	if second < first {
		first, second = second, first
	}
	defer m.lockLibrary(first)()
	defer m.lockLibrary(second)()

	known, err := m.st.LibraryFiles(ctx, from.ID)
	if err != nil {
		return nil, err
	}
	res := &RelocateResult{}
	fail := func(rel string, err error) {
		res.Failed++
		if len(res.Errors) < 20 {
			res.Errors = append(res.Errors, rel+": "+err.Error())
		}
		m.log.Warn("library: relocate", "path", rel, "err", err)
	}
	for rel, st := range known {
		if err := ctx.Err(); err != nil {
			return res, err
		}
		if st.Missing {
			continue
		}
		src := filepath.Join(from.Path, filepath.FromSlash(rel))
		if _, err := os.Stat(src); err != nil {
			continue // gone: the next scan of from flags it
		}
		dst, err := moveFile(src, filepath.Join(to.Path, filepath.FromSlash(rel)))
		if err != nil {
			fail(rel, err)
			continue
		}
		info, err := os.Stat(dst)
		if err != nil {
			fail(rel, err)
			continue
		}
		newRel, err := filepath.Rel(to.Path, dst)
		if err != nil {
			fail(rel, err)
			continue
		}
		if err := m.st.MoveBook(ctx, st.ID, to.ID, filepath.ToSlash(newRel), info.Size(), info.ModTime().UnixMilli()); err != nil {
			// Put the file back so the book still finds it.
			if _, berr := moveFile(dst, src); berr != nil {
				m.log.Error("library: relocate rollback", "path", dst, "err", berr)
			}
			fail(rel, err)
			continue
		}
		res.Moved++
	}
	m.addWatch(to)
	m.log.Info("library: relocated", "from", from.Path, "to", to.Path, "moved", res.Moved, "failed", res.Failed)
	return res, nil
}

// moveFile moves src to dst, or to "dst (2).ext" and so on when dst exists,
// and returns where it went. An existing file is never overwritten.
func moveFile(src, dst string) (string, error) {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return "", err
	}
	ext := filepath.Ext(dst)
	stem := strings.TrimSuffix(dst, ext)
	for i := 1; i <= 1000; i++ {
		p := dst
		if i > 1 {
			p = fmt.Sprintf("%s (%d)%s", stem, i, ext)
		}
		// Reserve the name first, so a rename cannot replace a file.
		f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644) //nolint:gosec // G302: library files are shared with other tools
		if errors.Is(err, fs.ErrExist) {
			continue
		}
		if err != nil {
			return "", err
		}
		_ = f.Close()
		if err := os.Rename(src, p); err == nil {
			return p, nil
		}
		// Another disk (or a share that refuses renames): copy, then remove.
		if err := copyInto(src, p); err != nil {
			_ = os.Remove(p)
			return "", err
		}
		if err := os.Remove(src); err != nil {
			_ = os.Remove(p)
			return "", err
		}
		return p, nil
	}
	return "", errors.New("library: too many files with the same name")
}

// copyInto copies src over the (reserved, empty) file dst and syncs it.
func copyInto(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer func() { _ = in.Close() }()
	out, err := os.OpenFile(dst, os.O_WRONLY|os.O_TRUNC, 0o644) //nolint:gosec // G302: see moveFile
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Sync(); err != nil {
		_ = out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	if st, err := in.Stat(); err == nil {
		_ = os.Chtimes(dst, st.ModTime(), st.ModTime())
	}
	return nil
}

// RemoveEmptyDirs deletes dir and the directories under it when they hold
// no files other than the leftovers leftover() accepts (interrupted upload leftovers).
// It reports whether dir is gone.
func RemoveEmptyDirs(dir string, leftover func(name string) bool) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return errors.Is(err, fs.ErrNotExist)
	}
	empty := true
	for _, e := range entries {
		p := filepath.Join(dir, e.Name())
		switch {
		case e.IsDir():
			if !RemoveEmptyDirs(p, leftover) {
				empty = false
			}
		case leftover != nil && leftover(e.Name()):
			if os.Remove(p) != nil {
				empty = false
			}
		default:
			empty = false
		}
	}
	if !empty {
		return false
	}
	return os.Remove(dir) == nil
}
