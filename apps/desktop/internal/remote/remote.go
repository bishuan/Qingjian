// Package remote is the desktop app's optional connection mode: the local
// library (always primary, always usable offline) replicates to a Qingjian
// sync server with the protocol the Android app uses (技术方案 §8): changes
// pushed and pulled by cursor, last writer wins on the hybrid logical clock,
// and a Server-Sent Events stream that says when to pull. The protocol work
// is syncclient's; this package keeps the connection, its credentials and
// its state, and runs it live while the app is open. Disconnecting stops
// it and forgets the server; nothing local is deleted.
package remote

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"path/filepath"
	"sync"
	"time"

	"github.com/bishuan/Qingjian/apps/desktop/internal/credentials"
	"github.com/bishuan/Qingjian/apps/desktop/internal/store"
	"github.com/bishuan/Qingjian/server/pkg/engine"
	"github.com/bishuan/Qingjian/server/pkg/syncclient"
)

// Delays before a sync (as in the Android app): after a remote change, after
// a local one, and a safety sync while connected in case a notice was lost.
const (
	DelayRemote = 300 * time.Millisecond
	DelayLocal  = 1500 * time.Millisecond
	SafetyEvery = 5 * time.Minute
)

const tokenName = "sync-token"

// Connection is what the data directory remembers about the server (no secrets).
type Connection struct {
	Server   string `json:"server"`
	User     string `json:"user"`
	UserID   string `json:"userId"`
	DeviceID string `json:"deviceId"`
	Since    int64  `json:"since"`
}

// Live states of the connection.
const (
	StateOff          = "off"          // not connected
	StateConnecting   = "connecting"   // opening the event stream
	StateConnected    = "connected"    // live
	StateOffline      = "offline"      // server unreachable, retrying
	StateUnauthorized = "unauthorized" // the session ended: sign in again
)

// Status is GET /desktop/api/sync.
type Status struct {
	Connected  bool               `json:"connected"`
	Server     string             `json:"server,omitempty"`
	User       string             `json:"user,omitempty"`
	State      string             `json:"state"`
	Running    bool               `json:"running"`
	LastSyncAt int64              `json:"lastSyncAt,omitempty"`
	LastResult *syncclient.Result `json:"lastResult,omitempty"`
	Error      string             `json:"error,omitempty"`
	// Credentials says where the session token is kept: keyring or file.
	Credentials string `json:"credentials"`
}

// Manager owns the connection of one data directory.
type Manager struct {
	dir     string
	engine  *engine.Engine
	local   *syncclient.Client
	secrets credentials.Store
	log     *slog.Logger
	http    *http.Client
	version string

	mu      sync.Mutex
	conn    *Connection
	token   string
	state   string
	running bool
	lastAt  int64
	last    *syncclient.Result
	errMsg  string
	live    *live
	runMu   sync.Mutex // one replication at a time
	tr      transfers  // book files on their way (transfer.go)
}

// New loads the connection of dir and, when there is one, starts it live.
// localToken is the local session (the engine's API as the local user).
func New(dir string, e *engine.Engine, localToken, version string, secrets credentials.Store, log *slog.Logger) *Manager {
	m := &Manager{dir: dir, engine: e, secrets: secrets, log: log, version: version, state: StateOff,
		local: &syncclient.Client{Base: "http://desktop.local", Token: localToken, HTTP: syncclient.InProcess(e.Handler())},
		http:  &http.Client{Transport: http.DefaultTransport}}
	var c Connection
	if err := store.Load(m.connPath(), &c); err != nil {
		log.Warn("sync: read connection", "err", err)
	}
	if c.Server == "" {
		return m
	}
	tok, err := secrets.Get(tokenName)
	if err != nil {
		log.Warn("sync: session token unavailable; sign in again", "err", err)
		m.conn, m.state, m.errMsg = &c, StateUnauthorized, "sign-in needed"
		return m
	}
	m.conn, m.token = &c, tok
	m.startLive()
	return m
}

func (m *Manager) connPath() string  { return filepath.Join(m.dir, "sync.json") }
func (m *Manager) statePath() string { return filepath.Join(m.dir, "sync-state.json") }

func (m *Manager) remote() *syncclient.Client {
	return &syncclient.Client{Base: m.conn.Server, Token: m.token, HTTP: m.http, UserAgent: "qingjian-desktop/" + m.version}
}

// Status reports the connection.
func (m *Manager) Status() Status {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := Status{State: m.state, Running: m.running, LastSyncAt: m.lastAt, LastResult: m.last, Error: m.errMsg,
		Credentials: m.secrets.Backend()}
	if m.conn != nil {
		s.Connected, s.Server, s.User = true, m.conn.Server, m.conn.User
	}
	return s
}

// ErrNoSyncAPI: the server is a Qingjian server without the sync API.
var ErrNoSyncAPI = errors.New("这个服务器的版本太旧，没有同步接口：请先升级服务器")

// Connect signs in to server and starts syncing the local library with it.
// Reconnecting to the same server and account keeps the sync state.
func (m *Manager) Connect(ctx context.Context, server, name, password string) (Status, error) {
	base, err := syncclient.NormalizeBase(server)
	if err != nil {
		return m.Status(), err
	}
	c := &syncclient.Client{Base: base, HTTP: m.http, UserAgent: "qingjian-desktop/" + m.version}
	if _, err := c.Probe(ctx); err != nil {
		return m.Status(), fmt.Errorf("连接不到青简服务器 %s：%w", base, err)
	}
	u, err := c.Login(ctx, name, password)
	if err != nil {
		return m.Status(), err
	}
	if _, err := c.Pull(ctx, 0, false); err != nil {
		_ = c.Logout(ctx)
		if errors.Is(err, syncclient.ErrNoSyncAPI) {
			return m.Status(), ErrNoSyncAPI
		}
		return m.Status(), err
	}
	if err := m.secrets.Set(tokenName, c.Token); err != nil {
		_ = c.Logout(ctx)
		return m.Status(), fmt.Errorf("保存登录凭据失败：%w", err)
	}

	m.stopLive()
	m.runMu.Lock()
	defer m.runMu.Unlock()
	m.mu.Lock()
	prev := m.conn
	conn := &Connection{Server: base, User: u.Name, UserID: u.ID, DeviceID: newID(), Since: time.Now().UnixMilli()}
	if prev != nil && prev.Server == base && prev.UserID == u.ID {
		conn.DeviceID, conn.Since = prev.DeviceID, prev.Since
	} else if err := store.Remove(m.statePath()); err != nil {
		m.mu.Unlock()
		return m.Status(), err
	}
	m.conn, m.token, m.errMsg, m.last, m.lastAt = conn, c.Token, "", nil, 0
	m.mu.Unlock()
	if err := store.Save(m.connPath(), conn); err != nil {
		return m.Status(), err
	}
	m.log.Info("sync: connected", "server", base, "user", u.Name, "credentials", m.secrets.Backend())
	m.startLive()
	return m.Status(), nil
}

// Disconnect stops syncing, signs out of the server (best effort) and
// forgets it. The local library keeps everything.
func (m *Manager) Disconnect(ctx context.Context) error {
	m.stopLive()
	m.stopTransfers()
	m.runMu.Lock()
	defer m.runMu.Unlock()
	m.mu.Lock()
	conn, tok := m.conn, m.token
	m.conn, m.token, m.state, m.errMsg, m.last, m.lastAt = nil, "", StateOff, "", nil, 0
	m.mu.Unlock()
	if conn != nil && tok != "" {
		ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		_ = (&syncclient.Client{Base: conn.Server, Token: tok, HTTP: m.http}).Logout(ctx)
		cancel()
	}
	err := errors.Join(m.secrets.Delete(tokenName), store.Remove(m.connPath()), store.Remove(m.statePath()))
	m.log.Info("sync: disconnected; the local library is unchanged")
	return err
}

// SyncNow runs one replication and waits for it.
func (m *Manager) SyncNow(ctx context.Context) (Status, error) {
	err := m.run(ctx)
	return m.Status(), err
}

// Close stops the live connection and any transfer.
func (m *Manager) Close() {
	m.stopLive()
	m.stopTransfers()
}

func (m *Manager) setState(s string) {
	m.mu.Lock()
	m.state = s
	m.mu.Unlock()
}

// run replicates once (or waits for the run in progress, then runs).
func (m *Manager) run(ctx context.Context) error {
	m.runMu.Lock()
	defer m.runMu.Unlock()
	m.mu.Lock()
	if m.conn == nil {
		m.mu.Unlock()
		return errors.New("没有连接同步服务器")
	}
	if m.token == "" {
		m.mu.Unlock()
		return syncclient.ErrUnauthorized
	}
	remote, deviceID := m.remote(), m.conn.DeviceID
	m.running = true
	m.mu.Unlock()

	res, err := m.replicate(ctx, remote, deviceID)

	m.mu.Lock()
	defer m.mu.Unlock()
	m.running = false
	switch {
	case errors.Is(err, syncclient.ErrUnauthorized):
		m.state, m.errMsg = StateUnauthorized, "登录已失效，请重新连接"
	case err != nil:
		m.errMsg = err.Error()
	default:
		m.errMsg, m.lastAt = "", time.Now().UnixMilli()
		if res.Up+res.Down+res.Conflicts > 0 || m.last == nil {
			m.last = &res
		} else {
			m.last.Linked, m.last.Missing = res.Linked, res.Missing
		}
	}
	return err
}

func (m *Manager) replicate(ctx context.Context, remote *syncclient.Client, deviceID string) (syncclient.Result, error) {
	books, err := m.engine.LocalBooks(ctx)
	if err != nil {
		return syncclient.Result{}, err
	}
	hashes := make(map[string]string, len(books))
	for _, b := range books {
		hashes[b.ID] = b.Hash
	}
	var st syncclient.State
	if err := store.Load(m.statePath(), &st); err != nil {
		m.log.Warn("sync: state unreadable; starting over", "err", err)
		st = syncclient.State{}
	}
	res, err := syncclient.Replicate(ctx, m.local, remote, deviceID, hashes, &st)
	// Cursors only move past applied batches: the state is good either way.
	if serr := store.Save(m.statePath(), &st); serr != nil && err == nil {
		err = serr
	}
	if err != nil {
		m.log.Warn("sync: run failed", "err", err)
	} else if res.Up+res.Down > 0 {
		m.log.Info("sync: done", "up", res.Up, "down", res.Down, "conflicts", res.Conflicts, "linked", res.Linked)
	}
	return res, err
}

func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return "desktop-" + hex.EncodeToString(b)
}
