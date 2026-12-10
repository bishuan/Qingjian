package ai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// fakeOpenAI streams answers like an OpenAI-compatible server. The API key
// chooses the behaviour: sk-ok streams, sk-bad is 401, sk-quota is 429
// insufficient_quota, sk-rate is 429 rate limit, sk-json answers without
// streaming, sk-midstream sends an error event mid-stream, sk-stall stops
// sending.
func fakeOpenAI(t *testing.T) (*httptest.Server, *atomic.Value) {
	t.Helper()
	var last atomic.Value
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" || r.Method != http.MethodPost {
			http.Error(w, `{"error":{"message":"no such route"}}`, http.StatusNotFound)
			return
		}
		var body struct {
			Model    string    `json:"model"`
			Messages []Message `json:"messages"`
			Stream   bool      `json:"stream"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		last.Store(body.Messages)
		key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		switch key {
		case "sk-bad":
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":{"message":"Incorrect API key provided","code":"invalid_api_key"}}`))
			return
		case "sk-quota":
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"message":"You exceeded your current quota","type":"insufficient_quota"}}`))
			return
		case "sk-rate":
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"message":"Rate limit reached","type":"requests"}}`))
			return
		case "sk-json":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"整段回答"}}]}`))
			return
		}
		if !body.Stream {
			t.Errorf("stream not requested")
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fl := w.(http.Flusher)
		send := func(s string) {
			_, _ = fmt.Fprintf(w, "data: %s\n\n", s)
			fl.Flush()
		}
		send(`{"choices":[{"delta":{"role":"assistant"}}]}`)
		for _, part := range []string{"这段", "话的", "意思"} {
			b, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]string{"content": part}}}})
			send(string(b))
			if key == "sk-midstream" {
				send(`{"error":{"message":"quota exceeded mid-stream","code":"insufficient_quota"}}`)
				return
			}
			if key == "sk-stall" {
				time.Sleep(2 * time.Second)
				return
			}
		}
		_, _ = fmt.Fprint(w, ": keep-alive\r\n\r\n")
		send("[DONE]")
		send(`{"choices":[{"delta":{"content":"after done"}}]}`)
	}))
	t.Cleanup(srv.Close)
	return srv, &last
}

func kindOf(t *testing.T, err error) string {
	t.Helper()
	var e *Error
	if !errors.As(err, &e) {
		t.Fatalf("not an *Error: %v", err)
	}
	return e.Kind
}

func TestStream(t *testing.T) {
	srv, last := fakeOpenAI(t)
	c := NewClient()
	var parts []string
	got, err := c.Stream(context.Background(), Provider{BaseURL: srv.URL + "/v1/", Model: "m", APIKey: "sk-ok"},
		[]Message{{Role: "system", Content: "s"}, {Role: "user", Content: "解释这段"}}, 0,
		func(s string) error { parts = append(parts, s); return nil })
	if err != nil || got != "这段话的意思" || strings.Join(parts, "|") != "这段|话的|意思" {
		t.Fatalf("got %q %v %v", got, parts, err)
	}
	if m := last.Load().([]Message); len(m) != 2 || m[1].Content != "解释这段" {
		t.Fatalf("messages %v", m)
	}
	// A whole JSON answer (stream ignored) and a pasted /chat/completions URL.
	got, err = c.Stream(context.Background(), Provider{BaseURL: srv.URL + "/v1/chat/completions", Model: "m", APIKey: "sk-json"}, nil, 0, nil)
	if err != nil || got != "整段回答" {
		t.Fatalf("json %q %v", got, err)
	}
}

func TestStreamErrors(t *testing.T) {
	srv, _ := fakeOpenAI(t)
	c := NewClient()
	p := func(key string) Provider { return Provider{BaseURL: srv.URL + "/v1", Model: "m", APIKey: key} }
	for key, want := range map[string]string{
		"sk-bad":       KindKey,
		"sk-quota":     KindQuota,
		"sk-rate":      KindRate,
		"sk-midstream": KindQuota,
	} {
		_, err := c.Stream(context.Background(), p(key), nil, 0, nil)
		if k := kindOf(t, err); k != want {
			t.Errorf("%s: %s want %s (%v)", key, k, want, err)
		}
	}
	_, err := c.Stream(context.Background(), p("sk-bad"), nil, 0, nil)
	var e *Error
	if errors.As(err, &e); e.Status != 401 || e.Message != "Incorrect API key provided" {
		t.Fatalf("detail %+v", e)
	}
	// Wrong path: model / URL not found.
	_, err = c.Stream(context.Background(), Provider{BaseURL: srv.URL, Model: "m", APIKey: "sk-ok"}, nil, 0, nil)
	if k := kindOf(t, err); k != KindModel {
		t.Fatalf("404: %s", k)
	}
	// Nothing listening: network.
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	addr := ln.Addr().String()
	_ = ln.Close()
	_, err = c.Stream(context.Background(), Provider{BaseURL: "http://" + addr, Model: "m", APIKey: "sk-ok"}, nil, 0, nil)
	if k := kindOf(t, err); k != KindNetwork {
		t.Fatalf("refused: %s %v", k, err)
	}
	// Not configured.
	_, err = c.Stream(context.Background(), Provider{BaseURL: srv.URL, Model: "m"}, nil, 0, nil)
	if k := kindOf(t, err); k != KindNotConfigured {
		t.Fatalf("no key: %s", k)
	}
	// A stalled stream is a timeout.
	slow := NewClient()
	slow.Idle = 200 * time.Millisecond
	_, err = slow.Stream(context.Background(), p("sk-stall"), nil, 0, nil)
	if k := kindOf(t, err); k != KindTimeout {
		t.Fatalf("stall: %s %v", k, err)
	}
	// The caller going away is not reported as an AI error.
	ctx, cancel := context.WithCancel(context.Background())
	_, err = c.Stream(ctx, p("sk-ok"), nil, 0, func(string) error { cancel(); return ctx.Err() })
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("cancel: %v", err)
	}
}

func TestTest(t *testing.T) {
	srv, _ := fakeOpenAI(t)
	c := NewClient()
	if _, err := c.Test(context.Background(), Provider{BaseURL: srv.URL + "/v1", Model: "m", APIKey: "sk-ok"}); err != nil {
		t.Fatal(err)
	}
	_, err := c.Test(context.Background(), Provider{BaseURL: srv.URL + "/v1", Model: "m", APIKey: "sk-bad"})
	if kindOf(t, err) != KindKey {
		t.Fatal(err)
	}
}

func TestClassify(t *testing.T) {
	for _, c := range []struct {
		status int
		body   string
		want   string
	}{
		{401, "", KindKey}, {403, "", KindKey}, {402, "", KindQuota},
		{429, `{"error":{"code":"insufficient_quota"}}`, KindQuota}, {429, `{"error":{"code":"rate_limit_exceeded"}}`, KindRate},
		{429, `{"error":{"message":"余额不足"}}`, KindQuota}, {404, "", KindModel}, {504, "", KindTimeout},
		{500, "", KindServer}, {400, `{"error":{"message":"model not found"}}`, KindModel}, {418, "", KindUnknown},
	} {
		if got := Classify(c.status, c.body); got != c.want {
			t.Errorf("%d %s: %s want %s", c.status, c.body, got, c.want)
		}
	}
}

func TestNormalizeBaseURL(t *testing.T) {
	for in, want := range map[string]string{
		" https://api.openai.com/v1/ ":              "https://api.openai.com/v1",
		"https://api.deepseek.com/chat/completions": "https://api.deepseek.com",
		"10.0.2.2:18181":                            "http://10.0.2.2:18181",
		"localhost:11434/v1":                        "http://localhost:11434/v1",
		"api.example.com/v1?x=1":                    "https://api.example.com/v1",
		"ftp://x":                                   "",
		"":                                          "",
		"https://user:pass@example.com/v1":          "",
		"10。0。2。2：18181":                            "http://10.0.2.2:18181",
		"ｈｔｔｐｓ：／／api.example.com／v1": "https://api.example.com/v1",
	} {
		if got := NormalizeBaseURL(in); got != want {
			t.Errorf("%q: %q want %q", in, got, want)
		}
	}
}

func TestLimiter(t *testing.T) {
	l := NewLimiter(60, 3)
	now := time.Unix(1000, 0)
	l.now = func() time.Time { return now }
	for i := 0; i < 3; i++ {
		if !l.Allow("u") {
			t.Fatalf("burst %d refused", i)
		}
	}
	if l.Allow("u") {
		t.Fatal("4th allowed")
	}
	if !l.Allow("other") {
		t.Fatal("users share a bucket")
	}
	now = now.Add(time.Second) // one token per second
	if !l.Allow("u") || l.Allow("u") {
		t.Fatal("refill")
	}
}
