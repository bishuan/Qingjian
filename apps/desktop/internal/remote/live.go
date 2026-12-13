package remote

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/bishuan/Qingjian/server/pkg/syncclient"
)

// live is the running connection: the server's event stream, the local
// library's change notices, and a scheduler that coalesces them into runs.
type live struct {
	cancel context.CancelFunc
	wg     sync.WaitGroup

	mu    sync.Mutex
	timer *time.Timer
	due   time.Time
	kick  chan struct{}
}

// request asks for a run within d (an earlier request keeps its time).
func (l *live) request(d time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	at := time.Now().Add(d)
	if l.timer != nil && !l.due.IsZero() && !at.Before(l.due) {
		return
	}
	if l.timer != nil {
		l.timer.Stop()
	}
	l.due = at
	l.timer = time.AfterFunc(d, func() {
		l.mu.Lock()
		l.due = time.Time{}
		l.mu.Unlock()
		select {
		case l.kick <- struct{}{}:
		default:
		}
	})
}

func (m *Manager) startLive() {
	m.mu.Lock()
	if m.live != nil || m.conn == nil || m.token == "" {
		m.mu.Unlock()
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	l := &live{cancel: cancel, kick: make(chan struct{}, 1)}
	m.live = l
	m.state = StateConnecting
	remote := m.remote()
	m.mu.Unlock()

	l.wg.Add(3)
	go func() { defer l.wg.Done(); m.runner(ctx, l) }()
	go func() { defer l.wg.Done(); m.events(ctx, l, remote) }()
	go func() { defer l.wg.Done(); m.localChanges(ctx, l) }()
	l.request(0) // catch up at once
}

func (m *Manager) stopLive() {
	m.mu.Lock()
	l := m.live
	m.live = nil
	m.mu.Unlock()
	if l == nil {
		return
	}
	l.cancel()
	l.mu.Lock()
	if l.timer != nil {
		l.timer.Stop()
	}
	l.mu.Unlock()
	l.wg.Wait()
}

// runner runs a sync for every request and every SafetyEvery.
func (m *Manager) runner(ctx context.Context, l *live) {
	t := time.NewTicker(SafetyEvery)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		case <-l.kick:
		}
		err := m.run(ctx)
		if errors.Is(err, syncclient.ErrUnauthorized) {
			m.log.Warn("sync: the server ended the session; sign in again in Settings")
			l.cancel()
			return
		}
		if err == nil {
			if st := m.Status(); st.LastResult != nil && st.LastResult.BooksChanged {
				l.request(2 * time.Second) // a library changed: match books again
			}
			m.autoTransfers(ctx) // new books on either side, when the settings say so
		}
	}
}

// events keeps the server's event stream open, reconnecting with backoff.
func (m *Manager) events(ctx context.Context, l *live, remote *syncclient.Client) {
	backoff := time.Second
	for ctx.Err() == nil {
		opened := false
		err := remote.Events(ctx, 0, func(e syncclient.Event) {
			if !opened {
				opened = true
				backoff = time.Second
				m.setState(StateConnected)
			}
			l.request(DelayRemote) // hello after a (re)connect: catch up; changed: pull
		})
		if ctx.Err() != nil {
			return
		}
		if errors.Is(err, syncclient.ErrUnauthorized) {
			m.mu.Lock()
			m.state, m.errMsg = StateUnauthorized, "登录已失效，请重新连接"
			m.mu.Unlock()
			l.cancel()
			return
		}
		m.setState(StateOffline)
		if err != nil {
			m.log.Debug("sync: event stream", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		m.setState(StateConnecting)
		backoff = min(backoff*2, 30*time.Second)
	}
}

// localChanges asks for a sync after every write to the local library.
func (m *Manager) localChanges(ctx context.Context, l *live) {
	ch, cancel, err := m.engine.LocalChanges(ctx)
	if err != nil {
		m.log.Warn("sync: local change notices", "err", err)
		return
	}
	defer cancel()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ch:
			l.request(DelayLocal)
		}
	}
}
