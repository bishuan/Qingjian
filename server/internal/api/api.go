// Package api defines the HTTP API with huma v2 on chi. Every operation is
// declared in Go and the OpenAPI 3.1 document is generated from it; the TS
// client in packages/api is generated from that document.
package api

import (
	"context"
	"errors"
	"log/slog"

	"net/http"
	"strings"
	"time"

	"github.com/bishuan/Qingjian/server/internal/ai"
	"github.com/bishuan/Qingjian/server/internal/auth"
	"github.com/bishuan/Qingjian/server/internal/config"
	"github.com/bishuan/Qingjian/server/internal/files"
	"github.com/bishuan/Qingjian/server/internal/library"
	"github.com/bishuan/Qingjian/server/internal/realtime"
	"github.com/bishuan/Qingjian/server/internal/secret"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/bishuan/Qingjian/server/internal/tts"
	"github.com/bishuan/Qingjian/server/internal/upload"
	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
	"github.com/go-chi/chi/v5"
)

func init() {
	// Every list in this API is always present (never null), which keeps the
	// generated TypeScript types simple.
	huma.DefaultArrayNullable = false
}

// SessionCookie is the name of the session cookie.
const SessionCookie = "qj_session"

// Deps are the services the handlers use.
type Deps struct {
	Config  config.Config
	Store   *store.Store
	Auth    *auth.Service
	Library *library.Manager
	Files   *files.Service
	Uploads *upload.Importer
	// AI 助读: the proxy client, the per-user rate limit and the box that
	// encrypts API keys at rest.
	AI      *ai.Client
	AILimit *ai.Limiter
	Secrets *secret.Box
	// 听书 cloud voices: the speech proxy client, its audio cache and its
	// per-user rate limit (requests that miss the cache).
	TTS      *tts.Client
	TTSCache *tts.Cache
	TTSLimit *ai.Limiter
	// Sync notifications (GET /api/sync/events): the fan-out the store's
	// change hook publishes to (nil: an in-process hub) and the heartbeat
	// interval of an idle stream (0: DefaultHeartbeat).
	Broker       realtime.Broker
	SSEHeartbeat time.Duration
	Covers       string // covers directory
	Version      string
	Log          *slog.Logger
}

type ctxKey int

const userKey ctxKey = 1

func userFrom(ctx context.Context) *store.User {
	u, _ := ctx.Value(userKey).(*store.User)
	return u
}

// Security requirement names.
var (
	secUser  = []map[string][]string{{"session": {}}, {"bearer": {}}}
	secAdmin = []map[string][]string{{"session": {"admin"}}, {"bearer": {"admin"}}}
)

// Config returns the huma configuration shared by the server and the
// `openapi` export command.
func Config(version string) huma.Config {
	cfg := huma.DefaultConfig("青简 Qingjian API", version)
	cfg.Info.Description = "Self-hosted reader server. Authenticate with the `qj_session` cookie (set by /api/setup and /api/auth/login) or an `Authorization: Bearer <token>` header."
	cfg.Info.License = &huma.License{Name: "GPL-3.0-only", URL: "https://www.gnu.org/licenses/gpl-3.0.html"}
	cfg.OpenAPIPath = "/api/openapi"
	cfg.DocsPath = "/api/docs"
	cfg.SchemasPath = "/api/schemas"
	cfg.Servers = nil
	cfg.Components.SecuritySchemes = map[string]*huma.SecurityScheme{
		"session": {Type: "apiKey", In: "cookie", Name: SessionCookie},
		"bearer":  {Type: "http", Scheme: "bearer"},
	}
	return cfg
}

// Register mounts all operations on r and returns the huma API.
func Register(r chi.Router, d *Deps) huma.API {
	a := humachi.New(r, Config(d.Version))
	a.UseMiddleware(authMiddleware(a, d))
	if d.Broker == nil {
		d.Broker = realtime.NewHub()
	}
	h := &handlers{d: d}
	h.registerSystem(a)
	h.registerAuth(a)
	h.registerLibraries(a)
	h.registerBooks(a)
	h.registerUploads(a)
	h.registerReading(a)
	h.registerNotes(a)
	h.registerShelf(a)
	h.registerAI(a)
	h.registerTTS(a)
	h.registerSync(a, r)
	return a
}

type handlers struct{ d *Deps }

func tokenFrom(ctx huma.Context) string {
	if v := ctx.Header("Authorization"); strings.HasPrefix(v, "Bearer ") {
		return strings.TrimSpace(strings.TrimPrefix(v, "Bearer "))
	}
	if c, err := huma.ReadCookie(ctx, SessionCookie); err == nil {
		return c.Value
	}
	return ""
}

func authMiddleware(a huma.API, d *Deps) func(huma.Context, func(huma.Context)) {
	return func(ctx huma.Context, next func(huma.Context)) {
		op := ctx.Operation()
		if len(op.Security) == 0 {
			next(ctx)
			return
		}
		u, err := d.Auth.Authenticate(ctx.Context(), tokenFrom(ctx))
		if err != nil {
			if !errors.Is(err, auth.ErrUnauthenticated) {
				d.Log.Error("auth", "err", err)
			}
			_ = huma.WriteErr(a, ctx, http.StatusUnauthorized, "请先登录")
			return
		}
		for _, req := range op.Security {
			for _, scopes := range req {
				for _, s := range scopes {
					if s == "admin" && u.Role != "admin" {
						_ = huma.WriteErr(a, ctx, http.StatusForbidden, "需要管理员权限")
						return
					}
				}
			}
		}
		next(huma.WithValue(ctx, userKey, u))
	}
}

func internal(d *Deps, err error) error {
	d.Log.Error("api", "err", err)
	return huma.Error500InternalServerError("服务器内部错误")
}

func storeErr(d *Deps, err error, what string) error {
	switch {
	case errors.Is(err, store.ErrNotFound):
		return huma.Error404NotFound(what + "不存在")
	case errors.Is(err, store.ErrConflict):
		return huma.Error409Conflict(what + "已存在")
	default:
		return internal(d, err)
	}
}

// --- system ---

// HealthOutput reports liveness.
type HealthOutput struct {
	Body struct {
		Status  string `json:"status" example:"ok"`
		Version string `json:"version"`
	}
}

// SetupStatusOutput tells the client whether to show the first-run wizard.
type SetupStatusOutput struct {
	Body struct {
		NeedsSetup bool   `json:"needsSetup" doc:"True until the first admin account is created"`
		MultiUser  bool   `json:"multiUser" doc:"False in the default single-user mode"`
		Version    string `json:"version"`
	}
}

func (h *handlers) registerSystem(a huma.API) {
	huma.Register(a, huma.Operation{OperationID: "health", Method: http.MethodGet, Path: "/api/health",
		Summary: "Liveness probe", Tags: []string{"system"}},
		func(ctx context.Context, _ *struct{}) (*HealthOutput, error) {
			out := &HealthOutput{}
			out.Body.Status, out.Body.Version = "ok", h.d.Version
			return out, nil
		})
	huma.Register(a, huma.Operation{OperationID: "getSetupStatus", Method: http.MethodGet, Path: "/api/setup",
		Summary: "First-run status", Tags: []string{"auth"}},
		func(ctx context.Context, _ *struct{}) (*SetupStatusOutput, error) {
			need, err := h.d.Auth.NeedsSetup(ctx)
			if err != nil {
				return nil, internal(h.d, err)
			}
			out := &SetupStatusOutput{}
			out.Body.NeedsSetup, out.Body.MultiUser, out.Body.Version = need, h.d.Config.MultiUser, h.d.Version
			return out, nil
		})
}
