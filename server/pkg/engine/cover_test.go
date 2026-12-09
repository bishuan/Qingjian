package engine

import (
	"bytes"
	"image"
	"image/png"
	"io"
	"net/http"
	"testing"
)

func (c *client) putCover(id string, img []byte, want int) {
	c.t.Helper()
	req, _ := http.NewRequest(http.MethodPut, c.base+"/api/books/"+id+"/cover", bytes.NewReader(img))
	req.Header.Set("Content-Type", "image/png")
	res, err := c.c.Do(req)
	if err != nil {
		c.t.Fatal(err)
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != want {
		body, _ := io.ReadAll(res.Body)
		c.t.Fatalf("put cover: status %d want %d: %s", res.StatusCode, want, body)
	}
}

// PDFs get no cover from the server; the client renders page 1 and uploads it
// once. A second upload, or one for a book with a cover, is refused.
func TestClientRenderedPDFCover(t *testing.T) {
	_, srv := startEngine(t, nil)
	c := newClient(t, srv)
	c.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)

	pdf := "%PDF-1.4\n1 0 obj << /Type /Pages /Count 1 >> endobj\n2 0 obj << /Title (Scanned) >> endobj\ntrailer << /Info 2 0 R >>\n%%EOF"
	out := c.upload("scan.pdf", []byte(pdf), 201)
	book := out["book"].(map[string]any)
	id := book["id"].(string)
	if book["hasCover"].(bool) {
		t.Fatal("PDF should start without a cover")
	}

	c.putCover(id, []byte("not an image"), 422)
	var img bytes.Buffer
	_ = png.Encode(&img, image.NewRGBA(image.Rect(0, 0, 300, 420)))
	c.putCover(id, img.Bytes(), 204)
	if got := c.do("GET", "/api/books/"+id, nil, 200); !got["hasCover"].(bool) {
		t.Fatalf("cover not recorded: %v", got)
	}
	res, err := c.c.Get(c.base + "/api/books/" + id + "/cover")
	if err != nil || res.StatusCode != 200 || res.Header.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("get cover: %v %v", err, res)
	}
	_ = res.Body.Close()
	c.putCover(id, img.Bytes(), 409)

	epub := c.upload("book.epub", testEPUB(t, "有封面"), 201)["book"].(map[string]any)
	c.putCover(epub["id"].(string), img.Bytes(), 409)
}
