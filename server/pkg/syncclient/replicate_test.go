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
