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
	if _, api, err := c.Test(context.Background(), Provider{BaseURL: srv.URL + "/v1", Model: "m", APIKey: "sk-ok"}); err != nil || api != APIChat {
		t.Fatal(api, err)
	}
	_, _, err := c.Test(context.Background(), Provider{BaseURL: srv.URL + "/v1", Model: "m", APIKey: "sk-bad"})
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
		"https://api.xingchiapi.com/v1/responses":   "https://api.xingchiapi.com/v1",
		"10.0.2.2:18181":                            "http://10.0.2.2:18181",
		"localhost:11434/v1":                        "http://localhost:11434/v1",
		"api.example.com/v1?x=1":                    "https://api.example.com/v1",
		"ftp://x":                                   "",
		"":                                          "",
		"https://user:pass@example.com/v1":          "",
		"10。0。2。2：18181":                            "http://10.0.2.2:18181",
		"ｈｔｔｐｓ：／／api.example.com／v1":                "https://api.example.com/v1",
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

// chatDisabled is what a service that kept only the Responses API answers on
// /v1/chat/completions (reported by a user, 2026-12).
const chatDisabled = `{"error":{"message":"本站已停用 /v1/chat/completions 接口，请改用 /v1/responses（Responses API），或在客户端里把接口类型选为 Responses。","type":"invalid_request_error"}}`

// fakeResponsesOnly serves only POST /v1/responses; chat completions answers
// chatDisabled. Keys: sk-ok streams, sk-bad is 401, sk-quota is 429
// insufficient_quota, sk-failed sends response.failed, sk-json answers
// without streaming, sk-tiny streams no text (a reasoning model out of tokens).
func fakeResponsesOnly(t *testing.T) (*httptest.Server, *atomic.Value) {
	t.Helper()
	var last atomic.Value
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/chat/completions" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(chatDisabled))
			return
		}
		if r.URL.Path != "/v1/responses" || r.Method != http.MethodPost {
			http.NotFound(w, r)
			return
		}
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		last.Store(body)
		key := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		switch key {
		case "sk-bad":
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":{"message":"Incorrect API key provided"}}`))
			return
		case "sk-quota":
			w.WriteHeader(http.StatusTooManyRequests)
			_, _ = w.Write([]byte(`{"error":{"message":"You exceeded your current quota","type":"insufficient_quota"}}`))
			return
		case "sk-json":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"output":[{"type":"reasoning"},{"type":"message","content":[{"type":"output_text","text":"整段回答"}]}]}`))
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fl := w.(http.Flusher)
		send := func(typ string, v map[string]any) {
			v["type"] = typ
			b, _ := json.Marshal(v)
			_, _ = fmt.Fprintf(w, "event: %s\ndata: %s\n\n", typ, b)
			fl.Flush()
		}
		send("response.created", map[string]any{"response": map[string]any{"status": "in_progress"}})
		if key == "sk-failed" {
			send("response.failed", map[string]any{"response": map[string]any{"error": map[string]any{"code": "rate_limit_exceeded", "message": "Rate limit reached"}}})
			return
		}
		if key != "sk-tiny" {
			for _, part := range []string{"这段", "话的", "意思"} {
				send("response.output_text.delta", map[string]any{"delta": part})
			}
		}
		send("response.completed", map[string]any{"response": map[string]any{"status": "completed"}})
		send("response.output_text.delta", map[string]any{"delta": "after completed"})
	}))
	t.Cleanup(srv.Close)
	return srv, &last
}

func TestResponsesAPI(t *testing.T) {
	srv, last := fakeResponsesOnly(t)
	c := NewClient()
	p := func(key, api string) Provider {
		return Provider{BaseURL: srv.URL + "/v1", Model: "gpt-6.1-sol", APIKey: key, API: api}
	}
	msgs := []Message{{Role: "system", Content: "s"}, {Role: "user", Content: "q1"}, {Role: "assistant", Content: "a1"}, {Role: "user", Content: "q2"}}

	// Asked directly.
	var parts []string
	got, api, err := c.StreamAPI(context.Background(), p("sk-ok", APIResponses), msgs, 0, func(s string) error {
		parts = append(parts, s)
		return nil
	})
	if err != nil || got != "这段话的意思" || api != APIResponses || len(parts) != 3 {
		t.Fatalf("responses: %q %s %v %v", got, api, parts, err)
	}
	body := last.Load().(map[string]any)
	if body["instructions"] != "s" || body["stream"] != true || body["model"] != "gpt-6.1-sol" || len(body["input"].([]any)) != 3 {
		t.Fatalf("body %v", body)
	}
	if _, ok := body["messages"]; ok {
		t.Fatal("messages sent to /responses")
	}

	// Auto: chat completions says it is switched off, so /responses answers.
	got, api, err = c.StreamAPI(context.Background(), p("sk-ok", APIAuto), msgs, 0, nil)
	if err != nil || got != "这段话的意思" || api != APIResponses {
		t.Fatalf("auto: %q %s %v", got, api, err)
	}
	// Chat only: the error explains it.
	_, _, err = c.StreamAPI(context.Background(), p("sk-ok", APIChat), msgs, 0, nil)
	var e *Error
	if !errors.As(err, &e) || e.Status != 400 || !strings.Contains(e.Message, "Responses") {
		t.Fatalf("chat only: %v", err)
	}

	// Errors are classified the same on /responses, after the fallback too.
	for key, want := range map[string]string{"sk-bad": KindKey, "sk-quota": KindQuota, "sk-failed": KindRate} {
		for _, a := range []string{APIAuto, APIResponses} {
			if _, _, err := c.StreamAPI(context.Background(), p(key, a), msgs, 0, nil); kindOf(t, err) != want {
				t.Errorf("%s %s: %v want %s", key, a, err, want)
			}
		}
	}
	if got, _, err := c.StreamAPI(context.Background(), p("sk-json", APIAuto), msgs, 0, nil); err != nil || got != "整段回答" {
		t.Fatalf("json: %q %v", got, err)
	}
	if got, _, err := c.StreamAPI(context.Background(), p("sk-tiny", APIResponses), msgs, 0, nil); err != nil || got != "" {
		t.Fatalf("empty: %q %v", got, err)
	}

	// 测试连接 finds the protocol, with at least 16 output tokens, and an
	// empty answer still proves the endpoint works.
	if _, api, err := c.Test(context.Background(), p("sk-tiny", APIAuto)); err != nil || api != APIResponses {
		t.Fatalf("test: %s %v", api, err)
	}
	if n := last.Load().(map[string]any)["max_output_tokens"]; n != float64(16) {
		t.Fatalf("max_output_tokens %v", n)
	}
	if _, _, err := c.Test(context.Background(), p("sk-bad", APIAuto)); kindOf(t, err) != KindKey {
		t.Fatal(err)
	}
}

func TestAutoStaysOnChat(t *testing.T) {
	srv, _ := fakeOpenAI(t) // chat completions only: /responses is 404
	c := NewClient()
	p := func(key, api string) Provider {
		return Provider{BaseURL: srv.URL + "/v1", Model: "m", APIKey: key, API: api}
	}
	if got, api, err := c.StreamAPI(context.Background(), p("sk-ok", APIAuto), nil, 0, nil); err != nil || api != APIChat || got != "这段话的意思" {
		t.Fatalf("auto: %q %s %v", got, api, err)
	}
	// A bad key is not a reason to try the other protocol.
	if _, api, err := c.StreamAPI(context.Background(), p("sk-bad", APIAuto), nil, 0, nil); kindOf(t, err) != KindKey || api != APIChat {
		t.Fatalf("bad: %s %v", api, err)
	}
	// Asking /responses of a chat-only service: no such endpoint.
	if _, _, err := c.StreamAPI(context.Background(), p("sk-ok", APIResponses), nil, 0, nil); kindOf(t, err) != KindModel {
		t.Fatal(err)
	}
	// Neither endpoint answers: the chat-completions error is reported.
	none := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		if strings.HasSuffix(r.URL.Path, "/chat/completions") {
			_, _ = w.Write([]byte(`{"error":{"message":"The model m does not exist"}}`))
		}
	}))
	t.Cleanup(none.Close)
	_, _, err := c.StreamAPI(context.Background(), Provider{BaseURL: none.URL, Model: "m", APIKey: "k"}, nil, 0, nil)
	var e *Error
	if !errors.As(err, &e) || e.Kind != KindModel || !strings.Contains(e.Message, "does not exist") {
		t.Fatalf("none: %v", err)
	}
}

func TestWantsResponses(t *testing.T) {
	for _, c := range []struct {
		status int
		msg    string
		want   bool
	}{
		{404, "", true}, {405, "", true}, {410, "", true},
		{400, "本站已停用 /v1/chat/completions 接口，请改用 /v1/responses（Responses API）", true},
		{403, "chat/completions is disabled for this key", true},
		{401, "Incorrect API key", false}, {429, "Rate limit", false}, {500, "", false},
	} {
		if got := WantsResponses(c.status, c.msg); got != c.want {
			t.Errorf("%d %q: %v", c.status, c.msg, got)
		}
	}
}
