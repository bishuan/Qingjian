package engine

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/auth"
	"github.com/bishuan/Qingjian/server/internal/store"
)

// text GETs path and returns the body and content headers.
func (c *client) text(path string, want int) (string, http.Header) {
	c.t.Helper()
	res, err := c.c.Get(c.base + path)
	if err != nil {
		c.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	b, _ := io.ReadAll(res.Body)
	if res.StatusCode != want {
		c.t.Fatalf("GET %s: %d want %d: %s", path, res.StatusCode, want, b)
	}
	return string(b), res.Header
}

func list(m map[string]any, key string) []map[string]any {
	var out []map[string]any
	for _, x := range m[key].([]any) {
		out = append(out, x.(map[string]any))
	}
	return out
}

func TestNotesAndIdeas(t *testing.T) {
	e, srv := startEngine(t, nil)
	admin := newClient(t, srv)
	admin.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)
	lib := t.TempDir()
	makeLibrary(t, lib)
	admin.do("POST", "/api/libraries", map[string]string{"path": lib, "name": "示例"}, 201)
	var books map[string]map[string]any
	for i := 0; i < 100; i++ {
		if books = admin.shelf(); len(books) == 3 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	novel := books["示例小说"]["id"].(string)
	anon := &client{t: t, base: srv.URL, c: &http.Client{}}
	anon.do("GET", "/api/annotations", nil, 401)
	anon.do("GET", "/api/ideas", nil, 401)

	// A highlight, then a thought added to it: the kind follows the body.
	cfi := "epubcfi(/6/4!/4/2,/1:0,/1:2)"
	h := admin.do("POST", "/api/books/"+novel+"/annotations", map[string]any{
		"locator": cfi, "chapter": "第一章", "quote": "正文", "position": 0.1}, 200)
	if h["kind"] != "highlight" || h["color"] != "teal" || h["bookTitle"] != "示例小说" || len(h["tags"].([]any)) != 0 {
		t.Fatalf("highlight %v", h)
	}
	id := h["id"].(string)
	n := admin.do("PATCH", "/api/annotations/"+id, map[string]any{"body": "  一个想法  ", "color": "amber",
		"tags": []string{"#核心概念", "核心概念", " "}}, 200)
	if n["kind"] != "note" || n["body"] != "一个想法" || n["color"] != "amber" || len(n["tags"].([]any)) != 1 {
		t.Fatalf("note %v", n)
	}
	// An AI explanation saved as a note keeps its badge kind.
	ai := admin.do("POST", "/api/books/"+novel+"/annotations", map[string]any{"id": "0193b6c2-ai", "kind": "ai",
		"locator": "epubcfi(/6/4!/4/2,/1:2,/1:4)", "quote": "正文", "body": "AI 的讲解", "position": 0.2}, 200)
	if ai["kind"] != "ai" || ai["id"] != "0193b6c2-ai" {
		t.Fatalf("ai %v", ai)
	}
	admin.do("POST", "/api/books/"+novel+"/annotations", map[string]any{"locator": ""}, 422)
	admin.do("POST", "/api/books/"+novel+"/annotations", map[string]any{"locator": "x", "color": "purple"}, 422)
	admin.do("POST", "/api/books/nope/annotations", map[string]any{"locator": "x"}, 404)

	got := list(admin.do("GET", "/api/books/"+novel+"/annotations", nil, 200), "annotations")
	if len(got) != 2 || got[0]["id"] != id { // reading order
		t.Fatalf("book annotations %v", got)
	}
	if got := list(admin.do("GET", "/api/annotations?kind=ai", nil, 200), "annotations"); len(got) != 1 {
		t.Fatalf("kind filter %v", got)
	}
	if got := list(admin.do("GET", "/api/annotations?q=%E6%83%B3%E6%B3%95", nil, 200), "annotations"); len(got) != 1 {
		t.Fatalf("query filter %v", got)
	}

	// Ideas: a quick one and one taken while reading.
	admin.do("POST", "/api/ideas", map[string]any{"body": "   "}, 422)
	quick := admin.do("POST", "/api/ideas", map[string]any{"body": "随手一记"}, 200)
	if quick["kind"] != "text" || quick["bookId"] != nil {
		t.Fatalf("quick idea %v", quick)
	}
	src := admin.do("POST", "/api/ideas", map[string]any{"body": "从书里来的灵感", "bookId": novel, "locator": cfi,
		"chapter": "第一章", "quote": "正文", "kind": "sticky"}, 200)
	if src["bookTitle"] != "示例小说" || src["locator"] != cfi {
		t.Fatalf("sourced idea %v", src)
	}
	admin.do("POST", "/api/ideas", map[string]any{"body": "x", "bookId": "nope"}, 404)
	upd := admin.do("PATCH", "/api/ideas/"+quick["id"].(string), map[string]any{"body": "改过的一记", "kind": "sticky"}, 200)
	if upd["body"] != "改过的一记" || upd["kind"] != "sticky" {
		t.Fatalf("idea update %v", upd)
	}
	if got := list(admin.do("GET", "/api/ideas", nil, 200), "ideas"); len(got) != 2 || got[0]["id"] != src["id"] {
		t.Fatalf("ideas %v", got)
	}

	// Another user sees none of it and cannot touch it.
	hash, _ := auth.HashPassword("password456")
	if err := e.store.CreateUser(context.Background(), &store.User{Name: "reader", PasswordHash: hash, Role: "member"}); err != nil {
		t.Fatal(err)
	}
	member := newClient(t, srv)
	member.do("POST", "/api/auth/login", map[string]string{"name": "reader", "password": "password456"}, 200)
	if got := list(member.do("GET", "/api/annotations", nil, 200), "annotations"); len(got) != 0 {
		t.Fatalf("member sees %v", got)
	}
	if got := list(member.do("GET", "/api/ideas", nil, 200), "ideas"); len(got) != 0 {
		t.Fatalf("member sees %v", got)
	}
	member.do("PATCH", "/api/annotations/"+id, map[string]any{"body": "mine"}, 404)
	member.do("DELETE", "/api/annotations/"+id, nil, 404)
	member.do("POST", "/api/books/"+novel+"/annotations", map[string]any{"id": id, "locator": "x", "body": "mine"}, 404)
	member.do("PATCH", "/api/ideas/"+quick["id"].(string), map[string]any{"body": "mine"}, 404)
	member.do("DELETE", "/api/ideas/"+quick["id"].(string), nil, 404)
	if md, _ := member.text("/api/annotations/export", 200); strings.Contains(md, "正文") {
		t.Fatalf("member export leaks:\n%s", md)
	}

	// Markdown export: one book and everything, in the reader's time zone.
	md, hdr := admin.text("/api/annotations/export?bookId="+novel+"&tzOffset=480", 200)
	if !strings.HasPrefix(hdr.Get("Content-Type"), "text/markdown") ||
		!strings.Contains(hdr.Get("Content-Disposition"), "attachment; filename*=UTF-8''") {
		t.Fatalf("headers %v", hdr)
	}
	for _, want := range []string{"# 青简笔记 · 《示例小说》", "## 第一章", "> 正文", "一个想法", "#核心概念", "**AI 讲解**：AI 的讲解"} {
		if !strings.Contains(md, want) {
			t.Errorf("export lacks %q:\n%s", want, md)
		}
	}
	all, _ := admin.text("/api/annotations/export?lang=en", 200)
	if !strings.HasPrefix(all, "# Qingjian notes\n") || !strings.Contains(all, "## *示例小说*") {
		t.Errorf("all-books export:\n%s", all)
	}
	ideas, _ := admin.text("/api/ideas/export", 200)
	if !strings.Contains(ideas, "从书里来的灵感") || !strings.Contains(ideas, "> — 来自《示例小说》 · 第一章") {
		t.Errorf("ideas export:\n%s", ideas)
	}
	admin.text("/api/annotations/export?bookId=nope", 404)

	// Deleting tombstones; the list no longer shows it.
	admin.do("DELETE", "/api/annotations/"+id, nil, 204)
	admin.do("DELETE", "/api/annotations/"+id, nil, 404)
	admin.do("PATCH", "/api/annotations/"+id, map[string]any{"body": "x"}, 404)
	admin.do("DELETE", "/api/ideas/"+quick["id"].(string), nil, 204)
	if got := list(admin.do("GET", "/api/annotations", nil, 200), "annotations"); len(got) != 1 {
		t.Fatalf("after delete %v", got)
	}
	if got := list(admin.do("GET", "/api/ideas", nil, 200), "ideas"); len(got) != 1 {
		t.Fatalf("after delete %v", got)
	}
}
