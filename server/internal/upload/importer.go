package upload

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/bishuan/Qingjian/server/internal/files"
	"github.com/bishuan/Qingjian/server/internal/library"
	"github.com/bishuan/Qingjian/server/internal/store"
)

// SettingTargetLibrary is the settings key holding the upload target library
// ID. Empty or missing means the default <data dir>/uploads library.
const SettingTargetLibrary = "upload.library_id"

// DefaultDirName is the default upload library directory under the data dir.
const DefaultDirName = "uploads"

// Errors about the upload target.
var (
	ErrTargetNotWritable = errors.New("upload: target library is not writable")
	ErrTargetUnavailable = errors.New("upload: target library is unavailable")
)

// Outcome says whether an upload added a book or matched an existing one.
type Outcome string

// Upload outcomes.
const (
	Created Outcome = "created"
	Exists  Outcome = "exists"
)

// Importer writes uploads into the target library and indexes them.
type Importer struct {
	st       *store.Store
	mgr      *library.Manager
	dataDir  string
	maxBytes int64
	log      *slog.Logger

	mu     sync.Mutex // serialises creation of the default library
	moveMu sync.Mutex // one change of the import location at a time

	targetMu  sync.Mutex // guards the cached import library path
	targetDir *string
	targetAt  time.Time
}

// NewImporter creates an Importer.
func NewImporter(st *store.Store, mgr *library.Manager, dataDir string, maxBytes int64, log *slog.Logger) *Importer {
	if log == nil {
		log = slog.Default()
	}
	return &Importer{st: st, mgr: mgr, dataDir: dataDir, maxBytes: maxBytes, log: log}
}

// MaxBytes is the per-file size limit.
func (im *Importer) MaxBytes() int64 { return im.maxBytes }

// DefaultPath is the absolute path of the default uploads library.
func (im *Importer) DefaultPath() string {
	p := filepath.Join(im.dataDir, DefaultDirName)
	if abs, err := filepath.Abs(p); err == nil {
		p = abs
	}
	if real, err := filepath.EvalSymlinks(p); err == nil {
		p = real
	}
	return p
}

// CurrentTarget returns the configured target library, or nil when the
// default library is used (it may not exist yet). It never creates anything.
func (im *Importer) CurrentTarget(ctx context.Context) (*store.Library, error) {
	id, err := im.st.Setting(ctx, SettingTargetLibrary)
	if err != nil || id == "" {
		return nil, err
	}
	lib, err := im.st.LibraryByID(ctx, id)
	if errors.Is(err, store.ErrNotFound) {
		return nil, nil // the configured library was removed: fall back to the default
	}
	return lib, err
}

// IsDefault reports whether lib is the default uploads library.
func (im *Importer) IsDefault(lib *store.Library) bool {
	return lib != nil && lib.Path == im.DefaultPath()
}

// Target returns the library uploads go to, creating and registering the
// default <data dir>/uploads library on first use.
func (im *Importer) Target(ctx context.Context) (*store.Library, error) {
	lib, err := im.CurrentTarget(ctx)
	if err != nil {
		return nil, err
	}
	if lib != nil {
		return lib, nil
	}
	im.mu.Lock()
	defer im.mu.Unlock()
	p := im.DefaultPath()
	if err := os.MkdirAll(p, 0o755); err != nil {
		return nil, fmt.Errorf("%w: %w", ErrTargetUnavailable, err)
	}
	p = im.DefaultPath() // resolve symlinks now that it exists
	if lib, err := im.st.LibraryByPath(ctx, p); err == nil {
		return lib, nil
	} else if !errors.Is(err, store.ErrNotFound) {
		return nil, err
	}
	lib, err = im.mgr.Add(ctx, "", p, "mixed", true)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", ErrTargetUnavailable, err)
	}
	im.log.Info("upload: created default library", "path", p)
	return lib, nil
}

// SettingOwnedLibraries holds the IDs (a JSON array) of the libraries that
// were made for imports by choosing an empty folder as the import location.
// Like the default library, Qingjian owns every file in them: when the import
// location moves on, their books move along and the folder is removed.
const SettingOwnedLibraries = "upload.owned_libraries"

// Move says what changing the import location did with the books already
// imported.
type Move struct {
	Moved   int    // books moved to the new location
	Failed  int    // books that could not be moved and stay where they were
	OldPath string // the previous location, removed when it emptied
	Removed bool   // the previous location's folder is gone
}

// SetTarget makes library id the upload target ("" restores the default).
// The library directory must be writable. When the previous target belongs
// to Qingjian (the default uploads library, or a folder chosen empty for
// imports), the books imported there move to the new target, and the old
// library and its folder are removed once nothing is left in them.
func (im *Importer) SetTarget(ctx context.Context, id string) (*Move, error) {
	im.moveMu.Lock()
	defer im.moveMu.Unlock()
	old, err := im.CurrentTarget(ctx)
	if err != nil {
		return nil, err
	}
	if old == nil {
		// The default library, if it was created already.
		if l, err := im.st.LibraryByPath(ctx, im.DefaultPath()); err == nil {
			old = l
		}
	}
	var next *store.Library
	if id != "" {
		lib, err := im.st.LibraryByID(ctx, id)
		if err != nil {
			return nil, err
		}
		if err := CheckWritable(lib.Path); err != nil {
			return nil, err
		}
		next = lib
	}
	err = im.st.SetSetting(ctx, SettingTargetLibrary, id)
	im.forgetTarget()
	if err != nil {
		return nil, err
	}
	if old == nil || (next != nil && next.ID == old.ID) || (next == nil && im.IsDefault(old)) {
		return &Move{}, nil
	}
	owned, err := im.owned(ctx)
	if err != nil {
		return nil, err
	}
	oldDefault := im.IsDefault(old)
	if !oldDefault && !owned[old.ID] {
		return &Move{}, nil // an ordinary library: its files are the user's
	}
	if next == nil {
		if next, err = im.Target(ctx); err != nil { // creates the default library
			return nil, err
		}
	}
	// Keep the move going if the client goes away: half a move is worse.
	ctx = context.WithoutCancel(ctx)
	res, err := im.mgr.Relocate(ctx, old, next)
	if err != nil {
		return nil, err
	}
	mv := &Move{Moved: res.Moved, Failed: res.Failed, OldPath: old.Path}
	if res.Failed > 0 {
		return mv, nil // the books left behind keep their library
	}
	if err := im.mgr.Remove(ctx, old.ID); err != nil {
		return mv, err
	}
	delete(owned, old.ID)
	if err := im.saveOwned(ctx, owned); err != nil {
		return mv, err
	}
	mv.Removed = library.RemoveEmptyDirs(old.Path, isUploadLeftover)
	im.log.Info("upload: import location moved", "from", old.Path, "to", next.Path, "books", res.Moved, "old_removed", mv.Removed)
	return mv, nil
}

// SetTargetPath makes the folder at path the upload target: the library
// already registered there, or a new one. A folder that is empty when it is
// chosen becomes Qingjian's own, like the default (see SetTarget).
func (im *Importer) SetTargetPath(ctx context.Context, path string) (*Move, error) {
	p, err := library.NormalizePath(path)
	if err != nil {
		return nil, err
	}
	if p == im.DefaultPath() {
		return im.SetTarget(ctx, "")
	}
	if err := CheckWritable(p); err != nil {
		return nil, err
	}
	lib, err := im.st.LibraryByPath(ctx, p)
	if errors.Is(err, store.ErrNotFound) {
		empty := isEmptyDir(p)
		if lib, err = im.mgr.Add(ctx, "", p, "mixed", true); err != nil {
			return nil, err
		}
		if empty {
			owned, err := im.owned(ctx)
			if err != nil {
				return nil, err
			}
			owned[lib.ID] = true
			if err := im.saveOwned(ctx, owned); err != nil {
				return nil, err
			}
		}
	} else if err != nil {
		return nil, err
	}
	return im.SetTarget(ctx, lib.ID)
}

func (im *Importer) owned(ctx context.Context) (map[string]bool, error) {
	v, err := im.st.Setting(ctx, SettingOwnedLibraries)
	if err != nil {
		return nil, err
	}
	out := map[string]bool{}
	if v == "" {
		return out, nil
	}
	var ids []string
	if err := json.Unmarshal([]byte(v), &ids); err != nil {
		return out, nil // unreadable: nothing is owned
	}
	for _, id := range ids {
		out[id] = true
	}
	return out, nil
}

func (im *Importer) saveOwned(ctx context.Context, owned map[string]bool) error {
	ids := make([]string, 0, len(owned))
	for id := range owned {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	b, _ := json.Marshal(ids)
	return im.st.SetSetting(ctx, SettingOwnedLibraries, string(b))
}

// isEmptyDir reports whether dir holds nothing but hidden entries.
func isEmptyDir(dir string) bool {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return false
	}
	for _, e := range entries {
		if !strings.HasPrefix(e.Name(), ".") {
			return false
		}
	}
	return true
}

// isUploadLeftover matches what an interrupted upload or a write check leaves.
func isUploadLeftover(name string) bool {
	return (strings.HasPrefix(name, tempPrefix) && strings.HasSuffix(name, tempSuffix)) ||
		strings.HasPrefix(name, ".qj-write-test-")
}

// CheckWritable verifies that a file can be created in dir.
func CheckWritable(dir string) error {
	f, err := os.CreateTemp(dir, ".qj-write-test-*")
	if err != nil {
		return fmt.Errorf("%w: %w", ErrTargetNotWritable, err)
	}
	_ = f.Close()
	_ = os.Remove(f.Name())
	return nil
}

// Placement files an upload in a series: Series is the series folder and
// Volume the middle level the user names freely (a 卷, a 季, a character).
type Placement struct {
	Series string
	Volume string
}

// Folder is the placement's folder below the library root ("" for a
// standalone book), each name made safe for the file system.
func (p Placement) Folder() string {
	series := SanitizeFolderName(p.Series)
	if series == "" {
		return ""
	}
	if v := SanitizeFolderName(p.Volume); v != "" {
		return series + "/" + v
	}
	return series
}

// SeriesOf reads the series and volume of a book from where it sits in the
// import library: <series>/<volume>/<file> (deeper folders join the volume
// with " · "), <series>/<file>, or a standalone book at the root (ok false).
func SeriesOf(rel string) (series, volume string, ok bool) {
	segs := strings.Split(filepath.ToSlash(rel), "/")
	if len(segs) < 2 {
		return "", "", false
	}
	dirs := segs[:len(segs)-1]
	return dirs[0], strings.Join(dirs[1:], " · "), true
}

// IsImportDir reports whether dir is the root of the import library (the
// current target or the default one), whose folders are series.
func (im *Importer) IsImportDir(ctx context.Context, dir string) bool {
	if dir == im.DefaultPath() {
		return true
	}
	im.targetMu.Lock()
	defer im.targetMu.Unlock()
	if im.targetDir == nil || time.Since(im.targetAt) > 5*time.Second {
		d := ""
		if lib, err := im.CurrentTarget(ctx); err == nil && lib != nil {
			d = lib.Path
		}
		im.targetDir, im.targetAt = &d, time.Now()
	}
	return *im.targetDir != "" && dir == *im.targetDir
}

func (im *Importer) forgetTarget() {
	im.targetMu.Lock()
	im.targetDir = nil
	im.targetMu.Unlock()
}

// Result is a finished upload.
type Result struct {
	Book    *store.Book
	Outcome Outcome
	Library *store.Library
}

// Import receives one file and indexes it. A file whose content hash matches
// a book already on the shelf is not stored again; that book is returned with
// Outcome Exists.
//
// With a Placement naming a series the file is filed in the series folder
// of the import library, <series>/<volume>/<file> (see SeriesOf).
func (im *Importer) Import(ctx context.Context, filename string, body io.Reader, place ...Placement) (*Result, error) {
	name, err := SanitizeFilename(filename)
	if err != nil {
		return nil, err
	}
	var sub string
	if len(place) > 0 {
		sub = place[0].Folder()
	}
	lib, err := im.Target(ctx)
	if err != nil {
		return nil, err
	}
	if st, err := os.Stat(lib.Path); err != nil || !st.IsDir() {
		return nil, fmt.Errorf("%w: %s", ErrTargetUnavailable, lib.Path)
	}
	CleanStale(lib.Path, 24*time.Hour)

	rc, err := Receive(lib.Path, filepath.Ext(name), body, im.maxBytes)
	if err != nil {
		if errors.Is(err, os.ErrPermission) {
			return nil, fmt.Errorf("%w: %w", ErrTargetNotWritable, err)
		}
		return nil, err
	}
	if b, err := im.st.BookByHash(ctx, rc.Hash); err == nil && !b.Missing {
		if p, perr := files.BookPath(b); perr == nil {
			if _, serr := os.Stat(p); serr == nil {
				rc.Discard()
				return &Result{Book: b, Outcome: Exists, Library: lib}, nil
			}
		}
	}
	final, err := rc.PlaceIn(sub, name)
	if err != nil {
		rc.Discard()
		return nil, err
	}
	// The file is on disk: finish indexing even if the client goes away now.
	ictx := context.WithoutCancel(ctx)
	b, outcome, err := im.mgr.ImportFile(ictx, lib, final, rc.Hash)
	if err != nil {
		_ = os.Remove(final)
		return nil, err
	}
	if outcome == library.OutcomeDuplicate {
		// Another upload of the same content won the race.
		_ = os.Remove(final)
		return &Result{Book: b, Outcome: Exists, Library: lib}, nil
	}
	im.log.Info("upload: imported", "file", filepath.Base(final), "library", lib.Path, "size", rc.Size, "outcome", outcome)
	return &Result{Book: b, Outcome: Created, Library: lib}, nil
}
