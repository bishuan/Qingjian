package syncclient_test

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"os"
	"testing"
)

// Book files move both ways: the server's original file comes down with its
// name and hash intact, and an upload of the same content does not make a
// second book.
func TestBooksDownloadUpload(t *testing.T) {
	s := setup(t)
	books, err := s.remote.Books(s.ctx)
	if err != nil || len(books) != 1 {
		t.Fatalf("books %v %v", books, err)
	}
	want, err := os.ReadFile(book)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(want)
	if books[0].Hash != hex.EncodeToString(sum[:]) {
		t.Fatalf("hash %q", books[0].Hash)
	}
	var buf bytes.Buffer
	var last int64
	name, err := s.remote.Download(s.ctx, books[0].ID, &buf, func(done, total int64) { last = done })
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(buf.Bytes(), want) || last != int64(len(want)) || name != "《背影》朱自清.txt" {
		t.Fatalf("download: %d bytes, progress %d, name %q", buf.Len(), last, name)
	}
	res, err := s.remote.Upload(s.ctx, "背影.txt", bytes.NewReader(want), int64(len(want)), nil)
	if err != nil {
		t.Fatal(err)
	}
	if res.Status != "exists" || res.Book.ID != books[0].ID {
		t.Fatalf("upload of the same content: %+v", res)
	}
	if _, err := s.remote.Upload(s.ctx, "x.txt", bytes.NewReader(nil), 0, nil); err == nil {
		t.Fatal("an empty file was accepted")
	}
}
