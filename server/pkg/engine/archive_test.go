package engine

import (
	"os"
	"path/filepath"
	"testing"
)

// CBR (RAR 5) and CB7 (solid 7z) comics upload, get covers and serve pages.
func TestCBRAndCB7Upload(t *testing.T) {
	_, srv := startEngine(t, nil)
	c := newClient(t, srv)
	c.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)
	for name, pages := range map[string]int{"store-rar5.cbr": 4, "solid.cb7": 4, "store-rar4.cbr": 5} {
		data, err := os.ReadFile(filepath.Join("..", "..", "internal", "archive", "testdata", name))
		if err != nil {
			t.Fatal(err)
		}
		book := c.upload(name, data, 201)["book"].(map[string]any)
		if book["type"] != "comic" || book["error"] != nil || !book["hasCover"].(bool) || book["pageCount"] != float64(pages) {
			t.Fatalf("%s: %v", name, book)
		}
		id := book["id"].(string)
		list := c.do("GET", "/api/books/"+id+"/pages", nil, 200)
		if got := len(list["pages"].([]any)); got != pages {
			t.Fatalf("%s: %d pages", name, got)
		}
		res, err := c.c.Get(c.base + "/api/books/" + id + "/pages/" + "3")
		if err != nil || res.StatusCode != 200 || res.Header.Get("Content-Type") != "image/png" {
			t.Fatalf("%s page: %v %v", name, err, res)
		}
		_ = res.Body.Close()
	}
}
