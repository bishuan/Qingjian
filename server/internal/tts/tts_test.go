package tts

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/ai"
)

// speech is a fake OpenAI /audio/speech: sk-good answers "ID3"+the input as
// audio/mpeg, other keys fail the way real services do.
func speech(t *testing.T) (*httptest.Server, *[]map[string]any) {
	var got []map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/audio/speech" || r.Method != http.MethodPost {
			w.WriteHeader(404)
			_, _ = w.Write([]byte(`{"error":{"message":"Not found"}}`))
			return
		}
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		got = append(got, body)
		switch r.Header.Get("Authorization") {
		case "Bearer sk-good":
			w.Header().Set("Content-Type", "audio/mpeg")
			_, _ = w.Write([]byte("ID3" + body["input"].(string)))
		case "Bearer sk-octet":
			w.Header().Set("Content-Type", "application/octet-stream")
			_, _ = w.Write([]byte("OggS"))
		case "Bearer sk-json":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"error":{"message":"voice not supported"}}`))
		case "Bearer sk-quota":
			w.WriteHeader(429)
			_, _ = w.Write([]byte(`{"error":{"type":"insufficient_quota","message":"You exceeded your current quota"}}`))
		case "Bearer sk-down":
			w.WriteHeader(503)
			_, _ = w.Write([]byte(`upstream down`))
		default:
			w.WriteHeader(401)
			_, _ = w.Write([]byte(`{"error":{"message":"Incorrect API key provided"}}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv, &got
}

func TestNormalize(t *testing.T) {
	for in, want := range map[string]string{
		"https://api.openai.com/v1/audio/speech": "https://api.openai.com/v1",
		"api.openai.com/v1/":                     "https://api.openai.com/v1",
		"１２７．０．０．１：８８８０/v1":                      "http://127.0.0.1:8880/v1",
		"ftp://x": "",
		"":        "",
	} {
		if got := NormalizeBaseURL(in); got != want {
			t.Errorf("NormalizeBaseURL(%q) = %q, want %q", in, got, want)
		}
	}
	if NormalizeSpeed(0) != 1 || NormalizeSpeed(9) != 4 || NormalizeSpeed(0.1) != 0.25 || NormalizeSpeed(1.5) != 1.5 {
		t.Error("NormalizeSpeed")
	}
	if NormalizeFormat("OPUS") != "opus" || NormalizeFormat("ogg") != "mp3" {
		t.Error("NormalizeFormat")
	}
}

func TestSpeak(t *testing.T) {
	srv, got := speech(t)
	c := NewClient()
	p := Provider{BaseURL: srv.URL + "/v1/audio/speech", Model: "tts-1", APIKey: "sk-good"}
	a, err := c.Speak(context.Background(), p, Request{Text: "我从乡下跑到京城里。", Voice: "alloy", Speed: 1.25})
	if err != nil || a.ContentType != "audio/mpeg" || string(a.Data) != "ID3我从乡下跑到京城里。" {
		t.Fatalf("speak %+v %v", a, err)
	}
	b := (*got)[0]
	if b["model"] != "tts-1" || b["voice"] != "alloy" || b["speed"] != 1.25 || b["response_format"] != "mp3" {
		t.Fatalf("request %v", b)
	}

	// No content type that says audio: the format asked for.
	p.APIKey = "sk-octet"
	if a, err := c.Speak(context.Background(), p, Request{Text: "x", Voice: "v", Format: "opus"}); err != nil || a.ContentType != "audio/ogg" {
		t.Fatalf("octet %+v %v", a, err)
	}

	// Failures carry the reasons the clients show.
	for key, kind := range map[string]string{
		"sk-bad": ai.KindKey, "sk-quota": ai.KindQuota, "sk-down": ai.KindServer, "sk-json": ai.KindBadResponse,
	} {
		p.APIKey = key
		_, err := c.Speak(context.Background(), p, Request{Text: "x", Voice: "v"})
		var e *ai.Error
		if !errors.As(err, &e) || e.Kind != kind {
			t.Errorf("%s: %v, want %s", key, err, kind)
		}
	}
	p.APIKey = "sk-good"
	p.BaseURL = srv.URL + "/nope"
	if _, err := c.Speak(context.Background(), p, Request{Text: "x", Voice: "v"}); err == nil || !strings.Contains(err.Error(), ai.KindModel) {
		t.Errorf("404: %v", err)
	}
	var e *ai.Error
	if _, err := c.Speak(context.Background(), Provider{BaseURL: srv.URL, Model: "m"}, Request{Text: "x"}); !errors.As(err, &e) || e.Kind != ai.KindNotConfigured {
		t.Errorf("no key: %v", err)
	}
	// Nothing listening.
	dead := httptest.NewServer(http.NotFoundHandler())
	dead.Close()
	if _, err := c.Speak(context.Background(), Provider{BaseURL: dead.URL, Model: "m", APIKey: "k"}, Request{Text: "x"}); !errors.As(err, &e) || e.Kind != ai.KindNetwork {
		t.Errorf("network: %v", err)
	}
	// 测试 reads a phrase and reports its size.
	took, n, err := c.Test(context.Background(), Provider{BaseURL: srv.URL + "/v1", Model: "m", APIKey: "sk-good"}, "alloy")
	if err != nil || n == 0 || took <= 0 {
		t.Errorf("test %v %d %v", took, n, err)
	}
}

func TestKey(t *testing.T) {
	p := Provider{BaseURL: "https://api.openai.com/v1", Model: "tts-1", APIKey: "a"}
	r := Request{Text: "你好", Voice: "alloy", Speed: 1}
	k := Key(p, r)
	if len(k) != 64 {
		t.Fatal(k)
	}
	// The key and spelling of the endpoint do not matter; voice, speed, model and text do.
	if Key(Provider{BaseURL: "api.openai.com/v1/audio/speech", Model: "tts-1", APIKey: "b"}, Request{Text: "你好", Voice: "alloy"}) != k {
		t.Error("same request, different key")
	}
	for _, other := range []string{
		Key(p, Request{Text: "你好", Voice: "nova", Speed: 1}),
		Key(p, Request{Text: "你好", Voice: "alloy", Speed: 1.5}),
		Key(p, Request{Text: "您好", Voice: "alloy", Speed: 1}),
		Key(Provider{BaseURL: p.BaseURL, Model: "tts-1-hd"}, r),
		Key(Provider{BaseURL: "https://other.example/v1", Model: "tts-1"}, r),
	} {
		if other == k {
			t.Error("different request, same key")
		}
	}
}

func TestCache(t *testing.T) {
	dir := t.TempDir()
	c, err := NewCache(dir, 100)
	if err != nil {
		t.Fatal(err)
	}
	clock := time.Unix(1_700_000_000, 0)
	c.now = func() time.Time { clock = clock.Add(time.Second); return clock }
	key := func(s string) string { return Key(Provider{BaseURL: "http://x"}, Request{Text: s}) }
	if c.Get(key("a")) != nil || c.Get("../../etc/passwd") != nil {
		t.Fatal("empty cache hit")
	}
	put := func(s string) {
		if err := c.Put(key(s), &Audio{ContentType: "audio/mpeg", Data: []byte(strings.Repeat(s, 20))}); err != nil {
			t.Fatal(err)
		}
	}
	put("a") // 11 + 20 = 31 bytes each
	put("b")
	put("c")
	if c.Size() != 93 {
		t.Fatalf("size %d", c.Size())
	}
	if a := c.Get(key("a")); a == nil || a.ContentType != "audio/mpeg" || string(a.Data) != strings.Repeat("a", 20) {
		t.Fatalf("get %+v", a)
	}
	// Over 100 bytes: the least recently used go (b, then c; a was just read) until at most 90.
	put("d")
	if c.Get(key("b")) != nil || c.Get(key("c")) != nil || c.Get(key("a")) == nil || c.Get(key("d")) == nil {
		t.Fatalf("eviction: a=%v b=%v c=%v d=%v", c.Get(key("a")) != nil, c.Get(key("b")) != nil, c.Get(key("c")) != nil, c.Get(key("d")) != nil)
	}
	if c.Size() != 62 {
		t.Fatalf("size after eviction %d", c.Size())
	}
	// Too big for the cache at all: not stored.
	if err := c.Put(key("huge"), &Audio{ContentType: "audio/mpeg", Data: make([]byte, 200)}); err != nil || c.Get(key("huge")) != nil {
		t.Fatal("huge stored")
	}
	// Reopened: the size is counted again and half-written files are gone.
	_ = os.WriteFile(filepath.Join(dir, ".tmp-123"), []byte("x"), 0o600)
	c2, err := NewCache(dir, 100)
	if err != nil || c2.Size() != c.Size() {
		t.Fatalf("reopen %d vs %d %v", c2.Size(), c.Size(), err)
	}
	if _, err := os.Stat(filepath.Join(dir, ".tmp-123")); err == nil {
		t.Fatal("tmp left")
	}
	// Disabled.
	off, _ := NewCache(filepath.Join(dir, "off"), 0)
	if off.Put(key("a"), &Audio{ContentType: "audio/mpeg", Data: []byte("x")}) != nil || off.Get(key("a")) != nil {
		t.Fatal("disabled cache stores")
	}
}
