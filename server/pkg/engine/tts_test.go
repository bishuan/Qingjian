package engine

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

// speechUpstream is a fake OpenAI /audio/speech: sk-good reads "ID3"+input,
// sk-bad is 401.
func speechUpstream(t *testing.T) (*httptest.Server, *atomic.Int32) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path != "/v1/audio/speech" {
			http.NotFound(w, r)
			return
		}
		var body struct{ Input, Voice string }
		_ = json.NewDecoder(r.Body).Decode(&body)
		if r.Header.Get("Authorization") != "Bearer sk-good" {
			w.WriteHeader(401)
			_, _ = w.Write([]byte(`{"error":{"message":"Incorrect API key provided"}}`))
			return
		}
		w.Header().Set("Content-Type", "audio/mpeg")
		_, _ = w.Write([]byte("ID3" + body.Voice + ":" + body.Input))
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

// speak posts a sentence and returns the status, headers and body.
func (c *client) speak(body map[string]any) (int, http.Header, string) {
	c.t.Helper()
	b, _ := json.Marshal(body)
	res, err := c.c.Post(c.base+"/api/tts/speak", "application/json", bytes.NewReader(b))
	if err != nil {
		c.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	data, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header, string(data)
}

func TestTTSProxy(t *testing.T) {
	e, srv := startEngine(t, nil)
	up, calls := speechUpstream(t)
	admin := newClient(t, srv)
	admin.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)
	anon := &client{t: t, base: srv.URL, c: &http.Client{}}
	anon.do("GET", "/api/tts/settings", nil, 401)
	anon.do("POST", "/api/tts/speak", map[string]string{"text": "x"}, 401)

	// Not configured: 409 with the reason.
	if st, _, body := admin.speak(map[string]any{"text": "你好"}); st != 409 || !strings.Contains(body, `"not_configured"`) {
		t.Fatalf("unconfigured %d %s", st, body)
	}
	if s := admin.do("GET", "/api/tts/settings", nil, 200); s["configured"] != false {
		t.Fatalf("settings %v", s)
	}
	base := up.URL + "/v1"
	admin.do("PUT", "/api/tts/settings", map[string]string{"baseUrl": base, "model": "tts-1", "voice": "alloy"}, 422) // no key
	admin.do("PUT", "/api/tts/settings", map[string]string{"baseUrl": "ftp://x", "model": "m", "voice": "v", "apiKey": "k"}, 422)

	// 测试 with the form's values, before saving.
	if r := admin.do("POST", "/api/tts/test", map[string]string{"baseUrl": base, "model": "tts-1", "voice": "alloy", "apiKey": "sk-bad"}, 200); r["ok"] != false || r["kind"] != "key" {
		t.Fatalf("test bad %v", r)
	}
	if r := admin.do("POST", "/api/tts/test", map[string]string{"baseUrl": base, "model": "tts-1", "voice": "alloy", "apiKey": "sk-good"}, 200); r["ok"] != true || r["bytes"].(float64) <= 0 {
		t.Fatalf("test good %v", r)
	}

	// The AI 助读 key serves a speech endpoint at the same base URL.
	admin.do("PUT", "/api/ai/settings", map[string]string{"baseUrl": base, "model": "gpt", "apiKey": "sk-good"}, 200)
	s := admin.do("PUT", "/api/tts/settings", map[string]string{"baseUrl": base + "/audio/speech", "model": "tts-1", "voice": "alloy"}, 200)
	if s["configured"] != true || s["keyLast4"] != "good" || s["baseUrl"] != base || s["apiKey"] != nil {
		t.Fatalf("saved %v", s)
	}
	p, err := e.store.TTSProvider(t.Context(), admin.me())
	if err != nil || strings.Contains(p.APIKeyEnc, "sk-good") || !strings.HasPrefix(p.APIKeyEnc, "v1:") {
		t.Fatalf("stored %+v %v", p, err)
	}

	// Read, then from the cache: the service is not asked again.
	st, h, body := admin.speak(map[string]any{"text": "我从乡下跑到京城里。"})
	if st != 200 || h.Get("Content-Type") != "audio/mpeg" || h.Get("X-TTS-Cache") != "miss" || body != "ID3alloy:我从乡下跑到京城里。" {
		t.Fatalf("speak %d %v %q", st, h, body)
	}
	before := calls.Load()
	st, h, body = admin.speak(map[string]any{"text": "我从乡下跑到京城里。"})
	if st != 200 || h.Get("X-TTS-Cache") != "hit" || body != "ID3alloy:我从乡下跑到京城里。" || calls.Load() != before {
		t.Fatalf("cache %d %v %q (calls %d→%d)", st, h, body, before, calls.Load())
	}
	// Another voice or speed is another clip.
	if st, h, body := admin.speak(map[string]any{"text": "我从乡下跑到京城里。", "voice": "nova"}); st != 200 || h.Get("X-TTS-Cache") != "miss" || body != "ID3nova:我从乡下跑到京城里。" {
		t.Fatalf("voice %d %v %q", st, h, body)
	}
	if st, h, _ := admin.speak(map[string]any{"text": "我从乡下跑到京城里。", "speed": 1.5}); st != 200 || h.Get("X-TTS-Cache") != "miss" {
		t.Fatalf("speed %d %v", st, h)
	}

	// A bad key: 502 with the reason and the service's message.
	admin.do("PUT", "/api/tts/settings", map[string]string{"baseUrl": base, "model": "tts-1", "voice": "alloy", "apiKey": "sk-bad"}, 200)
	if st, _, body := admin.speak(map[string]any{"text": "一转眼已经六年了。"}); st != 502 || !strings.Contains(body, `"detail":"key"`) || !strings.Contains(body, "Incorrect API key") {
		t.Fatalf("bad key %d %s", st, body)
	}
	// Validation, then forgetting the settings.
	admin.do("POST", "/api/tts/speak", map[string]string{"text": strings.Repeat("长", 1001)}, 422)
	admin.do("POST", "/api/tts/speak", map[string]string{"text": " "}, 422)
	admin.do("DELETE", "/api/tts/settings", nil, 204)
	if g := admin.do("GET", "/api/tts/settings", nil, 200); g["configured"] != false {
		t.Fatalf("after delete %v", g)
	}
}
