package engine

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/auth"
	"github.com/bishuan/Qingjian/server/internal/store"
)

// shelf returns the books on the shelf keyed by title.
func (c *client) shelf() map[string]map[string]any {
	c.t.Helper()
	out := map[string]map[string]any{}
	for _, b := range c.do("GET", "/api/books", nil, 200)["books"].([]any) {
		m := b.(map[string]any)
		out[m["title"].(string)] = m
	}
	return out
}

func TestDeleteBook(t *testing.T) {
	e, srv := startEngine(t, nil)
	admin := newClient(t, srv)
	admin.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)

	// A library book: removed from the shelf, file kept, rescans skip it.
	lib := t.TempDir()
	makeLibrary(t, lib)
	l := admin.do("POST", "/api/libraries", map[string]string{"path": lib, "name": "示例"}, 201)
	var books map[string]map[string]any
	for i := 0; i < 100; i++ {
		if books = admin.shelf(); len(books) == 3 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	novel := books["示例小说"]
	if novel == nil || novel["uploaded"] != false {
		t.Fatalf("library book %v", novel)
	}
	id := novel["id"].(string)
	admin.do("PUT", "/api/books/"+id+"/progress", map[string]any{"locator": "epubcfi(/6/4)", "percent": 0.3, "updatedAt": time.Now().UnixMilli()}, 200)

	hash, _ := auth.HashPassword("password456")
	if err := e.store.CreateUser(context.Background(), &store.User{Name: "reader", PasswordHash: hash, Role: "member"}); err != nil {
		t.Fatal(err)
	}
	member := newClient(t, srv)
	member.do("POST", "/api/auth/login", map[string]string{"name": "reader", "password": "password456"}, 200)
	member.do("DELETE", "/api/books/"+id, nil, 403)

	admin.do("DELETE", "/api/books/"+id, nil, 204)
	admin.do("DELETE", "/api/books/"+id, nil, 404)
	admin.do("GET", "/api/books/"+id, nil, 404)
	if _, err := os.Stat(filepath.Join(lib, "novel.epub")); err != nil {
		t.Fatalf("library file must stay: %v", err)
	}
	sl, err := e.store.LibraryByID(context.Background(), l["id"].(string))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.library.Scanner().Scan(context.Background(), sl, nil); err != nil {
		t.Fatal(err)
	}
	if b := admin.shelf(); len(b) != 2 || b["示例小说"] != nil {
		t.Fatalf("rescan brought the removed book back: %v", b)
	}

	// Uploading the same content again brings it back (into uploads).
	data, _ := os.ReadFile(filepath.Join(lib, "novel.epub"))
	up := admin.upload("novel.epub", data, 201)["book"].(map[string]any)
	if up["uploaded"] != true || up["progress"] != nil {
		t.Fatalf("re-upload %v", up)
	}

	// An uploaded book: deleting removes the file and its cover.
	upID := up["id"].(string)
	b, err := e.store.BookByID(context.Background(), upID)
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(b.LibraryDir, filepath.FromSlash(b.FilePath))
	if _, err := os.Stat(file); err != nil {
		t.Fatal(err)
	}
	admin.do("DELETE", "/api/books/"+upID, nil, 204)
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatalf("uploaded file must be deleted: %v", err)
	}
	if len(admin.shelf()) != 2 {
		t.Fatal("uploaded book still on the shelf")
	}
}
