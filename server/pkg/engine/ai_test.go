package engine

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/auth"
	"github.com/bishuan/Qingjian/server/internal/store"
)

// upstream is a fake OpenAI-compatible server: sk-good streams an answer in
// three pieces, sk-bad is 401, sk-quota is 429 insufficient_quota.
func upstream(t *testing.T) (*httptest.Server, *atomic.Int32) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		switch r.Header.Get("Authorization") {
		case "Bearer sk-bad":
			w.WriteHeader(401)
			_, _ = w.Write([]byte(`{"error":{"message":"Incorrect API key"}}`))
			return
		case "Bearer sk-quota":
			w.WriteHeader(429)
			_, _ = w.Write([]byte(`{"error":{"type":"insufficient_quota","message":"quota"}}`))
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, p := range []string{"一", "二", "三"} {
			_, _ = fmt.Fprintf(w, "data: {\"choices\":[{\"delta\":{\"content\":%q}}]}\n\n", p)
			w.(http.Flusher).Flush()
		}
		_, _ = fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

type event struct{ name, data string }

// chat posts a conversation and reads the event stream.
func (c *client) chat(msgs []map[string]string) []event {
	c.t.Helper()
	b, _ := json.Marshal(map[string]any{"messages": msgs})
	res, err := c.c.Post(c.base+"/api/ai/chat", "application/json", bytes.NewReader(b))
	if err != nil {
		c.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != 200 || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		c.t.Fatalf("chat: %d %s", res.StatusCode, res.Header.Get("Content-Type"))
	}
	var out []event
	var cur event
	sc := bufio.NewScanner(res.Body)
	for sc.Scan() {
		line := sc.Text()
		switch {
		case strings.HasPrefix(line, "event: "):
			cur.name = strings.TrimPrefix(line, "event: ")
		case strings.HasPrefix(line, "data: "):
			cur.data = strings.TrimPrefix(line, "data: ")
		case line == "" && cur.name != "":
			out = append(out, cur)
			cur = event{}
		}
	}
	return out
}

func TestAIProxy(t *testing.T) {
	e, srv := startEngine(t, nil)
	up, calls := upstream(t)
	admin := newClient(t, srv)
	admin.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)
	anon := &client{t: t, base: srv.URL, c: &http.Client{}}
	anon.do("GET", "/api/ai/settings", nil, 401)
	anon.do("POST", "/api/ai/chat", map[string]any{"messages": []map[string]string{{"role": "user", "content": "x"}}}, 401)

	msgs := []map[string]string{{"role": "system", "content": "《呐喊》"}, {"role": "user", "content": "解释这段"}}
	// Not configured yet: the reason comes in the stream.
	if ev := admin.chat(msgs); len(ev) != 1 || ev[0].name != "error" || !strings.Contains(ev[0].data, `"not_configured"`) {
		t.Fatalf("unconfigured %v", ev)
	}
	if s := admin.do("GET", "/api/ai/settings", nil, 200); s["configured"] != false {
		t.Fatalf("settings %v", s)
	}
	admin.do("PUT", "/api/ai/settings", map[string]string{"baseUrl": up.URL, "model": "m"}, 422) // no key yet
	admin.do("PUT", "/api/ai/settings", map[string]string{"baseUrl": "ftp://x", "model": "m", "apiKey": "k"}, 422)

	// Test before saving, with the form's values.
	if r := admin.do("POST", "/api/ai/test", map[string]string{"baseUrl": up.URL + "/", "model": "m", "apiKey": "sk-bad"}, 200); r["ok"] != false || r["kind"] != "key" {
		t.Fatalf("test bad %v", r)
	}
	if r := admin.do("POST", "/api/ai/test", map[string]string{"baseUrl": up.URL, "model": "m", "apiKey": "sk-good"}, 200); r["ok"] != true {
		t.Fatalf("test good %v", r)
	}

	s := admin.do("PUT", "/api/ai/settings", map[string]string{"baseUrl": up.URL + "/chat/completions", "model": "m", "apiKey": "sk-good"}, 200)
	if s["configured"] != true || s["keyLast4"] != "good" || s["baseUrl"] != up.URL || s["apiKey"] != nil {
		t.Fatalf("saved %v", s)
	}
	// The key is encrypted at rest and never returned.
	p, err := e.store.AIProvider(context.Background(), admin.me())
	if err != nil || strings.Contains(p.APIKeyEnc, "sk-good") || !strings.HasPrefix(p.APIKeyEnc, "v1:") {
		t.Fatalf("stored %+v %v", p, err)
	}
	if g := admin.do("GET", "/api/ai/settings", nil, 200); g["keyLast4"] != "good" || g["apiKey"] != nil {
		t.Fatalf("get %v", g)
	}
	// Saving without a key keeps it; the saved settings test fine.
	admin.do("PUT", "/api/ai/settings", map[string]string{"baseUrl": up.URL, "model": "m2"}, 200)
	if r := admin.do("POST", "/api/ai/test", map[string]string{}, 200); r["ok"] != true {
		t.Fatalf("test saved %v", r)
	}

	// Streaming through every middleware, then served from the cache.
	ev := admin.chat(msgs)
	text := ""
	for _, x := range ev[:len(ev)-1] {
		var d struct{ Text string }
		_ = json.Unmarshal([]byte(x.data), &d)
		if x.name != "delta" {
			t.Fatalf("event %v", x)
		}
		text += d.Text
	}
	if text != "一二三" || ev[len(ev)-1].name != "done" || ev[len(ev)-1].data != `{"cached":false}` || len(ev) != 4 {
		t.Fatalf("stream %v", ev)
	}
	before := calls.Load()
	ev = admin.chat(msgs)
	if len(ev) != 2 || ev[0].data != `{"text":"一二三"}` || ev[1].data != `{"cached":true}` || calls.Load() != before {
		t.Fatalf("cache %v (calls %d→%d)", ev, before, calls.Load())
	}

	// Another user has their own settings (and cache).
	hash, _ := auth.HashPassword("password456")
	if err := e.store.CreateUser(context.Background(), &store.User{Name: "reader", PasswordHash: hash, Role: "member"}); err != nil {
		t.Fatal(err)
	}
	member := newClient(t, srv)
	member.do("POST", "/api/auth/login", map[string]string{"name": "reader", "password": "password456"}, 200)
	if g := member.do("GET", "/api/ai/settings", nil, 200); g["configured"] != false {
		t.Fatalf("member sees admin's settings %v", g)
	}
	member.do("PUT", "/api/ai/settings", map[string]string{"baseUrl": up.URL, "model": "m", "apiKey": "sk-quota"}, 200)
	if ev := member.chat(msgs); len(ev) != 1 || !strings.Contains(ev[0].data, `"kind":"quota"`) {
		t.Fatalf("quota %v", ev)
	}

	// Validation and deletion.
	admin.do("POST", "/api/ai/chat", map[string]any{"messages": []map[string]string{{"role": "tool", "content": "x"}}}, 422)
	admin.do("POST", "/api/ai/chat", map[string]any{"messages": []map[string]string{}}, 422)
	admin.do("DELETE", "/api/ai/settings", nil, 204)
	if g := admin.do("GET", "/api/ai/settings", nil, 200); g["configured"] != false {
		t.Fatalf("after delete %v", g)
	}

	// The per-user rate limit (burst AIBurst) answers with the rate reason.
	limited := false
	for i := 0; i < AIBurst+5 && !limited; i++ {
		ev := member.chat(msgs)
		limited = len(ev) == 1 && strings.Contains(ev[0].data, `"kind":"rate"`)
	}
	if !limited {
		t.Fatal("never rate limited")
	}
}

// me returns the signed-in user's id.
func (c *client) me() string {
	c.t.Helper()
	m := c.do("GET", "/api/auth/me", nil, 200)
	if u, ok := m["user"].(map[string]any); ok {
		return u["id"].(string)
	}
	c.t.Fatalf("me %v", m)
	return ""
}

// responsesOnly is a service that switched chat completions off and answers
// only POST /v1/responses (OpenAI Responses API events).
func responsesOnly(t *testing.T) *httptest.Server {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/chat/completions":
			w.WriteHeader(400)
			_, _ = w.Write([]byte(`{"error":{"message":"本站已停用 /v1/chat/completions 接口，请改用 /v1/responses（Responses API）"}}`))
			return
		case "/v1/responses":
		default:
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Authorization") == "Bearer sk-bad" {
			w.WriteHeader(401)
			_, _ = w.Write([]byte(`{"error":{"message":"Incorrect API key"}}`))
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		for _, p := range []string{"一", "二", "三"} {
			_, _ = fmt.Fprintf(w, "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":%q}\n\n", p)
			w.(http.Flusher).Flush()
		}
		_, _ = fmt.Fprint(w, "event: response.completed\ndata: {\"type\":\"response.completed\",\"response\":{}}\n\n")
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestAIProxyResponses(t *testing.T) {
	_, srv := startEngine(t, nil)
	up := responsesOnly(t)
	admin := newClient(t, srv)
	admin.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)
	msgs := []map[string]string{{"role": "system", "content": "《呐喊》"}, {"role": "user", "content": "解释这段"}}
	answer := func() string {
		t.Helper()
		text := ""
		for _, x := range admin.chat(msgs) {
			var d struct{ Text string }
			_ = json.Unmarshal([]byte(x.data), &d)
			if x.name == "error" {
				t.Fatalf("chat error %s", x.data)
			}
			text += d.Text
		}
		return text
	}

	// Saved without a protocol: auto.
	s := admin.do("PUT", "/api/ai/settings", map[string]string{"baseUrl": up.URL + "/v1", "model": "gpt-6.1-sol", "apiKey": "sk-good"}, 200)
	if s["api"] != "auto" {
		t.Fatalf("saved %v", s)
	}
	// Chat completions only: the service's own message comes back.
	if r := admin.do("POST", "/api/ai/test", map[string]string{"api": "chat"}, 200); r["ok"] != false || !strings.Contains(r["message"].(string), "responses") {
		t.Fatalf("test chat %v", r)
	}
	// Auto: 测试连接 falls back to the Responses API, says so and saves it.
	if r := admin.do("POST", "/api/ai/test", map[string]string{}, 200); r["ok"] != true || r["api"] != "responses" {
		t.Fatalf("test auto %v", r)
	}
	if g := admin.do("GET", "/api/ai/settings", nil, 200); g["api"] != "responses" {
		t.Fatalf("not remembered %v", g)
	}
	if got := answer(); got != "一二三" {
		t.Fatalf("answer %q", got)
	}
	// Back to auto: the first answer finds the Responses API and remembers it too.
	admin.do("PUT", "/api/ai/settings", map[string]string{"baseUrl": up.URL + "/v1", "model": "gpt-6.1-sol", "api": "auto"}, 200)
	msgs[1]["content"] = "再解释一次" // not from the cache
	if got := answer(); got != "一二三" {
		t.Fatalf("auto answer %q", got)
	}
	if g := admin.do("GET", "/api/ai/settings", nil, 200); g["api"] != "responses" {
		t.Fatalf("auto not remembered %v", g)
	}
	// The form's values (another key) are tested without touching the saved protocol.
	if r := admin.do("POST", "/api/ai/test", map[string]string{"baseUrl": up.URL + "/v1", "model": "gpt-6.1-sol", "apiKey": "sk-bad", "api": "responses"}, 200); r["ok"] != false || r["kind"] != "key" {
		t.Fatalf("test bad %v", r)
	}
	admin.do("PUT", "/api/ai/settings", map[string]string{"baseUrl": up.URL + "/v1", "model": "gpt-6.1-sol", "api": "carrier-pigeon"}, 422)
}
