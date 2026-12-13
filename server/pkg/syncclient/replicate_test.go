package syncclient_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/config"
	"github.com/bishuan/Qingjian/server/pkg/engine"
	"github.com/bishuan/Qingjian/server/pkg/syncclient"
)

const book = "../../../examples/library/小说/《背影》朱自清.txt"

func start(t *testing.T) *engine.Engine {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	cfg.CacheDir, cfg.Watch = filepath.Join(cfg.DataDir, "cache"), false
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

type sides struct {
	ctx           context.Context
	local, remote *syncclient.Client
	localE        *engine.Engine
	localBook     string
	remoteBook    string
	st            syncclient.State
}

func setup(t *testing.T) *sides {
	t.Helper()
	ctx := context.Background()
	le, re := start(t), start(t)
	tok, err := le.LocalSession(ctx)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(re.Handler())
	t.Cleanup(srv.Close)
	res, err := http.Post(srv.URL+"/api/setup", "application/json", strings.NewReader(`{"name":"admin","password":"password123"}`))
	if err != nil {
		t.Fatal(err)
	}
	_ = res.Body.Close()
	remote := &syncclient.Client{Base: srv.URL}
	if _, err := remote.Login(ctx, "admin", "password123"); err != nil {
		t.Fatal(err)
	}
	lb, err := le.ImportFile(ctx, book)
	if err != nil {
		t.Fatal(err)
	}
	rb, err := re.ImportFile(ctx, book)
	if err != nil {
		t.Fatal(err)
	}
	return &sides{ctx: ctx, localE: le, local: &syncclient.Client{Base: "http://local", Token: tok, HTTP: syncclient.InProcess(le.Handler())},
		remote: remote, localBook: lb.ID, remoteBook: rb.ID}
}

func (s *sides) run(t *testing.T) syncclient.Result {
	t.Helper()
	books, err := s.localE.LocalBooks(s.ctx)
	if err != nil {
		t.Fatal(err)
	}
	m := map[string]string{}
	for _, b := range books {
		m[b.ID] = b.Hash
	}
	res, err := syncclient.Replicate(s.ctx, s.local, s.remote, "desktop-test", m, &s.st)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func call(t *testing.T, c *syncclient.Client, method, path, body string, out any) {
	t.Helper()
	req, _ := http.NewRequest(method, c.Base+path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.Token)
	hc := c.HTTP
	if hc == nil {
		hc = http.DefaultClient
	}
	res, err := hc.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode > 299 {
		t.Fatalf("%s %s: %d", method, path, res.StatusCode)
	}
	if out != nil {
		if err := json.NewDecoder(res.Body).Decode(out); err != nil {
			t.Fatal(err)
		}
	}
}

type annotation struct {
	ID     string `json:"id"`
	BookID string `json:"bookId"`
	Body   string `json:"body"`
	Tags   []string
}

func annotations(t *testing.T, c *syncclient.Client, book string) []annotation {
	var out struct {
		Annotations []annotation `json:"annotations"`
	}
	call(t, c, "GET", "/api/books/"+book+"/annotations", "", &out)
	return out.Annotations
}

func TestReplicateBothWays(t *testing.T) {
	s := setup(t)
	if r := s.run(t); r.Linked != 1 {
		t.Fatalf("linked %+v", r)
	}
	// Local note and progress go up, mapped to the remote book.
	call(t, s.local, "POST", "/api/books/"+s.localBook+"/annotations",
		`{"id":"n1","locator":"cfi(1)","quote":"背影","body":"本机写的"}`, nil)
	call(t, s.local, "PUT", "/api/books/"+s.localBook+"/progress", `{"locator":"cfi(2)","percent":0.4}`, nil)
	if r := s.run(t); r.Up != 2 {
		t.Fatalf("up %+v", r)
	}
	if a := annotations(t, s.remote, s.remoteBook); len(a) != 1 || a[0].Body != "本机写的" || a[0].BookID != s.remoteBook {
		t.Fatalf("remote annotations %+v", a)
	}
	var rb struct {
		Progress struct {
			Percent float64 `json:"percent"`
		} `json:"progress"`
	}
	call(t, s.remote, "GET", "/api/books/"+s.remoteBook, "", &rb)
	if rb.Progress.Percent != 0.4 {
		t.Fatalf("remote progress %+v", rb)
	}
	// Nothing echoes back.
	if r := s.run(t); r.Up != 0 || r.Down != 0 {
		t.Fatalf("echo %+v", r)
	}

	// A remote edit and an idea come down.
	time.Sleep(5 * time.Millisecond)
	call(t, s.remote, "PATCH", "/api/annotations/n1", `{"body":"服务器改的"}`, nil)
	call(t, s.remote, "POST", "/api/ideas", `{"id":"i1","body":"一个灵感","bookId":"`+s.remoteBook+`"}`, nil)
	if r := s.run(t); r.Down != 2 {
		t.Fatalf("down %+v", r)
	}
	if a := annotations(t, s.local, s.localBook); len(a) != 1 || a[0].Body != "服务器改的" {
		t.Fatalf("local annotations %+v", a)
	}
	var ideas struct {
		Ideas []struct {
			ID     string `json:"id"`
			BookID string `json:"bookId"`
		} `json:"ideas"`
	}
	call(t, s.local, "GET", "/api/ideas", "", &ideas)
	if len(ideas.Ideas) != 1 || ideas.Ideas[0].BookID != s.localBook {
		t.Fatalf("local ideas %+v", ideas)
	}

	// Edited on both sides: the newer wins everywhere, the older is a conflict copy.
	time.Sleep(5 * time.Millisecond)
	call(t, s.remote, "PATCH", "/api/annotations/n1", `{"body":"服务器再改"}`, nil)
	time.Sleep(5 * time.Millisecond)
	call(t, s.local, "PATCH", "/api/annotations/n1", `{"body":"本机再改"}`, nil)
	s.run(t)
	s.run(t)
	for _, c := range []*syncclient.Client{s.local, s.remote} {
		b := s.localBook
		if c == s.remote {
			b = s.remoteBook
		}
		a := annotations(t, c, b)
		bodies := map[string]bool{}
		for _, x := range a {
			bodies[x.Body] = true
		}
		if len(a) != 2 || !bodies["本机再改"] || !bodies["服务器再改"] {
			t.Fatalf("after conflict %s: %+v", c.Base, a)
		}
	}

	// A delete travels too.
	call(t, s.local, "DELETE", "/api/annotations/n1", "", nil)
	s.run(t)
	for _, x := range annotations(t, s.remote, s.remoteBook) {
		if x.ID == "n1" {
			t.Fatalf("n1 not deleted on the remote")
		}
	}
}

func TestNormalizeBase(t *testing.T) {
	for in, want := range map[string]string{
		"reader.example.com:8080":        "http://reader.example.com:8080",
		" https://r.example.com/qj/ ":    "https://r.example.com/qj",
		"https://r.example.com/?x=1#top": "https://r.example.com",
	} {
		if got, err := syncclient.NormalizeBase(in); err != nil || got != want {
			t.Errorf("NormalizeBase(%q) = %q, %v; want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"", "ftp://x", "http://user:pw@x", "http://"} {
		if _, err := syncclient.NormalizeBase(bad); err == nil {
			t.Errorf("NormalizeBase(%q) accepted", bad)
		}
	}
}

func TestReplicateGroupsPrefsReading(t *testing.T) {
	s := setup(t)
	s.run(t)
	day := time.Now().Format("2006-01-02")

	// A local group with the book in it, a preference and reading time on
	// the desktop go up.
	call(t, s.local, "POST", "/api/groups", `{"id":"g1","name":"在读"}`, nil)
	call(t, s.local, "PUT", "/api/groups/g1/books/"+s.localBook, "", nil)
	call(t, s.local, "PUT", "/api/prefs", `{"prefs":{"reader.fontSize":{"value":22}}}`, nil)
	call(t, s.local, "PUT", "/api/books/"+s.localBook+"/progress",
		`{"locator":"cfi(3)","percent":0.3,"deviceId":"desk","readSeconds":120,"day":"`+day+`"}`, nil)
	// The phone read on the server.
	call(t, s.remote, "PUT", "/api/books/"+s.remoteBook+"/progress",
		`{"locator":"cfi(4)","percent":0.5,"deviceId":"phone","readSeconds":300,"day":"`+day+`"}`, nil)
	s.run(t)
	s.run(t)

	type groups struct {
		Groups []struct {
			ID      string   `json:"id"`
			Name    string   `json:"name"`
			BookIDs []string `json:"bookIds"`
		} `json:"groups"`
	}
	var rg groups
	call(t, s.remote, "GET", "/api/groups", "", &rg)
	if len(rg.Groups) != 1 || rg.Groups[0].Name != "在读" || len(rg.Groups[0].BookIDs) != 1 || rg.Groups[0].BookIDs[0] != s.remoteBook {
		t.Fatalf("remote groups %+v", rg)
	}
	var prefs struct {
		Prefs map[string]struct {
			Value any `json:"value"`
		} `json:"prefs"`
	}
	call(t, s.remote, "GET", "/api/prefs", "", &prefs)
	if v, _ := prefs.Prefs["reader.fontSize"].Value.(float64); v != 22 {
		t.Fatalf("remote prefs %+v", prefs)
	}
	// Each device counted once on both sides: 120 + 300.
	for _, c := range []*syncclient.Client{s.local, s.remote} {
		var st struct {
			WeekSeconds int `json:"weekSeconds"`
		}
		call(t, c, "GET", "/api/stats", "", &st)
		if st.WeekSeconds != 420 {
			t.Fatalf("%s week seconds %d, want 420", c.Base, st.WeekSeconds)
		}
	}
	if r := s.run(t); r.Up != 0 || r.Down != 0 {
		t.Fatalf("echo %+v", r)
	}

	// Taken out of the group and the group renamed on the server: both come down.
	time.Sleep(5 * time.Millisecond)
	call(t, s.remote, "DELETE", "/api/groups/g1/books/"+s.remoteBook, "", nil)
	call(t, s.remote, "PATCH", "/api/groups/g1", `{"name":"读完"}`, nil)
	call(t, s.remote, "PUT", "/api/prefs", `{"prefs":{"reader.theme":{"value":"night"}}}`, nil)
	if r := s.run(t); r.Down != 3 {
		t.Fatalf("down %+v", r)
	}
	var lg groups
	call(t, s.local, "GET", "/api/groups", "", &lg)
	if len(lg.Groups) != 1 || lg.Groups[0].Name != "读完" || len(lg.Groups[0].BookIDs) != 0 {
		t.Fatalf("local groups %+v", lg)
	}
	call(t, s.local, "GET", "/api/prefs", "", &prefs)
	if v, _ := prefs.Prefs["reader.theme"].Value.(string); v != "night" {
		t.Fatalf("local prefs %+v", prefs)
	}

	// A deleted group goes away on the other side.
	call(t, s.local, "DELETE", "/api/groups/g1", "", nil)
	s.run(t)
	call(t, s.remote, "GET", "/api/groups", "", &rg)
	if len(rg.Groups) != 0 {
		t.Fatalf("remote groups after delete %+v", rg)
	}
}

// A rename on the desktop and a reorder on the server (another device) made
// between two runs both survive, on both sides.
func TestReplicateGroupRenameVsReorder(t *testing.T) {
	s := setup(t)
	call(t, s.local, "POST", "/api/groups", `{"id":"g1","name":"在读","position":1}`, nil)
	s.run(t)
	time.Sleep(5 * time.Millisecond)
	call(t, s.local, "PATCH", "/api/groups/g1", `{"name":"正在读"}`, nil)
	time.Sleep(5 * time.Millisecond)
	call(t, s.remote, "PATCH", "/api/groups/g1", `{"position":9}`, nil)
	s.run(t)
	s.run(t)
	type groups struct {
		Groups []struct {
			Name     string  `json:"name"`
			Position float64 `json:"position"`
		} `json:"groups"`
	}
	for _, c := range []*syncclient.Client{s.local, s.remote} {
		var g groups
		call(t, c, "GET", "/api/groups", "", &g)
		if len(g.Groups) != 1 || g.Groups[0].Name != "正在读" || g.Groups[0].Position != 9 {
			t.Fatalf("%s: %+v", c.Base, g)
		}
	}
	if r := s.run(t); r.Up != 0 || r.Down != 0 {
		t.Fatalf("echo %+v", r)
	}
}
