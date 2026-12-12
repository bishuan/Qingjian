package realtime

import (
	"testing"
	"time"
)

func recv(t *testing.T, ch <-chan int64) int64 {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(time.Second):
		t.Fatal("no notification")
		return 0
	}
}

func none(t *testing.T, ch <-chan int64) {
	t.Helper()
	select {
	case v := <-ch:
		t.Fatalf("unexpected notification %d", v)
	case <-time.After(20 * time.Millisecond):
	}
}

func TestFanOutPerUser(t *testing.T) {
	h := NewHub()
	a1, c1 := h.Subscribe("alice")
	a2, c2 := h.Subscribe("alice") // phone and browser
	b, c3 := h.Subscribe("bob")
	defer c1()
	defer c2()
	defer c3()
	if h.Count("alice") != 2 {
		t.Fatalf("count %d", h.Count("alice"))
	}
	h.Publish("alice", 7)
	if recv(t, a1) != 7 || recv(t, a2) != 7 {
		t.Fatal("both of alice's connections hear it")
	}
	none(t, b)
	h.Publish("", 9) // a shared change (a book added)
	if recv(t, a1) != 9 || recv(t, a2) != 9 || recv(t, b) != 9 {
		t.Fatal("everyone hears a shared change")
	}
}

func TestCoalescesToNewest(t *testing.T) {
	h := NewHub()
	ch, cancel := h.Subscribe("u")
	defer cancel()
	for i := int64(1); i <= 100; i++ {
		h.Publish("u", i)
	}
	if got := recv(t, ch); got != 100 {
		t.Fatalf("got %d, want the newest cursor", got)
	}
	none(t, ch)
}

func TestCancel(t *testing.T) {
	h := NewHub()
	ch, cancel := h.Subscribe("u")
	cancel()
	cancel() // idempotent
	h.Publish("u", 1)
	none(t, ch)
	if h.Count("u") != 0 {
		t.Fatal("subscription left behind")
	}
}
