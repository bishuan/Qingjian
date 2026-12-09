package engine

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/config"
	"github.com/bishuan/Qingjian/server/internal/metadata"
)

type client struct {
	t    *testing.T
	base string
	c    *http.Client
}

func (c *client) do(method, path string, body any, want int) map[string]any {
	c.t.Helper()
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, c.base+path, r)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	data, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		c.t.Fatalf("%s %s: status %d want %d: %s", method, path, res.StatusCode, want, data)
	}
	out := map[string]any{}
	_ = json.Unmarshal(data, &out)
	return out
}

func makeLibrary(t *testing.T, dir string) {
	t.Helper()
	var cover bytes.Buffer
	_ = jpeg.Encode(&cover, image.NewRGBA(image.Rect(0, 0, 60, 90)), nil)
	var ep bytes.Buffer
	if err := metadata.BuildEPUB(&ep, metadata.EPUBSpec{Title: "示例小说", Authors: []string{"佚名"}, Lang: "zh", Cover: cover.Bytes(),
		Sections: []metadata.TextSection{{Title: "第一章", Paras: []string{"正文"}}}}); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "novel.epub"), ep.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	var cbz bytes.Buffer
	zw := zip.NewWriter(&cbz)
	for _, n := range []string{"01.jpg", "02.jpg"} {
		w, _ := zw.Create(n)
		_ = jpeg.Encode(w, image.NewRGBA(image.Rect(0, 0, 1200, 1800)), nil)
	}
	w, _ := zw.Create("ComicInfo.xml")
	_, _ = w.Write([]byte(`<ComicInfo><Series>示例漫画</Series><Manga>YesAndRightToLeft</Manga></ComicInfo>`))
	_ = zw.Close()
	if err := os.WriteFile(filepath.Join(dir, "comic.cbz"), cbz.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "story.txt"), []byte("第一章 开始\n很久以前。"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestEndToEnd(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	cfg.CacheDir = filepath.Join(cfg.DataDir, "cache")
	cfg.Watch = false
	e, err := New(ctx, cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = e.Close() }()
	if err := e.Start(ctx); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(e.Handler())
	defer srv.Close()
	jar, _ := cookiejar.New(nil)
	c := &client{t: t, base: srv.URL, c: &http.Client{Jar: jar}}
	anon := &client{t: t, base: srv.URL, c: &http.Client{}}

	if st := c.do("GET", "/api/setup", nil, 200); st["needsSetup"] != true {
		t.Fatalf("setup status %v", st)
	}
	anon.do("GET", "/api/books", nil, 401)
	c.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "short"}, 422)
	c.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)
	anon.do("POST", "/api/setup", map[string]string{"name": "x", "password": "password123"}, 409)
	if me := c.do("GET", "/api/auth/me", nil, 200); me["user"].(map[string]any)["role"] != "admin" {
		t.Fatalf("me %v", me)
	}

	lib := t.TempDir()
	makeLibrary(t, lib)
	c.do("POST", "/api/libraries", map[string]string{"path": "books"}, 422)
	c.do("POST", "/api/libraries", map[string]string{"path": lib, "name": "示例"}, 201)

	var books []any
	for i := 0; i < 100; i++ {
		out := c.do("GET", "/api/books", nil, 200)
		books, _ = out["books"].([]any)
		if len(books) == 3 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if len(books) != 3 {
		t.Fatalf("expected 3 books, got %d", len(books))
	}
	ids := map[string]map[string]any{}
	for _, b := range books {
		m := b.(map[string]any)
		ids[m["format"].(string)] = m
	}
	novel, comic, txt := ids["epub"], ids["cbz"], ids["txt"]
	if novel["hasCover"] != true || comic["direction"] != "rtl" || comic["type"] != "comic" {
		t.Fatalf("books %v", books)
	}

	// Cover and Range download.
	res, err := c.c.Get(srv.URL + "/api/books/" + novel["id"].(string) + "/cover")
	if err != nil || res.StatusCode != 200 || res.Header.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("cover %v %v", err, res)
	}
	_ = res.Body.Close()
	req, _ := http.NewRequest("GET", srv.URL+"/api/books/"+novel["id"].(string)+"/file", nil)
	req.Header.Set("Range", "bytes=0-19")
	res, err = c.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	part, _ := io.ReadAll(res.Body)
	_ = res.Body.Close()
	if res.StatusCode != http.StatusPartialContent || len(part) != 20 || !strings.HasPrefix(string(part), "PK") {
		t.Fatalf("range: %d %d", res.StatusCode, len(part))
	}
	// TXT is served as EPUB.
	res, _ = c.c.Get(srv.URL + "/api/books/" + txt["id"].(string) + "/file")
	if res.Header.Get("Content-Type") != "application/epub+zip" {
		t.Fatalf("txt as epub: %s", res.Header.Get("Content-Type"))
	}
	_ = res.Body.Close()

	// Comic pages, scaled.
	pages := c.do("GET", "/api/books/"+comic["id"].(string)+"/pages", nil, 200)
	if len(pages["pages"].([]any)) != 2 {
		t.Fatalf("pages %v", pages)
	}
	res, _ = c.c.Get(srv.URL + "/api/books/" + comic["id"].(string) + "/pages/1?w=700")
	img, _, err := image.DecodeConfig(res.Body)
	_ = res.Body.Close()
	if err != nil || img.Width != 720 {
		t.Fatalf("scaled page width %d %v", img.Width, err)
	}
	c.do("GET", "/api/books/"+comic["id"].(string)+"/pages/5", nil, 404)

	// Progress, stale updates, bookmarks, stats.
	id := novel["id"].(string)
	c.do("GET", "/api/books/"+id+"/progress", nil, 404)
	now := time.Now().UnixMilli()
	c.do("PUT", "/api/books/"+id+"/progress", map[string]any{"locator": "epubcfi(/6/4!/4/2)", "percent": 0.5, "updatedAt": now, "readSeconds": 120, "day": time.Now().Format("2006-01-02")}, 200)
	p := c.do("PUT", "/api/books/"+id+"/progress", map[string]any{"locator": "epubcfi(/6/2)", "percent": 0.1, "updatedAt": now - 1000}, 200)
	if p["percent"] != 0.5 {
		t.Fatalf("stale progress must not win: %v", p)
	}
	shelf := c.do("GET", "/api/books", nil, 200)
	first := shelf["books"].([]any)[0].(map[string]any)
	if first["id"] != id || first["progress"] == nil {
		t.Fatalf("recently read book must come first: %v", first)
	}
	bm := c.do("POST", "/api/books/"+id+"/bookmarks", map[string]any{"locator": "epubcfi(/6/4)", "label": "第一章"}, 200)
	if l := c.do("GET", "/api/books/"+id+"/bookmarks", nil, 200)["bookmarks"].([]any); len(l) != 1 {
		t.Fatalf("bookmarks %v", l)
	}
	c.do("DELETE", "/api/bookmarks/"+bm["id"].(string), nil, 204)
	if st := c.do("GET", "/api/stats?day="+time.Now().Format("2006-01-02"), nil, 200); st["todayMinutes"] != float64(2) || st["streakDays"] != float64(1) {
		t.Fatalf("stats %v", st)
	}

	// Web UI fallback carries the CSP.
	res, _ = c.c.Get(srv.URL + "/shelf")
	if !strings.Contains(res.Header.Get("Content-Security-Policy"), "script-src 'self'") {
		t.Fatal("CSP header missing")
	}
	_ = res.Body.Close()

	c.do("POST", "/api/auth/logout", nil, 204)
	c.do("GET", "/api/books", nil, 401)
	c.do("POST", "/api/auth/login", map[string]string{"name": "admin", "password": "password123"}, 200)
	c.do("GET", "/api/books", nil, 200)
}

func TestOpenAPI(t *testing.T) {
	b, err := OpenAPI()
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(b, &doc); err != nil || doc["openapi"] != "3.1.0" {
		t.Fatalf("bad document: %v", err)
	}
}
