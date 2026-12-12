// Package hlc is the hybrid logical clock that stamps every synced record
// (技术方案 §8). A timestamp is one int64 in unix milliseconds: the wall
// clock, except that it never goes backwards and is always later than every
// timestamp this clock has seen. The logical counter of a classic HLC is
// folded into the milliseconds (a burst of writes in one millisecond, or a
// remote timestamp ahead of the wall clock, moves the clock forward by one
// millisecond per event), so stored values stay readable as times and the
// columns, the API and the clients keep their unix-ms meaning.
//
// Last writer wins compares these values; equal values keep what is stored.
package hlc

import (
	"sync"
	"time"
)

// MaxDrift is how far ahead of the wall clock an observed timestamp may pull
// this clock. A client whose clock is further ahead is not followed (its
// write is still compared as sent, but the server's own stamps do not jump).
const MaxDrift = 5 * time.Minute

// Clock is safe for concurrent use. The zero value uses the wall clock.
type Clock struct {
	mu   sync.Mutex
	last int64
	wall func() int64
}

// New returns a clock on wall (nil: time.Now in unix ms).
func New(wall func() int64) *Clock { return &Clock{wall: wall} }

func (c *Clock) now() int64 {
	if c.wall != nil {
		return c.wall()
	}
	return time.Now().UnixMilli()
}

// Now returns a timestamp later than every one returned or observed before.
func (c *Clock) Now() int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	w := c.now()
	if w > c.last {
		c.last = w
	} else {
		c.last++
	}
	return c.last
}

// Observe moves the clock past a timestamp received from another device, so
// the next Now() orders after it. Timestamps beyond MaxDrift are ignored.
func (c *Clock) Observe(ts int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if ts > c.now()+MaxDrift.Milliseconds() {
		return
	}
	if ts > c.last {
		c.last = ts
	}
}

// Last is the latest timestamp handed out or observed.
func (c *Clock) Last() int64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.last
}
