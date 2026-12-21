package library

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/bishuan/Qingjian/server/internal/files"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/fsnotify/fsnotify"
)

// Errors for library management.
var (
	ErrNotAbsolute = errors.New("library path must be absolute")
	ErrNotDir      = errors.New("library path is not a readable directory")
	ErrOverlap     = errors.New("library path overlaps an existing library")
)

// Manager owns the scan queue (one worker, so scans never run concurrently
// and SQLite keeps a single writer), the fsnotify watcher and the periodic
// verification scan.
type Manager struct {
	st       *store.Store
	scanner  *Scanner
	log      *slog.Logger
	interval time.Duration
	watch    bool
	debounce time.Duration

	mu       sync.Mutex
	pending  map[string]bool // library IDs queued
	running  string          // library ID being scanned
	queue    chan string
	timers   map[string]*time.Timer
	watcher  *fsnotify.Watcher
	watched  map[string]string // dir -> library ID
	done     chan struct{}
	scanDone chan string // notifies tests

	libMu    sync.Mutex
	libLocks map[string]*sync.Mutex // per-library: a full scan and a single-file import never overlap
}

// Options configures a Manager.
type Options struct {
	Interval time.Duration // periodic full scan; 0 disables
	Watch    bool          // enable fsnotify
	Debounce time.Duration // quiet period after file events (default 3s)
}

// NewManager creates a Manager.
func NewManager(st *store.Store, sc *Scanner, log *slog.Logger, o Options) *Manager {
	if log == nil {
		log = slog.Default()
	}
	if o.Debounce == 0 {
		o.Debounce = 3 * time.Second
	}
	return &Manager{st: st, scanner: sc, log: log, interval: o.Interval, watch: o.Watch, debounce: o.Debounce,
		pending: map[string]bool{}, queue: make(chan string, 256), timers: map[string]*time.Timer{},
		watched: map[string]string{}, done: make(chan struct{}), libLocks: map[string]*sync.Mutex{}}
}

// Start launches the worker, the watcher and the ticker, and queues an
// initial scan of every library.
func (m *Manager) Start(ctx context.Context) error {
	if err := m.st.FailStaleJobs(ctx); err != nil {
		return err
	}
	if m.watch {
		w, err := fsnotify.NewWatcher()
		if err != nil {
			m.log.Warn("library: fsnotify unavailable, relying on periodic scans", "err", err)
		} else {
			m.watcher = w
			go m.watchLoop(ctx)
		}
	}
	libs, err := m.st.Libraries(ctx)
	if err != nil {
		return err
	}
	for i := range libs {
		m.addWatch(&libs[i])
		m.Enqueue(libs[i].ID)
	}
	go m.worker(ctx)
	if m.interval > 0 {
		go m.ticker(ctx)
	}
	return nil
}

// Close stops the watcher.
func (m *Manager) Close() {
	m.mu.Lock()
	defer m.mu.Unlock()
	select {
	case <-m.done:
	default:
		close(m.done)
	}
	if m.watcher != nil {
		_ = m.watcher.Close()
	}
	for _, t := range m.timers {
		t.Stop()
	}
}

// NormalizePath cleans a user-supplied path and verifies it is a directory.
func NormalizePath(p string) (string, error) {
	p = strings.TrimSpace(p)
	if !filepath.IsAbs(p) {
		return "", ErrNotAbsolute
	}
	p = filepath.Clean(p)
	if real, err := filepath.EvalSymlinks(p); err == nil {
		p = real
	}
	st, err := os.Stat(p)
	if err != nil || !st.IsDir() {
		return "", ErrNotDir
	}
	if _, err := os.ReadDir(p); err != nil {
		return "", ErrNotDir
	}
	return p, nil
}

func within(parent, child string) bool {
	rel, err := filepath.Rel(parent, child)
	return err == nil && rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// Add registers a library and queues its first scan.
func (m *Manager) Add(ctx context.Context, name, path, kind string, ownerShared bool) (*store.Library, error) {
	p, err := NormalizePath(path)
	if err != nil {
		return nil, err
	}
	libs, err := m.st.Libraries(ctx)
	if err != nil {
		return nil, err
	}
	for _, l := range libs {
		if within(l.Path, p) || within(p, l.Path) {
			return nil, fmt.Errorf("%w: %s", ErrOverlap, l.Path)
		}
	}
	if strings.TrimSpace(name) == "" {
		name = filepath.Base(p)
	}
	lib := &store.Library{Name: strings.TrimSpace(name), Path: p, Kind: kind, Shared: ownerShared}
	if err := m.st.CreateLibrary(ctx, lib); err != nil {
		return nil, err
	}
	m.addWatch(lib)
	m.Enqueue(lib.ID)
	return lib, nil
}

// Remove unregisters a library (its books are removed; files are untouched).
func (m *Manager) Remove(ctx context.Context, id string) error {
	lib, err := m.st.LibraryByID(ctx, id)
	if err != nil {
		return err
	}
	m.mu.Lock()
	for dir, lid := range m.watched {
		if lid == id {
			if m.watcher != nil {
				_ = m.watcher.Remove(dir)
			}
			delete(m.watched, dir)
		}
	}
	m.mu.Unlock()
	_ = lib
	return m.st.DeleteLibrary(ctx, id)
}

// EnsureLibraries registers configured paths (e.g. the Docker /books mount).
func (m *Manager) EnsureLibraries(ctx context.Context, paths []string) {
	for _, p := range paths {
		np, err := NormalizePath(p)
		if err != nil {
			m.log.Warn("library: configured path skipped", "path", p, "err", err)
			continue
		}
		if _, err := m.st.LibraryByPath(ctx, np); err == nil {
			continue
		}
		if _, err := m.Add(ctx, "", np, "mixed", true); err != nil {
			m.log.Warn("library: configured path not added", "path", p, "err", err)
		}
	}
}

// Enqueue requests a scan; duplicate requests while queued are merged.
func (m *Manager) Enqueue(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.pending[id] {
		return
	}
	m.pending[id] = true
	select {
	case m.queue <- id:
	default:
		delete(m.pending, id)
		m.log.Warn("library: scan queue full", "library", id)
	}
}

// Scanning reports whether a library is queued or being scanned.
func (m *Manager) Scanning(id string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.pending[id] || m.running == id
}

func (m *Manager) worker(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case <-m.done:
			return
		case id := <-m.queue:
			m.mu.Lock()
			delete(m.pending, id)
			m.running = id
			m.mu.Unlock()
			m.runScan(ctx, id)
			m.mu.Lock()
			m.running = ""
			m.mu.Unlock()
			if m.scanDone != nil {
				m.scanDone <- id
			}
		}
	}
}

func (m *Manager) runScan(ctx context.Context, id string) {
	lib, err := m.st.LibraryByID(ctx, id)
	if err != nil {
		return // removed meanwhile
	}
	job, err := m.st.CreateJob(ctx, "scan", id)
	if err != nil {
		m.log.Error("library: create job", "err", err)
		return
	}
	_ = m.st.UpdateJob(ctx, job.ID, "running", 0, "", "{}")
	start := time.Now()
	lastReport := time.Now()
	unlock := m.lockLibrary(id)
	defer unlock()
	res, err := m.scanner.Scan(ctx, lib, func(done, total int) {
		if time.Since(lastReport) > time.Second {
			lastReport = time.Now()
			_ = m.st.UpdateJob(ctx, job.ID, "running", float64(done)/float64(total), "", "{}")
		}
	})
	out, _ := json.Marshal(res)
	if err != nil {
		_ = m.st.UpdateJob(ctx, job.ID, "failed", 1, err.Error(), string(out))
		m.log.Error("library: scan failed", "library", lib.Path, "err", err)
	} else {
		_ = m.st.UpdateJob(ctx, job.ID, "done", 1, "", string(out))
		m.log.Info("library: scanned", "library", lib.Path, "added", res.Added, "updated", res.Updated,
			"moved", res.Moved, "duplicates", res.Duplicates, "missing", res.Missing, "failed", res.Failed,
			"took", time.Since(start).Round(time.Millisecond))
	}
	_ = m.st.MarkScanned(ctx, id, err)
	// New sub-directories may have appeared.
	m.addWatch(lib)
}

func (m *Manager) ticker(ctx context.Context) {
	t := time.NewTicker(m.interval)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-m.done:
			return
		case <-t.C:
			libs, err := m.st.Libraries(ctx)
			if err != nil {
				continue
			}
			for _, l := range libs {
				m.Enqueue(l.ID)
			}
		}
	}
}

func (m *Manager) addWatch(lib *store.Library) {
	if m.watcher == nil {
		return
	}
	_ = filepath.WalkDir(lib.Path, func(p string, d fs.DirEntry, err error) error {
		if err != nil || !d.IsDir() {
			return nil
		}
		if p != lib.Path && strings.HasPrefix(d.Name(), ".") {
			return fs.SkipDir
		}
		m.mu.Lock()
		_, ok := m.watched[p]
		m.mu.Unlock()
		if ok {
			return nil
		}
		if err := m.watcher.Add(p); err != nil {
			m.log.Debug("library: watch", "dir", p, "err", err)
			return nil
		}
		m.mu.Lock()
		m.watched[p] = lib.ID
		m.mu.Unlock()
		return nil
	})
}

func (m *Manager) libraryFor(path string) string {
	m.mu.Lock()
	defer m.mu.Unlock()
	for dir := filepath.Dir(path); ; dir = filepath.Dir(dir) {
		if id, ok := m.watched[dir]; ok {
			return id
		}
		if id, ok := m.watched[path]; ok {
			return id
		}
		if dir == filepath.Dir(dir) {
			return ""
		}
	}
}

func (m *Manager) watchLoop(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case ev, ok := <-m.watcher.Events:
			if !ok {
				return
			}
			if strings.HasPrefix(filepath.Base(ev.Name), ".") {
				continue
			}
			id := m.libraryFor(ev.Name)
			if id == "" {
				continue
			}
			m.debounceScan(id)
		case err, ok := <-m.watcher.Errors:
			if !ok {
				return
			}
			m.log.Warn("library: watcher", "err", err)
		}
	}
}

// debounceScan waits for a quiet period so copying a large folder triggers
// one scan, not hundreds.
func (m *Manager) debounceScan(id string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if t, ok := m.timers[id]; ok {
		t.Reset(m.debounce)
		return
	}
	m.timers[id] = time.AfterFunc(m.debounce, func() {
		m.mu.Lock()
		delete(m.timers, id)
		m.mu.Unlock()
		m.Enqueue(id)
	})
}

func (m *Manager) lockLibrary(id string) func() {
	m.libMu.Lock()
	l, ok := m.libLocks[id]
	if !ok {
		l = &sync.Mutex{}
		m.libLocks[id] = l
	}
	m.libMu.Unlock()
	l.Lock()
	return l.Unlock
}

// ImportFile indexes one file that was just written into a library (an
// upload) without rescanning the whole library. hash is the file's SHA-256
// if already known. It waits for a running scan of the same library.
func (m *Manager) ImportFile(ctx context.Context, lib *store.Library, abs, hash string) (*store.Book, FileOutcome, error) {
	unlock := m.lockLibrary(lib.ID)
	defer unlock()
	b, outcome, err := m.scanner.ScanFile(ctx, lib, abs, hash)
	if err == nil {
		m.addWatch(lib)
	}
	return b, outcome, err
}

// Scanner exposes the scanner (used by the API for cover paths).
func (m *Manager) Scanner() *Scanner { return m.scanner }

// DeleteBook takes a book off the shelf. With deleteFile the file is removed
// from disk too (used for the uploads library, whose files Qingjian owns);
// otherwise the file stays and later scans skip it. The cover thumbnail goes
// once no other book shares it. Waits for a running scan of the library.
func (m *Manager) DeleteBook(ctx context.Context, b *store.Book, deleteFile bool) error {
	unlock := m.lockLibrary(b.LibraryID)
	defer unlock()
	if err := m.st.DeleteBook(ctx, b, !deleteFile); err != nil {
		return err
	}
	if deleteFile {
		if p, err := files.BookPath(b); err != nil {
			m.log.Warn("delete book: path", "book", b.ID, "err", err)
		} else if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
			m.log.Warn("delete book: file", "path", p, "err", err)
		} else {
			removeEmptyParents(filepath.Dir(p), b.LibraryDir)
		}
	}
	if b.CoverID != "" {
		inUse, err := m.st.CoverInUse(ctx, b.CoverID)
		if err == nil && !inUse {
			if err := os.Remove(CoverPath(m.scanner.coversDir, b.CoverID)); err != nil && !errors.Is(err, fs.ErrNotExist) {
				m.log.Warn("delete book: cover", "err", err)
			}
		}
	}
	m.log.Info("book deleted", "book", b.ID, "title", b.Title, "file_deleted", deleteFile)
	return nil
}

// removeEmptyParents removes dir and its parents up to (not including) root
// while they are empty, so deleting the last book of a series folder
// (<series>/<volume>/) does not leave the folders behind.
func removeEmptyParents(dir, root string) {
	root = filepath.Clean(root)
	for dir = filepath.Clean(dir); dir != root && strings.HasPrefix(dir, root+string(filepath.Separator)); dir = filepath.Dir(dir) {
		if os.Remove(dir) != nil { // not empty (or gone): stop
			return
		}
	}
}
