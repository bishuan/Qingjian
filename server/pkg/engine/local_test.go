package engine

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/config"
)

// bearer is a client that sends a session token instead of a cookie.
type bearer struct {
	http.RoundTripper
	token string
}

func (b bearer) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	r.Header.Set("Authorization", "Bearer "+b.token)
	return b.RoundTripper.RoundTrip(r)
}

func TestLocalSession(t *testing.T) {
	dir := t.TempDir()
	start := func() (*Engine, func()) {
		cfg := config.Defaults()
		cfg.DataDir, cfg.CacheDir, cfg.Watch = dir, filepath.Join(dir, "cache"), false
		e, err := New(context.Background(), cfg, nil)
		if err != nil {
			t.Fatal(err)
		}
		return e, func() { _ = e.Close() }
	}
	e, stop := start()
	ctx := context.Background()
	tok1, err := e.LocalSession(ctx)
	if err != nil {
		t.Fatal(err)
	}
	u, err := e.auth.Authenticate(ctx, tok1)
	if err != nil || u.Name != LocalUserName || u.Role != "admin" {
		t.Fatalf("local user %+v %v", u, err)
	}
	if need, _ := e.auth.NeedsSetup(ctx); need {
		t.Fatal("still needs setup")
	}
	// The next launch revokes the previous token and keeps the same account.
	tok2, err := e.LocalSession(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.auth.Authenticate(ctx, tok1); err == nil {
		t.Fatal("old local session still valid")
	}
	u2, err := e.auth.Authenticate(ctx, tok2)
	if err != nil || u2.ID != u.ID {
		t.Fatalf("relaunch %+v %v", u2, err)
	}
	stop()

	// Reopening the data directory finds the same account.
	e, stop = start()
	defer stop()
	tok3, err := e.LocalSession(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if u3, err := e.auth.Authenticate(ctx, tok3); err != nil || u3.ID != u.ID {
		t.Fatalf("reopen %+v %v", u3, err)
	}
	if n, _ := e.store.CountUsers(ctx); n != 1 {
		t.Fatalf("users %d", n)
	}
}

func TestLocalSessionRefusesServerData(t *testing.T) {
	e, srv := startEngine(t, nil)
	newClient(t, srv).do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)
	if _, err := e.LocalSession(context.Background()); !errors.Is(err, ErrNotLocal) {
		t.Fatalf("err %v", err)
	}
}

func TestImportFileAndAddLibrary(t *testing.T) {
	e, srv := startEngine(t, nil)
	ctx := context.Background()
	tok, err := e.LocalSession(ctx)
	if err != nil {
		t.Fatal(err)
	}
	src := t.TempDir()
	makeLibrary(t, src)

	b, err := e.ImportFile(ctx, filepath.Join(src, "novel.epub"))
	if err != nil || b.Existed || b.Title != "示例小说" || b.Route() != "/read/"+b.ID {
		t.Fatalf("epub %+v %v", b, err)
	}
	again, err := e.ImportFile(ctx, filepath.Join(src, "novel.epub"))
	if err != nil || !again.Existed || again.ID != b.ID {
		t.Fatalf("again %+v %v", again, err)
	}
	c, err := e.ImportFile(ctx, filepath.Join(src, "comic.cbz"))
	if err != nil || c.Type != "comic" || c.Route() != "/comic/"+c.ID {
		t.Fatalf("cbz %+v %v", c, err)
	}
	// The copy lives in the data directory; the original is untouched.
	if _, err := os.Stat(filepath.Join(src, "novel.epub")); err != nil {
		t.Fatal(err)
	}
	if _, err := e.ImportFile(ctx, filepath.Join(src, "notes.docx")); !errors.Is(err, ErrUnsupported) {
		t.Fatalf("docx %v", err)
	}
	if _, err := e.ImportFile(ctx, filepath.Join(src, "missing.epub")); err == nil {
		t.Fatal("missing file imported")
	}

	// The local session reads the shelf.
	cl := &client{t: t, base: srv.URL, c: &http.Client{Transport: bearer{http.DefaultTransport, tok}}}
	if me := cl.do("GET", "/api/auth/me", nil, 200); me["user"].(map[string]any)["name"] != LocalUserName {
		t.Fatalf("me %v", me)
	}

	lib := t.TempDir()
	if err := os.WriteFile(filepath.Join(lib, "story.txt"), []byte("第一章 开始\n很久以前。"), 0o644); err != nil {
		t.Fatal(err)
	}
	id, err := e.AddLibrary(ctx, lib)
	if err != nil || id == "" {
		t.Fatalf("library %q %v", id, err)
	}
	if _, err := e.AddLibrary(ctx, lib); err == nil {
		t.Fatal("same library added twice")
	}
	if len(Extensions()) == 0 {
		t.Fatal("no extensions")
	}
}
