// Package engine assembles the complete Qingjian server (database, library
// scanner, API and embedded Web UI). It is a public package so the desktop
// app (Wails) can embed the same server core in-process.
package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/bishuan/Qingjian/server/internal/ai"
	"github.com/bishuan/Qingjian/server/internal/api"
	"github.com/bishuan/Qingjian/server/internal/auth"
	"github.com/bishuan/Qingjian/server/internal/config"
	"github.com/bishuan/Qingjian/server/internal/db"
	"github.com/bishuan/Qingjian/server/internal/files"
	"github.com/bishuan/Qingjian/server/internal/library"
	"github.com/bishuan/Qingjian/server/internal/realtime"
	"github.com/bishuan/Qingjian/server/internal/secret"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/bishuan/Qingjian/server/internal/tts"
	"github.com/bishuan/Qingjian/server/internal/upload"
	"github.com/bishuan/Qingjian/server/internal/webui"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// Version is set at build time with -ldflags "-X .../engine.Version=v0.1.0".
var Version = "0.1.0-dev"

// AI 助读 rate limit per user: a burst for a few quick commands in a row,
// then this many requests a minute.
const (
	AIRequestsPerMinute = 20
	AIBurst             = 10
)

// 听书 cloud voice rate limit per user, for sentences not in the audio cache:
// a sentence takes a few seconds to hear, so this leaves room for skipping.
const (
	TTSRequestsPerMinute = 90
	TTSBurst             = 30
)

// sseHeartbeat overrides the event stream heartbeat (tests; 0: the default).
var sseHeartbeat time.Duration

// Config is re-exported for embedders.
type Config = config.Config

// LoadConfig reads configuration from the environment and config.yaml.
func LoadConfig() (Config, error) { return config.Load() }

// DefaultConfig returns the built-in defaults (no file, no environment), for
// embedders that configure the engine themselves.
func DefaultConfig() Config { return config.Defaults() }

// Engine is a running server core.
type Engine struct {
	cfg     Config
	log     *slog.Logger
	db      *db.DB
	store   *store.Store
	auth    *auth.Service
	library *library.Manager
	uploads *upload.Importer
	broker  realtime.Broker
	handler http.Handler
}

// New opens the data directory and wires every service.
func New(ctx context.Context, cfg Config, log *slog.Logger) (*Engine, error) {
	if log == nil {
		log = slog.Default()
	}
	coversDir := filepath.Join(cfg.DataDir, "covers")
	for _, d := range []string{cfg.DataDir, cfg.CacheDir, coversDir, filepath.Join(cfg.DataDir, "backups")} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			return nil, fmt.Errorf("engine: create %s: %w", d, err)
		}
	}
	masterKey, err := secret.LoadKey(cfg.SecretKey, cfg.DataDir)
	if err != nil {
		return nil, err
	}
	box, err := secret.New(masterKey)
	if err != nil {
		return nil, err
	}
	ttsCache, err := tts.NewCache(filepath.Join(cfg.CacheDir, "tts"), int64(cfg.TTSCacheSize))
	if err != nil {
		return nil, fmt.Errorf("engine: tts cache: %w", err)
	}
	database, err := db.Open(ctx, filepath.Join(cfg.DataDir, "db.sqlite"))
	if err != nil {
		return nil, err
	}
	st := store.New(database)
	hub := realtime.NewHub()
	st.OnChange(hub.Publish)
	authSvc := auth.NewService(st, cfg.SessionTTL)
	scanner := library.NewScanner(st, coversDir, log)
	mgr := library.NewManager(st, scanner, log, library.Options{Interval: cfg.ScanInterval, Watch: cfg.Watch})
	uploads := upload.NewImporter(st, mgr, cfg.DataDir, int64(cfg.MaxUploadSize), log)
	e := &Engine{cfg: cfg, log: log, db: database, store: st, auth: authSvc, library: mgr, uploads: uploads, broker: hub}

	r := chi.NewRouter()
	r.Use(middleware.Recoverer, api.RemoteAddrMiddleware, requestLogger(log))
	r.Use(middleware.Compress(5, "application/json", "text/html", "text/css", "application/javascript", "image/svg+xml"))
	api.Register(r, &api.Deps{Config: cfg, Store: st, Auth: authSvc, Library: mgr,
		Files: files.NewService(cfg.CacheDir), Uploads: uploads,
		AI: ai.NewClient(), AILimit: ai.NewLimiter(AIRequestsPerMinute, AIBurst), Secrets: box,
		TTS: tts.NewClient(), TTSCache: ttsCache, TTSLimit: ai.NewLimiter(TTSRequestsPerMinute, TTSBurst),
		Broker: hub, SSEHeartbeat: sseHeartbeat, Covers: coversDir, Version: Version, Log: log})
	r.NotFound(webui.Handler().ServeHTTP)
	e.handler = r
	return e, nil
}

// Start launches background work: configured libraries, the scan queue,
// fsnotify and the periodic scan, and session clean-up.
func (e *Engine) Start(ctx context.Context) error {
	if err := e.library.Start(ctx); err != nil {
		return err
	}
	e.library.EnsureLibraries(ctx, e.cfg.Libraries)
	purge := func() {
		if err := e.store.PurgeTombstones(ctx, time.Now().UnixMilli()-store.TombstoneTTL); err != nil {
			e.log.Warn("sync: purge tombstones", "err", err)
		}
	}
	purge()
	go func() {
		t := time.NewTicker(time.Hour)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				_ = e.store.PurgeExpiredSessions(ctx)
				_, _ = e.store.PruneAICache(ctx, time.Now().Add(-30*24*time.Hour).UnixMilli())
				purge()
			}
		}
	}()
	return nil
}

// Handler serves the API under /api and the Web UI everywhere else.
func (e *Engine) Handler() http.Handler { return e.handler }

// Close releases resources.
func (e *Engine) Close() error {
	e.library.Close()
	return e.db.Close()
}

// OpenAPI returns the generated OpenAPI 3.1 document as indented JSON
// without opening a database.
func OpenAPI() ([]byte, error) {
	a := api.Register(chi.NewRouter(), &api.Deps{Version: Version})
	b, err := json.MarshalIndent(a.OpenAPI(), "", "  ")
	if err != nil {
		return nil, err
	}
	return append(b, '\n'), nil
}

func requestLogger(log *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !strings.HasPrefix(r.URL.Path, "/api/") {
				next.ServeHTTP(w, r)
				return
			}
			start := time.Now()
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			next.ServeHTTP(ww, r)
			lvl := slog.LevelDebug
			if ww.Status() >= 500 {
				lvl = slog.LevelError
			}
			log.Log(r.Context(), lvl, "http", "method", r.Method, "path", r.URL.Path, "status", ww.Status(),
				"bytes", ww.BytesWritten(), "took", time.Since(start).Round(time.Microsecond))
		})
	}
}

// hubCount is the number of open event streams of a user (tests).
func (e *Engine) hubCount(userID string) int {
	if h, ok := e.broker.(*realtime.Hub); ok {
		return h.Count(userID)
	}
	return 0
}
