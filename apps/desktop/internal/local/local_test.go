package local

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/cookiejar"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"
)

// examples is the sample library shipped in the repository.
var examples = filepath.Join("..", "..", "..", "..", "examples", "library")

var (
	epub = filepath.Join(examples, "小说", "呐喊（选）.epub")
	cbz  = filepath.Join(examples, "漫画", "雨停之前 第12话.cbz")
)

func start(t *testing.T, dir string) *App {
	t.Helper()
	a, err := Start(context.Background(), Options{DataDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = a.Close() })
	return a
}

func TestDataDir(t *testing.T) {
	env := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	home := func() (string, error) { return "/home/u", nil }
	conf := func() (string, error) { return "/conf", nil }
	xdg, _ := filepath.Abs("xdg") // absolute on this OS
	cases := []struct {
		goos string
		env  map[string]string
		want string
	}{
		{"linux", nil, filepath.Join("/home/u", ".local", "share", "Qingjian")},
		{"linux", map[string]string{"XDG_DATA_HOME": xdg}, filepath.Join(xdg, "Qingjian")},
		{"linux", map[string]string{"XDG_DATA_HOME": "relative"}, filepath.Join("/home/u", ".local", "share", "Qingjian")},
		{"darwin", nil, filepath.Join("/conf", "Qingjian")},
		{"windows", map[string]string{"LOCALAPPDATA": `C:\Users\u\AppData\Local`}, filepath.Join(`C:\Users\u\AppData\Local`, "Qingjian")},
		{"windows", nil, filepath.Join("/conf", "Qingjian")},
	}
	for _, c := range cases {
		got, err := dataDir(c.goos, env(c.env), home, conf)
		if err != nil || got != c.want {
			t.Errorf("%s %v: %q %v, want %q", c.goos, c.env, got, err, c.want)
		}
	}
	abs, _ := filepath.Abs("portable")
	if got, _ := dataDir("linux", env(map[string]string{EnvDataDir: "portable"}), home, conf); got != abs {
		t.Errorf("override %q want %q", got, abs)
	}
	if d, err := DataDir(); err != nil || filepath.Base(d) != AppDirName {
		t.Errorf("DataDir %q %v", d, err)
	}
}

func TestStartCloseAndReopen(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "数据 dir")
	a, err := Start(context.Background(), Options{DataDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{"db.sqlite", "secret.key", "cache", "covers"} {
		if _, err := os.Stat(filepath.Join(dir, f)); err != nil {
			t.Errorf("%s: %v", f, err)
		}
	}
	opened := a.Open(context.Background(), "", []string{epub, cbz})
	if len(opened) != 2 || opened[0].Error != "" || opened[1].Error != "" {
		t.Fatalf("open %+v", opened)
	}
	if !strings.HasPrefix(opened[0].Route, "/read/") || opened[1].Type != "comic" || !strings.HasPrefix(opened[1].Route, "/comic/") {
		t.Fatalf("routes %+v", opened)
	}
	if LastRoute(opened) != opened[1].Route {
		t.Fatalf("last %q", LastRoute(opened))
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	if err := a.Close(); err != nil { // twice is fine
		t.Fatal(err)
	}

	// Same directory again: the same book is found, not imported twice.
	b := start(t, dir)
	again := b.Open(context.Background(), "", []string{epub})
	if again[0].BookID != opened[0].BookID || !again[0].Existed {
		t.Fatalf("reopen %+v vs %+v", again[0], opened[0])
	}
}

func TestOpenRelativeFoldersAndErrors(t *testing.T) {
	a := start(t, t.TempDir())
	abs, _ := filepath.Abs(examples)
	ctx := context.Background()
	out := a.Open(ctx, abs, []string{filepath.Join("小说", "呐喊（选）.epub"), "missing.epub", "."})
	if out[0].Error != "" || out[0].BookID == "" || out[0].Path != filepath.Join(abs, "小说", "呐喊（选）.epub") {
		t.Fatalf("relative %+v", out[0])
	}
	if out[1].Error == "" || out[1].Route != "" {
		t.Fatalf("missing %+v", out[1])
	}
	if out[2].Error != "" || out[2].Library == "" || out[2].Route != "/" {
		t.Fatalf("folder %+v", out[2])
	}
	if LastRoute(out) != "/" || LastRoute(out[1:2]) != "" {
		t.Fatal("LastRoute")
	}
	doc := filepath.Join(t.TempDir(), "x.docx")
	_ = os.WriteFile(doc, []byte("PK"), 0o600)
	if o := a.Open(ctx, "", []string{doc}); o[0].Error == "" {
		t.Fatalf("docx %+v", o[0])
	}
}

func TestStartBadDataDir(t *testing.T) {
	f := filepath.Join(t.TempDir(), "file")
	_ = os.WriteFile(f, nil, 0o600)
	if _, err := Start(context.Background(), Options{DataDir: filepath.Join(f, "sub")}); err == nil {
		t.Fatal("started inside a file")
	}
}

type fakeNative struct {
	folder string
	opened *[]string
}

func (f fakeNative) PickFolder() (string, error) { return f.folder, nil }
func (f fakeNative) HasTray() bool               { return true }
func (f fakeNative) OpenURL(u string) error {
	if f.opened != nil {
		*f.opened = append(*f.opened, u)
	}
	return nil
}

func browser(t *testing.T) *http.Client {
	jar, _ := cookiejar.New(nil)
	return &http.Client{Jar: jar, Timeout: 30 * time.Second}
}

func get(t *testing.T, c *http.Client, method, url string) (int, string, http.Header) {
	t.Helper()
	req, _ := http.NewRequest(method, url, nil)
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b), res.Header
}

func TestServerLocalSessionWithoutSignIn(t *testing.T) {
	a := start(t, t.TempDir())
	if _, err := Serve(a, "0.0.0.0:0", "test", nil); err == nil {
		t.Fatal("listened on all interfaces")
	}
	lib, _ := filepath.Abs(examples)
	s, err := Serve(a, "", "v-test", fakeNative{folder: lib})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	if !strings.HasPrefix(s.Base(), "http://127.0.0.1:") {
		t.Fatalf("base %s", s.Base())
	}

	// Without the launch secret nothing is served.
	anon := browser(t)
	if code, _, _ := get(t, anon, "GET", s.URL("/api/auth/me")); code != 403 {
		t.Fatalf("anon %d", code)
	}
	if code, _, _ := get(t, anon, "GET", s.Base()+"/?"+SecretParam+"=wrong"); code != 403 {
		t.Fatalf("wrong secret %d", code)
	}
	// A foreign Host (DNS rebinding) is refused even with the secret.
	req, _ := http.NewRequest("GET", s.LaunchURL("/"), nil)
	req.Host = "evil.example:80"
	hres, err := anon.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_ = hres.Body.Close()
	if hres.StatusCode != 403 {
		t.Fatalf("host %d", hres.StatusCode)
	}

	// The window's first URL signs it in and lands on the shelf: no setup,
	// no login.
	c := browser(t)
	code, body, _ := get(t, c, "GET", s.LaunchURL("/read/x?at=1"))
	if code != 200 || !strings.Contains(body, `<script src="`+ScriptPath+`"></script></head>`) {
		t.Fatalf("launch %d %.300s", code, body)
	}
	var me struct{ User struct{ Name, Role string } }
	_, body, _ = get(t, c, "GET", s.URL("/api/auth/me"))
	if err := json.Unmarshal([]byte(body), &me); err != nil || me.User.Name != "local" || me.User.Role != "admin" {
		t.Fatalf("me %s", body)
	}
	if _, body, _ = get(t, c, "GET", s.URL("/api/setup")); !strings.Contains(body, `"needsSetup":false`) {
		t.Fatalf("setup %s", body)
	}
	// Signing out is a no-op: the next request is still signed in.
	if code, _, _ := get(t, c, "POST", s.URL("/api/auth/logout")); code != 204 {
		t.Fatalf("logout %d", code)
	}
	if code, _, _ := get(t, c, "GET", s.URL("/api/auth/me")); code != 200 {
		t.Fatalf("after logout %d", code)
	}
	_, body, h := get(t, c, "GET", s.URL(ScriptPath))
	if !strings.HasPrefix(body, "window.__QINGJIAN_DESKTOP__={") || !strings.Contains(body, `"native":true`) ||
		!strings.Contains(h.Get("Content-Type"), "javascript") {
		t.Fatalf("script %s", body)
	}
	// JSON and assets are not touched.
	if _, body, _ = get(t, c, "GET", s.URL("/api/health")); strings.Contains(body, ScriptPath) {
		t.Fatal("injected into JSON")
	}

	// The native folder dialog fills the library path.
	var res PickResult
	_, body, _ = get(t, c, "POST", s.URL("/desktop/api/pick-folder"))
	if err := json.Unmarshal([]byte(body), &res); err != nil || res.Cancelled || res.Path != lib {
		t.Fatalf("pick-folder %s", body)
	}
	if code, _, _ := get(t, c, "GET", s.URL("/desktop/api/pick-folder")); code != 405 {
		t.Fatalf("GET pick-folder %d", code)
	}
	if code, _, _ := get(t, c, "GET", s.URL("/desktop/api/nope")); code != 404 {
		t.Fatalf("unknown %d", code)
	}
	if code, body, _ := get(t, c, "GET", s.URL("/desktop/api/info")); code != 200 || !strings.Contains(body, `"version":"v-test"`) {
		t.Fatalf("info %d %s", code, body)
	}
}

func TestServerHeadlessHasNoDialogs(t *testing.T) {
	a := start(t, t.TempDir())
	s, err := Serve(a, "127.0.0.1:0", "test", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	c := browser(t)
	get(t, c, "GET", s.LaunchURL(""))
	if code, _, _ := get(t, c, "POST", s.URL("/desktop/api/pick-folder")); code != 501 {
		t.Fatalf("headless dialogs %d", code)
	}
	if _, body, _ := get(t, c, "GET", s.URL(ScriptPath)); !strings.Contains(body, `"native":false`) {
		t.Fatalf("script %s", body)
	}
}

func TestSingleInstanceHandsOver(t *testing.T) {
	dir := t.TempDir()
	first, err := Claim(dir, Message{Args: []string{"a.epub"}})
	if err != nil {
		t.Fatal(err)
	}
	got := make(chan Message, 2)
	first.Serve(func(m Message) { got <- m })

	if _, err := Claim(dir, Message{Args: []string{"书.epub", "/x/漫画.cbz"}, Dir: "/work"}); !errors.Is(err, ErrForwarded) {
		t.Fatalf("second: %v", err)
	}
	select {
	case m := <-got:
		if len(m.Args) != 2 || m.Args[0] != "书.epub" || m.Dir != "/work" {
			t.Fatalf("message %+v", m)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("no message")
	}
	first.Close()
	first.Close()
	if _, err := os.Stat(SocketPath(dir)); !os.IsNotExist(err) {
		t.Fatalf("socket left: %v", err)
	}
	// After the first quits, the next launch becomes the instance.
	next, err := Claim(dir, Message{})
	if err != nil {
		t.Fatal(err)
	}
	next.Close()
}

func TestSingleInstanceStaleSocketAndRace(t *testing.T) {
	dir := t.TempDir()
	// A crash leaves the socket file behind.
	if err := os.WriteFile(SocketPath(dir), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	inst, err := Claim(dir, Message{})
	if err != nil {
		t.Fatalf("stale: %v", err)
	}
	var mu sync.Mutex
	n := 0
	inst.Serve(func(Message) { mu.Lock(); n++; mu.Unlock() })
	defer inst.Close()

	// Several launches at once all reach the one instance.
	var wg sync.WaitGroup
	errs := make(chan error, 5)
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := Claim(dir, Message{Args: []string{"x"}})
			errs <- err
		}()
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if !errors.Is(err, ErrForwarded) {
			t.Fatalf("concurrent: %v", err)
		}
	}
	deadline := time.Now().Add(5 * time.Second)
	for {
		mu.Lock()
		done := n == 5
		mu.Unlock()
		if done {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("handled %d of 5", n)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func TestSocketPathLong(t *testing.T) {
	short := SocketPath("/d")
	if short != filepath.Join("/d", "instance.sock") {
		t.Fatal(short)
	}
	long := SocketPath("/" + strings.Repeat("长", 60))
	if filepath.Dir(long) != filepath.Clean(os.TempDir()) || len(long) > 120 || long == SocketPath("/"+strings.Repeat("短", 60)) {
		t.Fatalf("long %s", long)
	}
	if runtime.GOOS == "windows" {
		t.Skip()
	}
}

func TestParseArgs(t *testing.T) {
	a, err := ParseArgs([]string{"-psn_0_12345", "--data", "/d", "书.epub", "dir"}, io.Discard)
	if err != nil || a.DataDir != "/d" || len(a.Paths) != 2 || a.Paths[0] != "书.epub" {
		t.Fatalf("%+v %v", a, err)
	}
	a, err = ParseArgs([]string{"--serve", "127.0.0.1:1", "--version"}, io.Discard)
	if err != nil || a.Serve != "127.0.0.1:1" || !a.Version || len(a.Paths) != 0 {
		t.Fatalf("%+v %v", a, err)
	}
	var out strings.Builder
	if _, err := ParseArgs([]string{"-h"}, &out); !errors.Is(err, ErrHelp) || !strings.Contains(out.String(), "usage: qingjian-desktop") {
		t.Fatalf("help %v %q", err, out.String())
	}
	if _, err := ParseArgs([]string{"--nope"}, io.Discard); err == nil {
		t.Fatal("unknown flag")
	}
}

func TestWithLoopback(t *testing.T) {
	for in, want := range map[string]string{
		"":                        "127.0.0.1,localhost,::1",
		"example.com":             "example.com,127.0.0.1,localhost,::1",
		"localhost, 127.0.0.1":    "localhost, 127.0.0.1,::1",
		"*":                       "*",
		"127.0.0.1,localhost,::1": "127.0.0.1,localhost,::1",
	} {
		if got := withLoopback(in); got != want {
			t.Errorf("%q: %q want %q", in, got, want)
		}
	}
	if runtime.GOOS == "windows" {
		// Environment names are case-insensitive on Windows: no_proxy and
		// NO_PROXY are one variable, and the second pass must not add the
		// loopback hosts twice.
		t.Setenv("NO_PROXY", "corp.example")
		BypassProxyForLoopback()
		if os.Getenv("no_proxy") != "corp.example,127.0.0.1,localhost,::1" || os.Getenv("NO_PROXY") != os.Getenv("no_proxy") {
			t.Fatal(os.Getenv("no_proxy"), os.Getenv("NO_PROXY"))
		}
		return
	}
	t.Setenv("no_proxy", "corp.example")
	t.Setenv("NO_PROXY", "")
	BypassProxyForLoopback()
	if os.Getenv("no_proxy") != "corp.example,127.0.0.1,localhost,::1" || os.Getenv("NO_PROXY") != "127.0.0.1,localhost,::1" {
		t.Fatal(os.Getenv("no_proxy"), os.Getenv("NO_PROXY"))
	}
}
