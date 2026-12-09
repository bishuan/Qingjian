package engine

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/jpeg"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/auth"
	"github.com/bishuan/Qingjian/server/internal/config"
	"github.com/bishuan/Qingjian/server/internal/metadata"
	"github.com/bishuan/Qingjian/server/internal/store"
)

// upload streams one file as multipart/form-data through an io.Pipe.
func (c *client) upload(name string, data []byte, want int) map[string]any {
	c.t.Helper()
	pr, pw := io.Pipe()
	mw := multipart.NewWriter(pw)
	go func() {
		_ = mw.WriteField("note", "ignored field before the file")
		fw, err := mw.CreateFormFile("file", name)
		if err == nil {
			_, err = fw.Write(data)
		}
		if err == nil {
			err = mw.Close()
		}
		_ = pw.CloseWithError(err)
	}()
	req, _ := http.NewRequest(http.MethodPost, c.base+"/api/books/upload", pr)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	res, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		c.t.Fatalf("upload %q: status %d want %d: %s", name, res.StatusCode, want, body)
	}
	out := map[string]any{}
	_ = json.Unmarshal(body, &out)
	return out
}

func testEPUB(t *testing.T, title string) []byte {
	t.Helper()
	var cover bytes.Buffer
	_ = jpeg.Encode(&cover, image.NewRGBA(image.Rect(0, 0, 60, 90)), nil)
	var ep bytes.Buffer
	if err := metadata.BuildEPUB(&ep, metadata.EPUBSpec{Title: title, Authors: []string{"作者"}, Lang: "zh", Cover: cover.Bytes(),
		Sections: []metadata.TextSection{{Title: "第一章", Paras: []string{title}}}}); err != nil {
		t.Fatal(err)
	}
	return ep.Bytes()
}

func testCBZ(t *testing.T) []byte {
	t.Helper()
	var cbz bytes.Buffer
	zw := zip.NewWriter(&cbz)
	for _, n := range []string{"01.jpg", "02.jpg"} {
		w, _ := zw.Create(n)
		_ = jpeg.Encode(w, image.NewRGBA(image.Rect(0, 0, 400, 600)), nil)
	}
	_ = zw.Close()
	return cbz.Bytes()
}

func startEngine(t *testing.T, mut func(*config.Config)) (*Engine, *httptest.Server) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	cfg.CacheDir = filepath.Join(cfg.DataDir, "cache")
	cfg.Watch = false
	if mut != nil {
		mut(&cfg)
	}
	e, err := New(ctx, cfg, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = e.Close() })
	if err := e.Start(ctx); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(e.Handler())
	t.Cleanup(srv.Close)
	return e, srv
}

func newClient(t *testing.T, srv *httptest.Server) *client {
	jar, _ := cookiejar.New(nil)
	return &client{t: t, base: srv.URL, c: &http.Client{Jar: jar}}
}

func TestUpload(t *testing.T) {
	browseRoot := t.TempDir()
	e, srv := startEngine(t, func(c *config.Config) {
		c.MaxUploadSize = 256 << 10
		c.BrowseRoot = browseRoot
	})
	admin := newClient(t, srv)
	admin.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)

	// A member account can upload too.
	hash, _ := auth.HashPassword("password456")
	if err := e.store.CreateUser(context.Background(), &store.User{Name: "reader", PasswordHash: hash, Role: "member"}); err != nil {
		t.Fatal(err)
	}
	member := newClient(t, srv)
	member.do("POST", "/api/auth/login", map[string]string{"name": "reader", "password": "password456"}, 200)
	anon := &client{t: t, base: srv.URL, c: &http.Client{}}
	anon.upload("x.epub", testEPUB(t, "匿名"), 401)

	st := member.do("GET", "/api/uploads/settings", nil, 200)
	if st["maxBytes"] != float64(256<<10) || !st["target"].(map[string]any)["isDefault"].(bool) {
		t.Fatalf("settings %v", st)
	}
	if _, ok := st["target"].(map[string]any)["path"]; ok {
		t.Fatal("members must not see the target path")
	}

	epub := testEPUB(t, "上传的小说")
	out := member.upload("../../outside/上传的小说.epub", epub, 201)
	book := out["book"].(map[string]any)
	if out["status"] != "created" || book["title"] != "上传的小说" || book["format"] != "epub" || book["hasCover"] != true {
		t.Fatalf("created: %v", out)
	}
	uploads := filepath.Join(e.cfg.DataDir, "uploads")
	if _, err := os.Stat(filepath.Join(uploads, "上传的小说.epub")); err != nil {
		t.Fatalf("file not in the default uploads library: %v", err)
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(e.cfg.DataDir), "outside")); err == nil {
		t.Fatal("path traversal escaped the library")
	}
	libs := admin.do("GET", "/api/libraries", nil, 200)["libraries"].([]any)
	if len(libs) != 1 || libs[0].(map[string]any)["name"] != "uploads" {
		t.Fatalf("default library not registered: %v", libs)
	}

	// Same content again (under another name): the existing book, nothing stored.
	again := admin.upload("copy.epub", epub, 200)
	if again["status"] != "exists" || again["book"].(map[string]any)["id"] != book["id"] {
		t.Fatalf("duplicate: %v", again)
	}
	if _, err := os.Stat(filepath.Join(uploads, "copy.epub")); err == nil {
		t.Fatal("duplicate content was stored")
	}

	// Different content, same name: stored next to it, never overwritten.
	second := member.upload("上传的小说.epub", testEPUB(t, "第二本"), 201)
	if _, err := os.Stat(filepath.Join(uploads, "上传的小说 (2).epub")); err != nil || second["status"] != "created" {
		t.Fatalf("name collision: %v %v", err, second)
	}

	comic := member.upload("漫画.CBZ", testCBZ(t), 201)["book"].(map[string]any)
	if comic["type"] != "comic" || comic["format"] != "cbz" || comic["pageCount"] != float64(2) {
		t.Fatalf("comic %v", comic)
	}

	// Rejections leave nothing behind.
	fake := member.upload("fake.epub", append([]byte("MZ\x90\x00\x03"), make([]byte, 600)...), 422)
	if d := fake["errors"].([]any)[0].(map[string]any); d["message"] != "content_mismatch" || d["value"] != "Windows executable" {
		t.Fatalf("mismatch detail %v", fake)
	}
	member.upload("virus.exe", []byte("MZ\x90\x00"), 415)
	member.upload("empty.txt", nil, 422)
	member.upload("big.pdf", append([]byte("%PDF-1.4\n"), make([]byte, 300<<10)...), 413)
	entries, _ := os.ReadDir(uploads)
	for _, en := range entries {
		if strings.HasPrefix(en.Name(), ".") || strings.HasPrefix(en.Name(), "fake") || strings.HasPrefix(en.Name(), "big") {
			t.Fatalf("left behind: %s", en.Name())
		}
	}
	if len(entries) != 3 {
		t.Fatalf("uploads dir: %v", entries)
	}
	shelf := member.do("GET", "/api/books", nil, 200)["books"].([]any)
	if len(shelf) != 3 {
		t.Fatalf("shelf has %d books", len(shelf))
	}

	// Malformed requests.
	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/books/upload", strings.NewReader("{}"))
	req.Header.Set("Content-Type", "application/json")
	if res, err := member.c.Do(req); err != nil || res.StatusCode != 400 {
		t.Fatalf("json body: %v %v", err, res)
	} else {
		_ = res.Body.Close()
	}

	// Upload target: admins can switch it to any writable library.
	other := filepath.Join(browseRoot, "其他书库")
	_ = os.MkdirAll(other, 0o755)
	lib := admin.do("POST", "/api/libraries", map[string]string{"path": other}, 201)
	member.do("PUT", "/api/uploads/settings", map[string]string{"libraryId": lib["id"].(string)}, 403)
	admin.do("PUT", "/api/uploads/settings", map[string]string{"libraryId": "nope"}, 404)
	set := admin.do("PUT", "/api/uploads/settings", map[string]string{"libraryId": lib["id"].(string)}, 200)
	if tg := set["target"].(map[string]any); tg["libraryId"] != lib["id"] || tg["isDefault"] != false || tg["path"] != other {
		t.Fatalf("target %v", tg)
	}
	member.upload("third.txt", []byte("第一章 开始\n很久以前。"), 201)
	if _, err := os.Stat(filepath.Join(other, "third.txt")); err != nil {
		t.Fatal("upload did not go to the chosen library")
	}
	if os.Geteuid() != 0 {
		ro := filepath.Join(browseRoot, "只读")
		_ = os.MkdirAll(ro, 0o755)
		rolib := admin.do("POST", "/api/libraries", map[string]string{"path": ro}, 201)
		_ = os.Chmod(ro, 0o555)
		t.Cleanup(func() { _ = os.Chmod(ro, 0o755) })
		admin.do("PUT", "/api/uploads/settings", map[string]string{"libraryId": rolib["id"].(string)}, 422)
	}
	if tg := admin.do("PUT", "/api/uploads/settings", map[string]string{"libraryId": ""}, 200)["target"].(map[string]any); tg["isDefault"] != true {
		t.Fatalf("reset to default: %v", tg)
	}
}

func TestDirectoryBrowser(t *testing.T) {
	root := t.TempDir()
	_ = os.MkdirAll(filepath.Join(root, "books", "小说"), 0o755)
	_ = os.MkdirAll(filepath.Join(root, "comics"), 0o755)
	e, srv := startEngine(t, func(c *config.Config) { c.BrowseRoot = root })
	admin := newClient(t, srv)
	admin.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)

	l := admin.do("GET", "/api/fs/dirs", nil, 200)
	realRoot, _ := filepath.EvalSymlinks(root)
	if l["path"] != realRoot || l["parent"] != "" || len(l["entries"].([]any)) != 2 {
		t.Fatalf("root listing %v", l)
	}
	sub := admin.do("GET", "/api/fs/dirs?path="+url.QueryEscape(filepath.Join(root, "books")), nil, 200)
	if e0 := sub["entries"].([]any)[0].(map[string]any); e0["name"] != "小说" || sub["parent"] != realRoot {
		t.Fatalf("sub listing %v", sub)
	}
	admin.do("GET", "/api/fs/dirs?path="+url.QueryEscape(filepath.Join(root, "..")), nil, 403)
	admin.do("GET", "/api/fs/dirs?path=/etc", nil, 403)
	admin.do("GET", "/api/fs/dirs?path=relative", nil, 422)
	admin.do("GET", "/api/fs/dirs?path="+url.QueryEscape(filepath.Join(root, "missing")), nil, 404)

	hash, _ := auth.HashPassword("password456")
	_ = e.store.CreateUser(context.Background(), &store.User{Name: "reader", PasswordHash: hash, Role: "member"})
	member := newClient(t, srv)
	member.do("POST", "/api/auth/login", map[string]string{"name": "reader", "password": "password456"}, 200)
	member.do("GET", "/api/fs/dirs", nil, 403)

	// The picked path is what createLibrary accepts.
	admin.do("POST", "/api/libraries", map[string]string{"path": sub["entries"].([]any)[0].(map[string]any)["path"].(string)}, 201)
}
