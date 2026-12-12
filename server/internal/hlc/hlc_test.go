package hlc

import (
	"sync"
	"testing"
)

func TestMonotonicWithoutWallProgress(t *testing.T) {
	c := New(func() int64 { return 1000 })
	a, b, d := c.Now(), c.Now(), c.Now()
	if a != 1000 || b != 1001 || d != 1002 {
		t.Fatalf("got %d %d %d", a, b, d)
	}
}

func TestWallClockBackwards(t *testing.T) {
	wall := int64(5000)
	c := New(func() int64 { return wall })
	first := c.Now()
	wall = 4000 // NTP stepped the clock back
	if got := c.Now(); got <= first {
		t.Fatalf("went backwards: %d after %d", got, first)
	}
}

func TestObserveOrdersAfterRemote(t *testing.T) {
	c := New(func() int64 { return 1000 })
	c.Observe(1500) // a device slightly ahead
	if got := c.Now(); got != 1501 {
		t.Fatalf("Now after Observe(1500) = %d", got)
	}
	c.Observe(1200) // older: no effect
	if got := c.Now(); got != 1502 {
		t.Fatalf("Now = %d", got)
	}
}

func TestObserveIgnoresFarFuture(t *testing.T) {
	c := New(func() int64 { return 1000 })
	c.Observe(1000 + MaxDrift.Milliseconds() + 1)
	if got := c.Now(); got != 1000 {
		t.Fatalf("a skewed device pulled the clock to %d", got)
	}
}

func TestConcurrentUnique(t *testing.T) {
	c := New(func() int64 { return 42 })
	var mu sync.Mutex
	seen := map[int64]bool{}
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			v := c.Now()
			mu.Lock()
			defer mu.Unlock()
			if seen[v] {
				t.Errorf("duplicate %d", v)
			}
			seen[v] = true
		}()
	}
	wg.Wait()
}
