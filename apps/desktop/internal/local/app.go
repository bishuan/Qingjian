package local

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/bishuan/Qingjian/apps/desktop/internal/credentials"
	"github.com/bishuan/Qingjian/apps/desktop/internal/remote"
	"github.com/bishuan/Qingjian/apps/desktop/internal/update"
	"github.com/bishuan/Qingjian/server/pkg/engine"
)

// Options configure the local server core.
type Options struct {
	// DataDir defaults to DataDir().
	DataDir string
	Log     *slog.Logger
}

// App is the server core running in-process for one data directory.
type App struct {
	Engine  *engine.Engine
	DataDir string
	// Prefs are the desktop's own settings (tray, update check).
	Prefs *PrefsStore
	// Sync is the optional connection to a sync server (connection mode).
	Sync *remote.Manager
	// Updates checks GitHub for a newer release.
	Updates *update.Checker
	log     *slog.Logger
	token   string
	cancel  context.CancelFunc
	once    sync.Once
}

// Start opens (or creates) the data directory, starts the engine with its
// background work and signs the local user in.
func Start(ctx context.Context, o Options) (*App, error) {
	dir := o.DataDir
	if dir == "" {
		d, err := DataDir()
		if err != nil {
			return nil, err
		}
		dir = d
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	log := o.Log
	if log == nil {
		log = slog.Default()
	}
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, fmt.Errorf("local: create %s: %w", dir, err)
	}
	cfg := engine.DefaultConfig()
	cfg.DataDir = dir
	cfg.CacheDir = filepath.Join(dir, "cache")
	cfg.Listen = "127.0.0.1:0" // unused: the desktop serves the handler itself
	cfg.Watch = true
	// One person on one machine: the local session lives as long as the app
	// keeps renewing it at every launch.
	cfg.SessionTTL = 10 * 365 * 24 * time.Hour
	cfg.MaxUploadSize = 8 << 30
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(ctx)
	e, err := engine.New(ctx, cfg, log)
	if err != nil {
		cancel()
		return nil, err
	}
	if err := e.Start(ctx); err != nil {
		cancel()
		_ = e.Close()
		return nil, err
	}
	token, err := e.LocalSession(ctx)
	if err != nil {
		cancel()
		_ = e.Close()
		if errors.Is(err, engine.ErrNotLocal) {
			return nil, fmt.Errorf("local: %s already has server accounts; use another data directory: %w", dir, err)
		}
		return nil, err
	}
	prefs, err := openPrefs(dir)
	if err != nil {
		log.Warn("desktop: preferences unreadable; using the defaults", "err", err)
	}
	a := &App{Engine: e, DataDir: dir, Prefs: prefs, log: log, token: token, cancel: cancel,
		Updates: update.New(engine.Version)}
	a.Sync = remote.New(dir, e, token, engine.Version, credentials.Open(dir), log)
	a.Sync.SetAuto(func() (bool, bool) {
		p := a.Prefs.Get()
		return p.AutoDownload, p.AutoUpload
	})
	return a, nil
}

// CheckUpdatesLater checks for a newer release after delay, unless the user
// turned the check off. The window shows the result as a notice.
func (a *App) CheckUpdatesLater(ctx context.Context, delay time.Duration) {
	if !a.Prefs.Get().CheckUpdates {
		return
	}
	go func() {
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		r := a.Updates.Check(ctx)
		if r.Error != "" {
			a.log.Info("desktop: update check failed", "err", r.Error)
		} else if r.Newer {
			a.log.Info("desktop: a newer release is out", "latest", r.Latest, "current", r.Current)
		}
	}()
}

// RecentBooks are the last n books read, most recent first.
func (a *App) RecentBooks(ctx context.Context, n int) ([]engine.LocalBook, error) {
	bs, err := a.Engine.LocalBooks(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]engine.LocalBook, 0, n)
	for _, b := range bs {
		if b.ReadAt > 0 && len(out) < n {
			out = append(out, b)
		}
	}
	return out, nil
}

// Close stops background work and closes the database. Safe to call twice.
func (a *App) Close() error {
	var err error
	a.once.Do(func() {
		a.Sync.Close()
		a.cancel()
		err = a.Engine.Close()
	})
	return err
}

// Opened is one path the app was asked to open.
type Opened struct {
	Path string `json:"path"`
	// Route is where the window goes: the reader for a book, the shelf for
	// a folder added as a library.
	Route   string `json:"route,omitempty"`
	BookID  string `json:"bookId,omitempty"`
	Title   string `json:"title,omitempty"`
	Type    string `json:"type,omitempty"`
	Existed bool   `json:"existed,omitempty"`
	Library string `json:"libraryId,omitempty"`
	Error   string `json:"error,omitempty"`
}

// Open imports files (copied into the shelf, like a Web upload) and adds
// folders as libraries that are scanned in place. Paths are resolved against
// dir when relative. Failures are reported per path.
func (a *App) Open(ctx context.Context, dir string, paths []string) []Opened {
	out := make([]Opened, 0, len(paths))
	for _, p := range paths {
		if !filepath.IsAbs(p) && dir != "" {
			p = filepath.Join(dir, p)
		}
		p = filepath.Clean(p)
		o := Opened{Path: p}
		st, err := os.Stat(p)
		switch {
		case err != nil:
			o.Error = err.Error()
		case st.IsDir():
			if id, err := a.Engine.AddLibrary(ctx, p); err != nil {
				o.Error = err.Error()
			} else {
				o.Library, o.Route = id, "/"
			}
		default:
			if b, err := a.Engine.ImportFile(ctx, p); err != nil {
				o.Error = err.Error()
			} else {
				o.BookID, o.Title, o.Type, o.Existed, o.Route = b.ID, b.Title, b.Type, b.Existed, b.Route()
			}
		}
		if o.Error != "" {
			a.log.Warn("desktop: open", "path", p, "err", o.Error)
		}
		out = append(out, o)
	}
	return out
}

// LastRoute is the route of the last successfully opened path, or "".
func LastRoute(opened []Opened) string {
	for i := len(opened) - 1; i >= 0; i-- {
		if opened[i].Route != "" {
			return opened[i].Route
		}
	}
	return ""
}
