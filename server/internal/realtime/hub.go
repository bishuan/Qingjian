// Package realtime fans sync notifications out to the open event streams
// (GET /api/sync/events, 技术方案 §8). It only says "there is a newer
// cursor": clients then pull. The hub is in-process; a deployment with several
// server processes would put a Broker (Redis pub/sub, PostgreSQL
// LISTEN/NOTIFY) behind the same interface.
package realtime

import "sync"

// Broker is what the API needs from a notification fan-out.
type Broker interface {
	// Publish says the user's sync cursor moved to seq ('' : every user).
	Publish(userID string, seq int64)
	// Subscribe returns a channel that receives the latest cursor whenever
	// it moves, and a cancel func that closes the subscription.
	Subscribe(userID string) (<-chan int64, func())
}

// Hub is the in-process Broker. Each subscription is a one-slot channel that
// keeps only the newest cursor, so a slow client never blocks a writer and
// a burst of writes becomes one notification.
type Hub struct {
	mu   sync.Mutex
	subs map[string]map[*sub]struct{}
}

type sub struct{ ch chan int64 }

// NewHub returns an empty hub.
func NewHub() *Hub { return &Hub{subs: map[string]map[*sub]struct{}{}} }

var _ Broker = (*Hub)(nil)

// Publish implements Broker.
func (h *Hub) Publish(userID string, seq int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if userID == "" {
		for _, set := range h.subs {
			for s := range set {
				offer(s.ch, seq)
			}
		}
		return
	}
	for s := range h.subs[userID] {
		offer(s.ch, seq)
	}
}

// offer replaces whatever is waiting in the slot with the newer cursor.
func offer(ch chan int64, seq int64) {
	for {
		select {
		case ch <- seq:
			return
		default:
		}
		select {
		case old := <-ch:
			if old > seq {
				seq = old
			}
		default:
		}
	}
}

// Subscribe implements Broker.
func (h *Hub) Subscribe(userID string) (<-chan int64, func()) {
	s := &sub{ch: make(chan int64, 1)}
	h.mu.Lock()
	if h.subs[userID] == nil {
		h.subs[userID] = map[*sub]struct{}{}
	}
	h.subs[userID][s] = struct{}{}
	h.mu.Unlock()
	var once sync.Once
	return s.ch, func() {
		once.Do(func() {
			h.mu.Lock()
			defer h.mu.Unlock()
			delete(h.subs[userID], s)
			if len(h.subs[userID]) == 0 {
				delete(h.subs, userID)
			}
		})
	}
}

// Count is the number of open subscriptions of a user (for tests and metrics).
func (h *Hub) Count(userID string) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.subs[userID])
}
