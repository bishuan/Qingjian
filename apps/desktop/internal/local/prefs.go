package local

import (
	"path/filepath"
	"sync"

	"github.com/bishuan/Qingjian/apps/desktop/internal/store"
)

// Prefs are the desktop app's own settings (desktop.json in the data
// directory); everything else lives in the library like on the server.
type Prefs struct {
	// CloseToTray: closing the window hides it to the system tray (only
	// when there is a tray). Off by default: closing quits.
	CloseToTray bool `json:"closeToTray"`
	// CheckUpdates: ask GitHub for a newer release at startup. On by default.
	CheckUpdates bool `json:"checkUpdates"`
	// DismissedUpdate is the release whose notice the user closed.
	DismissedUpdate string `json:"dismissedUpdate,omitempty"`
	// AutoDownload: in connection mode, download books that are only on the
	// server into the local library. Off by default.
	AutoDownload bool `json:"autoDownload"`
	// AutoUpload: in connection mode, upload books that are only here to the
	// server. Off by default.
	AutoUpload bool `json:"autoUpload"`
}

// PrefsPatch changes some preferences (PUT /desktop/api/prefs).
type PrefsPatch struct {
	CloseToTray     *bool   `json:"closeToTray,omitempty"`
	CheckUpdates    *bool   `json:"checkUpdates,omitempty"`
	DismissedUpdate *string `json:"dismissedUpdate,omitempty"`
	AutoDownload    *bool   `json:"autoDownload,omitempty"`
	AutoUpload      *bool   `json:"autoUpload,omitempty"`
}

// PrefsStore loads and saves Prefs.
type PrefsStore struct {
	path string
	mu   sync.Mutex
	p    Prefs
}

func openPrefs(dir string) (*PrefsStore, error) {
	s := &PrefsStore{path: filepath.Join(dir, "desktop.json"), p: Prefs{CheckUpdates: true}}
	if err := store.Load(s.path, &s.p); err != nil {
		return s, err
	}
	return s, nil
}

// Get returns the current preferences.
func (s *PrefsStore) Get() Prefs {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.p
}

// Update applies a patch and saves.
func (s *PrefsStore) Update(p PrefsPatch) (Prefs, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := s.p
	if p.CloseToTray != nil {
		n.CloseToTray = *p.CloseToTray
	}
	if p.CheckUpdates != nil {
		n.CheckUpdates = *p.CheckUpdates
	}
	if p.DismissedUpdate != nil {
		n.DismissedUpdate = *p.DismissedUpdate
	}
	if p.AutoDownload != nil {
		n.AutoDownload = *p.AutoDownload
	}
	if p.AutoUpload != nil {
		n.AutoUpload = *p.AutoUpload
	}
	if err := store.Save(s.path, n); err != nil {
		return s.p, err
	}
	s.p = n
	return n, nil
}
