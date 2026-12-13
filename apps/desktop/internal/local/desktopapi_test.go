package local

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/bishuan/Qingjian/apps/desktop/internal/credentials"
	"github.com/bishuan/Qingjian/apps/desktop/internal/update"
)

func call(t *testing.T, c *http.Client, method, url, body string) (int, string) {
	t.Helper()
	req, _ := http.NewRequest(method, url, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	res, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b)
}

func TestDesktopPrefsUpdateAndSyncAPI(t *testing.T) {
	t.Setenv(credentials.EnvBackend, "file")
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"tag_name":"v99.0.0","html_url":"https://github.com/bishuan/Qingjian/releases/tag/v99.0.0"}`))
	}))
	defer gh.Close()
	t.Setenv(update.EnvEndpoint, gh.URL)

	dir := t.TempDir()
	a := start(t, dir)
	var opened []string
	s, err := Serve(a, "", "v0.3.1", fakeNative{opened: &opened})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = s.Close() }()
	c := browser(t)
	get(t, c, "GET", s.LaunchURL(""))

	// Defaults: close-to-tray off, update check on; info says there is a tray.
	if _, body := call(t, c, "GET", s.URL("/desktop/api/prefs"), ""); body != "{\"closeToTray\":false,\"checkUpdates\":true,\"autoDownload\":false,\"autoUpload\":false}\n" {
		t.Fatalf("prefs %s", body)
	}
	if _, body := call(t, c, "GET", s.URL("/desktop/api/info"), ""); !strings.Contains(body, `"tray":true`) {
		t.Fatalf("info %s", body)
	}
	if code, body := call(t, c, "PUT", s.URL("/desktop/api/prefs"), `{"closeToTray":true}`); code != 200 || !strings.Contains(body, `"closeToTray":true`) {
		t.Fatalf("put prefs %d %s", code, body)
	}
	// Saved in the data directory.
	if p, _ := openPrefs(dir); !p.Get().CloseToTray || !p.Get().CheckUpdates {
		t.Fatalf("saved %+v", p.Get())
	}

	// No check yet; then one finds the newer release and shows the notice.
	var u UpdateInfo
	_, body := call(t, c, "GET", s.URL("/desktop/api/update"), "")
	if _ = json.Unmarshal([]byte(body), &u); u.Last != nil || u.Notice {
		t.Fatalf("update before check %s", body)
	}
	a.Updates.Current = "v0.3.1"
	_, body = call(t, c, "POST", s.URL("/desktop/api/update/check"), "")
	if _ = json.Unmarshal([]byte(body), &u); !u.Notice || u.Last.Latest != "v99.0.0" {
		t.Fatalf("update %s", body)
	}
	// Dismissed: no notice for that release any more.
	call(t, c, "PUT", s.URL("/desktop/api/prefs"), `{"dismissedUpdate":"v99.0.0"}`)
	_, body = call(t, c, "GET", s.URL("/desktop/api/update"), "")
	if _ = json.Unmarshal([]byte(body), &u); u.Notice {
		t.Fatalf("dismissed %s", body)
	}

	// Only release pages open in the system browser.
	if code, _ := call(t, c, "POST", s.URL("/desktop/api/open-url"), `{"url":"https://evil.example/"}`); code != 403 {
		t.Fatalf("open evil %d", code)
	}
	if code, _ := call(t, c, "POST", s.URL("/desktop/api/open-url"), `{"url":"https://github.com/bishuan/Qingjian/releases/tag/v99.0.0"}`); code != 204 || len(opened) != 1 {
		t.Fatalf("open release %d %v", code, opened)
	}
	if code, _ := call(t, c, "GET", s.URL("/desktop/api/open-url"), ""); code != 405 {
		t.Fatalf("GET open-url %d", code)
	}

	// Connection mode starts off; a bad server is a readable error.
	if _, body := call(t, c, "GET", s.URL("/desktop/api/sync"), ""); !strings.Contains(body, `"connected":false`) || !strings.Contains(body, `"credentials":"file"`) {
		t.Fatalf("sync %s", body)
	}
	if code, body := call(t, c, "POST", s.URL("/desktop/api/sync/connect"), `{"server":"ftp://x","name":"a","password":"b"}`); code != 502 || !strings.Contains(body, "error") {
		t.Fatalf("connect %d %s", code, body)
	}
	if code, _ := call(t, c, "POST", s.URL("/desktop/api/sync/now"), ""); code != 502 {
		t.Fatalf("sync now without a server %d", code)
	}
	// Book transfers need a server; the automatic settings start off and save.
	if _, body := call(t, c, "GET", s.URL("/desktop/api/sync/books"), ""); !strings.Contains(body, `"connected":false`) {
		t.Fatalf("books %s", body)
	}
	if code, body := call(t, c, "POST", s.URL("/desktop/api/sync/download"), `{"id":"x"}`); code != 400 || !strings.Contains(body, "没有连接") {
		t.Fatalf("download without a server %d %s", code, body)
	}
	if code, _ := call(t, c, "GET", s.URL("/desktop/api/sync/upload"), ""); code != 405 {
		t.Fatalf("GET upload %d", code)
	}
	if _, body := call(t, c, "GET", s.URL("/desktop/api/sync/transfers"), ""); body != "{\"transfers\":[]}\n" {
		t.Fatalf("transfers %s", body)
	}
	if code, body := call(t, c, "PUT", s.URL("/desktop/api/prefs"), `{"autoDownload":true}`); code != 200 ||
		!strings.Contains(body, `"autoDownload":true,"autoUpload":false`) {
		t.Fatalf("auto download %d %s", code, body)
	}
	if code, _ := call(t, c, "POST", s.URL("/desktop/api/sync/disconnect"), ""); code != 200 {
		t.Fatalf("disconnect %d", code)
	}
}

func TestCheckUpdatesLaterRespectsOptOut(t *testing.T) {
	a := start(t, t.TempDir())
	off := false
	if _, err := a.Prefs.Update(PrefsPatch{CheckUpdates: &off}); err != nil {
		t.Fatal(err)
	}
	a.Updates.Endpoint = "http://127.0.0.1:1/never"
	a.CheckUpdatesLater(context.Background(), 0)
	if a.Updates.Last() != nil {
		t.Fatal("checked although turned off")
	}
}
