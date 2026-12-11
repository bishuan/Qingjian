package engine

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func fileHash(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// The phone links a book it imported itself to the same book on the server
// by the SHA-256 of the file: the hash it computes (expo-file-system digest
// over the original file) must be the one the scanner and the upload store.
func TestMatchBooksByHash(t *testing.T) {
	_, srv := startEngine(t, nil)
	admin := newClient(t, srv)
	admin.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)
	anon := newClient(t, srv)
	anon.do("POST", "/api/books/match", map[string]any{"hashes": []string{}}, 401)

	lib := t.TempDir()
	makeLibrary(t, lib)
	libID := admin.do("POST", "/api/libraries", map[string]string{"path": lib, "name": "示例"}, 201)["id"].(string)
	var books map[string]map[string]any
	for i := 0; i < 100; i++ {
		if books = admin.shelf(); len(books) == 3 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if len(books) != 3 {
		t.Fatalf("shelf %v", books)
	}
	byFormat := map[string]string{}
	for _, b := range books {
		byFormat[b["format"].(string)] = b["id"].(string)
	}

	// An uploaded book is matched by the hash of the uploaded bytes.
	up := admin.upload("上传.epub", testEPUB(t, "上传的书"), 201)
	upID := up["book"].(map[string]any)["id"].(string)
	upHash := sha256.Sum256(testEPUB(t, "上传的书"))

	epub := fileHash(t, filepath.Join(lib, "novel.epub"))
	cbz := fileHash(t, filepath.Join(lib, "comic.cbz"))
	txt := fileHash(t, filepath.Join(lib, "story.txt"))
	unknown := strings.Repeat("ab", 32)
	out := admin.do("POST", "/api/books/match", map[string]any{"hashes": []string{
		epub, strings.ToUpper(cbz), " " + txt + " ", unknown, "not-a-hash", epub, hex.EncodeToString(upHash[:]),
	}}, 200)
	got := map[string]string{}
	for _, m := range out["matches"].([]any) {
		mm := m.(map[string]any)
		got[mm["hash"].(string)] = mm["bookId"].(string)
	}
	want := map[string]string{
		epub: byFormat["epub"], cbz: byFormat["cbz"], txt: byFormat["txt"], hex.EncodeToString(upHash[:]): upID,
	}
	if len(got) != len(want) {
		t.Fatalf("matches %v, want %v", got, want)
	}
	for h, id := range want {
		if got[h] != id {
			t.Fatalf("hash %s → %q, want %q (all: %v)", h[:8], got[h], id, got)
		}
	}

	// A book whose file is gone is not matched.
	if err := os.Remove(filepath.Join(lib, "story.txt")); err != nil {
		t.Fatal(err)
	}
	admin.do("POST", "/api/libraries/"+libID+"/scan", nil, 202)
	for i := 0; i < 100; i++ {
		out = admin.do("POST", "/api/books/match", map[string]any{"hashes": []string{txt}}, 200)
		if len(out["matches"].([]any)) == 0 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if n := len(out["matches"].([]any)); n != 0 {
		t.Fatalf("missing book still matched: %v", out)
	}

	tooMany := make([]string, 501)
	for i := range tooMany {
		tooMany[i] = unknown
	}
	admin.do("POST", "/api/books/match", map[string]any{"hashes": tooMany}, 422)
}
