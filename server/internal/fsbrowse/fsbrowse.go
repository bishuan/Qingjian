// Package fsbrowse lists sub-directories on the server for the admin's
// "add library" directory picker, confined to a configured root.
package fsbrowse

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/metadata"
)

// Errors returned by List.
var (
	ErrNotAbsolute = errors.New("fsbrowse: path must be absolute")
	ErrOutsideRoot = errors.New("fsbrowse: path is outside the browse root")
	ErrNotFound    = errors.New("fsbrowse: directory does not exist")
	ErrNotDir      = errors.New("fsbrowse: not a directory")
	ErrDenied      = errors.New("fsbrowse: permission denied")
)

// Entry is one sub-directory.
type Entry struct {
	Name string
	Path string
}

// Listing is the content of one directory.
type Listing struct {
	Path      string // resolved absolute path
	Parent    string // "" at the root
	Root      string // resolved browse root
	Entries   []Entry
	Truncated bool
}

func within(root, p string) bool {
	rel, err := filepath.Rel(root, p)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator)) && !filepath.IsAbs(rel)
}

func resolve(p string) (string, error) {
	real, err := filepath.EvalSymlinks(filepath.Clean(p))
	if errors.Is(err, fs.ErrNotExist) {
		return "", ErrNotFound
	}
	if errors.Is(err, fs.ErrPermission) {
		return "", ErrDenied
	}
	return real, err
}

// List returns the sub-directories of p (the root when p is empty), sorted
// naturally. Symbolic links are followed but must stay inside root; hidden
// directories are skipped unless hidden is true. At most limit entries are
// returned.
func List(root, p string, hidden bool, limit int) (*Listing, error) {
	rootReal, err := resolve(root)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(p) == "" {
		p = rootReal
	}
	if !filepath.IsAbs(p) {
		return nil, ErrNotAbsolute
	}
	// Check the lexical path first so "../" tricks fail before touching the disk.
	if !within(rootReal, filepath.Clean(p)) && !within(filepath.Clean(root), filepath.Clean(p)) {
		return nil, ErrOutsideRoot
	}
	real, err := resolve(p)
	if err != nil {
		return nil, err
	}
	if !within(rootReal, real) {
		return nil, ErrOutsideRoot
	}
	st, err := os.Stat(real)
	if err != nil {
		return nil, ErrNotFound
	}
	if !st.IsDir() {
		return nil, ErrNotDir
	}
	items, err := os.ReadDir(real)
	if err != nil {
		if errors.Is(err, fs.ErrPermission) {
			return nil, ErrDenied
		}
		return nil, err
	}
	out := &Listing{Path: real, Root: rootReal, Entries: []Entry{}}
	if real != rootReal {
		out.Parent = filepath.Dir(real)
	}
	for _, it := range items {
		name := it.Name()
		if !hidden && strings.HasPrefix(name, ".") {
			continue
		}
		full := filepath.Join(real, name)
		switch {
		case it.IsDir():
		case it.Type()&fs.ModeSymlink != 0:
			target, err := filepath.EvalSymlinks(full)
			if err != nil || !within(rootReal, target) {
				continue
			}
			if st, err := os.Stat(target); err != nil || !st.IsDir() {
				continue
			}
		default:
			continue
		}
		if len(out.Entries) == limit {
			out.Truncated = true
			break
		}
		out.Entries = append(out.Entries, Entry{Name: name, Path: full})
	}
	sort.SliceStable(out.Entries, func(i, j int) bool { return metadata.NaturalLess(out.Entries[i].Name, out.Entries[j].Name) })
	return out, nil
}
