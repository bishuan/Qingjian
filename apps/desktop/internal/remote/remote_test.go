package remote

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/apps/desktop/internal/credentials"
	"github.com/bishuan/Qingjian/server/pkg/engine"
)

var book = filepath.Join("..", "..", "..", "..", "examples", "library", "小说", "《背影》朱自清.txt")

func startEngine(t *testing.T, dir string) *engine.Engine {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	cfg := engine.DefaultConfig()
	cfg.DataDir, cfg.CacheDir, cfg.Watch = dir, filepath.Join(dir, "cache"), false
	e, err := engine.New(ctx, cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = e.Close() })
	if err := e.Start(ctx); err != nil {
		t.Fatal(err)
	}
	return e
}

func api(t *testing.T, h http.Handler, token, method, path, body string, out any) int {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if out != nil {
		_ = json.Unmarshal(rec.Body.Bytes(), out)
	}
	return rec.Code
}

func waitFor(t *testing.T, what string, ok func() bool) {
	t.Helper()
	for i := 0; i < 200; i++ {
		if ok() {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestConnectLiveDisconnect(t *testing.T) {
	t.Setenv(credentials.EnvBackend, "file")
	ctx := context.Background()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	// The remote server, with a user and the same book.
	re := startEngine(t, t.TempDir())
	srv := httptest.NewServer(re.Handler())
	t.Cleanup(srv.Close)
	var setup struct{ Token string }
	if code := api(t, re.Handler(), "", "POST", "/api/setup", `{"name":"reader","password":"password123"}`, &setup); code != 200 {
		t.Fatal("setup", code)
	}
	rb, err := re.ImportFile(ctx, book)
	if err != nil {
		t.Fatal(err)
	}

	// The desktop's local library.
	dir := t.TempDir()
	le := startEngine(t, dir)
	tok, err := le.LocalSession(ctx)
	if err != nil {
		t.Fatal(err)
	}
	lb, err := le.ImportFile(ctx, book)
	if err != nil {
		t.Fatal(err)
	}
	m := New(dir, le, tok, "test", credentials.Open(dir), log)
	t.Cleanup(m.Close)
	if s := m.Status(); s.Connected || s.State != StateOff || s.Credentials != "file" {
		t.Fatalf("%+v", s)
	}
	if _, err := m.Connect(ctx, srv.URL, "reader", "wrong"); err == nil {
		t.Fatal("wrong password accepted")
	}
	if _, err := m.Connect(ctx, srv.URL, "reader", "password123"); err != nil {
		t.Fatal(err)
	}
	waitFor(t, "connected", func() bool { return m.Status().State == StateConnected })
	if raw, _ := os.ReadFile(filepath.Join(dir, "sync.json")); strings.Contains(string(raw), setup.Token) || strings.Contains(string(raw), "password") {
		t.Fatal("secret in sync.json")
	}

	// Live up: a local note reaches the server without a manual sync.
	api(t, le.Handler(), tok, "POST", "/api/books/"+lb.ID+"/annotations", `{"id":"a1","locator":"cfi(1)","body":"本机"}`, nil)
	remoteNotes := func() []map[string]any {
		var out struct{ Annotations []map[string]any }
		api(t, re.Handler(), setup.Token, "GET", "/api/books/"+rb.ID+"/annotations", "", &out)
		return out.Annotations
	}
	waitFor(t, "note on the server", func() bool { return len(remoteNotes()) == 1 })

	// Live down: an idea written on the server arrives through the event stream.
	api(t, re.Handler(), setup.Token, "POST", "/api/ideas", `{"id":"i1","body":"服务器上的灵感"}`, nil)
	localIdeas := func() int {
		var out struct{ Ideas []map[string]any }
		api(t, le.Handler(), tok, "GET", "/api/ideas", "", &out)
		return len(out.Ideas)
	}
	waitFor(t, "idea on the desktop", func() bool { return localIdeas() == 1 })

	// After a restart the connection comes back from the data directory.
	m.Close()
	m2 := New(dir, le, tok, "test", credentials.Open(dir), log)
	t.Cleanup(m2.Close)
	waitFor(t, "reconnected", func() bool { return m2.Status().State == StateConnected })
	if s := m2.Status(); s.Server != srv.URL || s.User != "reader" {
		t.Fatalf("%+v", s)
	}

	// Disconnecting keeps the local data and forgets the server.
	if err := m2.Disconnect(ctx); err != nil {
		t.Fatal(err)
	}
	if s := m2.Status(); s.Connected || s.State != StateOff {
		t.Fatalf("%+v", s)
	}
	for _, f := range []string{"sync.json", "sync-state.json", "credentials.json"} {
		if _, err := os.Stat(filepath.Join(dir, f)); err == nil {
			t.Errorf("%s still there", f)
		}
	}
	if localIdeas() != 1 {
		t.Fatal("local data lost on disconnect")
	}
	// The server session was ended.
	if code := api(t, re.Handler(), setup.Token, "GET", "/api/auth/me", "", nil); code != 200 {
		t.Fatal("setup session should still work", code)
	}
}

var (
	epub = filepath.Join("..", "..", "..", "..", "examples", "library", "小说", "呐喊（选）.epub")
	cbz  = filepath.Join("..", "..", "..", "..", "examples", "library", "漫画", "狐灯夜行 第3话.cbz")
	cbz2 = filepath.Join("..", "..", "..", "..", "examples", "library", "漫画", "雨停之前 第12话.cbz")
)

func waitTransfer(t *testing.T, m *Manager, dir, id string) Transfer {
	t.Helper()
	var got Transfer
	waitFor(t, dir+" "+id, func() bool {
		for _, x := range m.Transfers() {
			if x.Direction == dir && x.ID == id && (x.State == TransferDone || x.State == TransferFailed) {
				got = x
				return true
			}
		}
		return false
	})
	return got
}

// Connection mode moves book files on request: a book only on the server
// comes down into the local library, a book only here goes up; both match
// by content hash afterwards, so nothing is duplicated and their notes sync.
// The automatic settings do the same for new books.
func TestTransfers(t *testing.T) {
	t.Setenv(credentials.EnvBackend, "file")
	ctx := context.Background()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))

	re := startEngine(t, t.TempDir())
	srv := httptest.NewServer(re.Handler())
	t.Cleanup(srv.Close)
	var setup struct{ Token string }
	api(t, re.Handler(), "", "POST", "/api/setup", `{"name":"reader","password":"password123"}`, &setup)
	if _, err := re.ImportFile(ctx, book); err != nil { // on both sides
		t.Fatal(err)
	}
	onServer, err := re.ImportFile(ctx, epub) // only on the server
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	le := startEngine(t, dir)
	tok, _ := le.LocalSession(ctx)
	if _, err := le.ImportFile(ctx, book); err != nil {
		t.Fatal(err)
	}
	here, err := le.ImportFile(ctx, cbz) // only here
	if err != nil {
		t.Fatal(err)
	}
	m := New(dir, le, tok, "test", credentials.Open(dir), log)
	t.Cleanup(m.Close)
	var autoDown, autoUp atomic.Bool
	m.SetAuto(func() (bool, bool) { return autoDown.Load(), autoUp.Load() })
	if _, err := m.StartDownload(ctx, onServer.ID); err == nil {
		t.Fatal("a download without a server")
	}
	if _, err := m.Connect(ctx, srv.URL, "reader", "password123"); err != nil {
		t.Fatal(err)
	}
	v, err := m.Books(ctx)
	if err != nil || !v.Connected || v.Error != "" {
		t.Fatalf("%+v %v", v, err)
	}
	if len(v.Remote) != 1 || v.Remote[0].ID != onServer.ID || len(v.LocalOnly) != 1 || v.LocalOnly[0] != here.ID ||
		len(v.Linked) != 1 {
		t.Fatalf("before: %+v", v)
	}

	// Down.
	if _, err := m.StartDownload(ctx, onServer.ID); err != nil {
		t.Fatal(err)
	}
	d := waitTransfer(t, m, Download, onServer.ID)
	if d.State != TransferDone || d.LocalID == "" || d.Done != d.Total || d.Total <= 0 {
		t.Fatalf("download %+v", d)
	}
	// Up.
	if _, err := m.StartUpload(ctx, here.ID); err != nil {
		t.Fatal(err)
	}
	if u := waitTransfer(t, m, Upload, here.ID); u.State != TransferDone || u.Done != u.Total {
		t.Fatalf("upload %+v", u)
	}
	v, _ = m.Books(ctx)
	if len(v.Remote) != 0 || len(v.LocalOnly) != 0 || len(v.Linked) != 3 {
		t.Fatalf("after: %+v", v)
	}
	if _, err := m.StartUpload(ctx, here.ID); err == nil {
		t.Fatal("uploaded twice")
	}
	var lb struct{ Books []map[string]any }
	api(t, le.Handler(), tok, "GET", "/api/books", "", &lb)
	var rb struct{ Books []map[string]any }
	api(t, re.Handler(), setup.Token, "GET", "/api/books", "", &rb)
	if len(lb.Books) != 3 || len(rb.Books) != 3 {
		t.Fatalf("no duplicates: %d here, %d on the server", len(lb.Books), len(rb.Books))
	}
	// Linked: a note on the downloaded book reaches the server's copy.
	api(t, le.Handler(), tok, "POST", "/api/books/"+d.LocalID+"/annotations", `{"id":"n-dl","locator":"cfi(1)","body":"下载后写的"}`, nil)
	waitFor(t, "note on the server's copy", func() bool {
		var out struct{ Annotations []map[string]any }
		api(t, re.Handler(), setup.Token, "GET", "/api/books/"+onServer.ID+"/annotations", "", &out)
		return len(out.Annotations) == 1
	})

	// Automatic: a new book on the server comes down by itself once the setting is on.
	autoDown.Store(true)
	fresh, err := re.ImportFile(ctx, cbz2)
	if err != nil {
		t.Fatal(err)
	}
	m.AutoNow()
	if a := waitTransfer(t, m, Download, fresh.ID); a.State != TransferDone || !a.Auto {
		t.Fatalf("automatic download %+v", a)
	}
	// A failed transfer says why.
	api(t, re.Handler(), setup.Token, "DELETE", "/api/books/"+fresh.ID, "", nil)
	if _, err := m.StartDownload(ctx, fresh.ID); err == nil {
		t.Fatal("download of a book the server no longer has")
	}
	if err := m.Disconnect(ctx); err != nil {
		t.Fatal(err)
	}
	if entries, _ := os.ReadDir(filepath.Join(dir, "transfers")); len(entries) != 0 {
		t.Fatalf("temporary files left: %v", entries)
	}
}

func TestFileName(t *testing.T) {
	for _, c := range []struct{ name, title, format, want string }{
		{"呐喊.epub", "x", "epub", "呐喊.epub"},
		{"", "呐喊（选）", "epub", "呐喊（选）.epub"},
		{"../../etc/passwd", "t", "txt", "passwd.txt"},
		{"a:b?.cbz", "t", "cbz", "a_b_.cbz"},
		{".hidden", "书", "pdf", "书.pdf"},
	} {
		if got := fileName(c.name, c.title, c.format); got != c.want {
			t.Errorf("fileName(%q) = %q, want %q", c.name, got, c.want)
		}
	}
}
