package local

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/bishuan/Qingjian/apps/desktop/internal/update"
	"github.com/bishuan/Qingjian/server/pkg/syncclient"
)

// The rest of /desktop/api: preferences, the update notice and connection
// mode. Same protection as the whole server (this launch's secret cookie,
// loopback Host only).

// UpdateInfo answers GET /desktop/api/update.
type UpdateInfo struct {
	Enabled bool `json:"enabled"`
	// Last is the last check (nil: none yet).
	Last *update.Result `json:"last"`
	// Notice: show the notice (a newer release the user has not dismissed).
	Notice bool `json:"notice"`
}

func (s *Server) updateInfo() UpdateInfo {
	p := s.app.Prefs.Get()
	u := UpdateInfo{Enabled: p.CheckUpdates, Last: s.app.Updates.Last()}
	u.Notice = u.Last != nil && u.Last.Newer && u.Last.Latest != p.DismissedUpdate
	return u
}

// ConnectInput is POST /desktop/api/sync/connect.
type ConnectInput struct {
	Server   string `json:"server"`
	Name     string `json:"name"`
	Password string `json:"password"`
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 64<<10)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "bad JSON: " + err.Error()})
		return false
	}
	return true
}

func (s *Server) moreAPI(w http.ResponseWriter, r *http.Request) {
	post := r.Method == http.MethodPost || r.Method == http.MethodPut
	if r.Method != http.MethodGet && !post {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return
	}
	switch r.URL.Path {
	case "/desktop/api/prefs":
		if post {
			var p PrefsPatch
			if !readJSON(w, r, &p) {
				return
			}
			before := s.app.Prefs.Get()
			after, err := s.app.Prefs.Update(p)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
				return
			}
			if after.CheckUpdates && !before.CheckUpdates && s.app.Updates.Last() == nil {
				s.app.CheckUpdatesLater(context.WithoutCancel(r.Context()), 0)
			}
			if (after.AutoDownload && !before.AutoDownload) || (after.AutoUpload && !before.AutoUpload) {
				s.app.Sync.AutoNow()
			}
		}
		writeJSON(w, http.StatusOK, s.app.Prefs.Get())

	case "/desktop/api/update":
		writeJSON(w, http.StatusOK, s.updateInfo())
	case "/desktop/api/update/check":
		if !post {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST only"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		s.app.Updates.Check(ctx)
		writeJSON(w, http.StatusOK, s.updateInfo())

	case "/desktop/api/open-url":
		var in struct {
			URL string `json:"url"`
		}
		if !post {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST only"})
			return
		}
		if !readJSON(w, r, &in) {
			return
		}
		if !update.SafeURL(in.URL) {
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "only release pages open from here"})
			return
		}
		if s.native == nil {
			writeJSON(w, http.StatusNotImplemented, map[string]string{"error": "no system browser in headless mode"})
			return
		}
		if err := s.native.OpenURL(in.URL); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		w.WriteHeader(http.StatusNoContent)

	case "/desktop/api/sync":
		writeJSON(w, http.StatusOK, s.app.Sync.Status())
	case "/desktop/api/sync/connect":
		var in ConnectInput
		if !post {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST only"})
			return
		}
		if !readJSON(w, r, &in) {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		st, err := s.app.Sync.Connect(ctx, in.Server, in.Name, in.Password)
		if err != nil {
			status := http.StatusBadGateway
			var he *syncclient.HTTPError
			if errors.As(err, &he) && he.Status >= 400 && he.Status < 500 {
				status = http.StatusBadRequest // a wrong password must not look like this window's own sign-out
			}
			writeJSON(w, status, map[string]any{"error": err.Error(), "status": st})
			return
		}
		writeJSON(w, http.StatusOK, st)
	case "/desktop/api/sync/disconnect":
		if !post {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST only"})
			return
		}
		if err := s.app.Sync.Disconnect(r.Context()); err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]any{"error": err.Error(), "status": s.app.Sync.Status()})
			return
		}
		writeJSON(w, http.StatusOK, s.app.Sync.Status())
	case "/desktop/api/sync/books":
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		v, err := s.app.Sync.Books(ctx)
		if err != nil {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusOK, v)
	case "/desktop/api/sync/transfers":
		writeJSON(w, http.StatusOK, map[string]any{"transfers": s.app.Sync.Transfers()})
	case "/desktop/api/sync/download", "/desktop/api/sync/upload":
		var in struct {
			ID string `json:"id"`
		}
		if !post {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST only"})
			return
		}
		if !readJSON(w, r, &in) {
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
		defer cancel()
		start := s.app.Sync.StartDownload
		if r.URL.Path == "/desktop/api/sync/upload" {
			start = s.app.Sync.StartUpload
		}
		t, err := start(ctx, in.ID)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, http.StatusAccepted, t)
	case "/desktop/api/sync/now":
		if !post {
			writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "POST only"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Minute)
		defer cancel()
		st, err := s.app.Sync.SyncNow(ctx)
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error(), "status": st})
			return
		}
		writeJSON(w, http.StatusOK, st)
	default:
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
	}
}
