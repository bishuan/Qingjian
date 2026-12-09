package upload

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestSanitizeFilename(t *testing.T) {
	for in, want := range map[string]string{
		"呐喊.epub":                          "呐喊.epub",
		"../../etc/passwd.txt":             "passwd.txt",
		`..\..\Windows\evil.EPUB`:          "evil.epub",
		"/abs/path/book.PDF":               "book.pdf",
		".hidden.cbz":                      "hidden.cbz",
		"...epub":                          "book.epub",
		"a<b>c:d\"e|f?g*h.fb2":             "a_b_c_d_e_f_g_h.fb2",
		"tab\tand\nnewline.mobi":           "tabandnewline.mobi",
		"  spaced   out  .azw3":            "spaced out.azw3",
		"trailing dots... .txt":            "trailing dots.txt",
		"CON.txt":                          "_CON.txt",
		"zero\u200bwidth.cb7":              "zerowidth.cb7",
		"comic.ZIP":                        "comic.zip",
		"bad\xffutf8.cbr":                  "bad_utf8.cbr",
		"nul\x00byte.epub":                 "nulbyte.epub",
		strings.Repeat("长", 200) + ".epub": strings.Repeat("长", 60) + ".epub",
	} {
		got, err := SanitizeFilename(in)
		if err != nil || got != want {
			t.Errorf("%q: got %q, %v; want %q", in, got, err, want)
		}
		if strings.ContainsAny(got, `/\`) || strings.HasPrefix(got, ".") {
			t.Errorf("%q: unsafe result %q", in, got)
		}
	}
	for _, in := range []string{"virus.exe", "noext", "book.epub.exe", "a.tar.gz", "", "dir/"} {
		if _, err := SanitizeFilename(in); !errors.Is(err, ErrUnsupportedType) {
			t.Errorf("%q: expected ErrUnsupportedType, got %v", in, err)
		}
	}
}

func mobiHead() []byte {
	b := make([]byte, 100)
	copy(b[60:], "BOOKMOBI")
	return b
}

func TestSniff(t *testing.T) {
	zip := []byte("PK\x03\x04rest")
	ok := map[string][]byte{
		".epub": zip, ".cbz": zip, ".zip": zip,
		".cbr":  []byte("Rar!\x1a\x07\x01\x00"),
		".cb7":  []byte("7z\xbc\xaf\x27\x1c\x00\x04"),
		".pdf":  []byte("\n%PDF-1.7\n"),
		".mobi": mobiHead(), ".azw3": mobiHead(),
		".fb2": []byte("\xef\xbb\xbf<?xml version=\"1.0\"?>\n<FictionBook xmlns=\"x\">"),
		".txt": []byte("第一章 开始\n很久以前。"),
	}
	ok[".TXT"] = []byte("\xff\xfe\x2c\x7b\x00\x4e") // UTF-16LE with BOM contains NULs
	// Comic archives are read by content: mislabelled containers are accepted.
	ok[".CBR"], ok[".Cb7"], ok[".CBZ"] = zip, []byte("Rar!\x1a\x07\x00"), []byte("7z\xbc\xaf\x27\x1c\x00\x04")
	for ext, head := range ok {
		if err := Sniff(ext, head); err != nil {
			t.Errorf("%s: %v", ext, err)
		}
	}
	exe := append([]byte("MZ\x90\x00"), make([]byte, 64)...)
	var mm *MismatchError
	for ext, head := range map[string][]byte{
		".epub": exe, ".zip": []byte("Rar!\x1a\x07\x00"), ".pdf": zip, ".mobi": zip, ".fb2": []byte("<html><body>"),
		".txt": exe, ".cbr": exe, ".cb7": []byte("%PDF-1.4"), ".cbz": exe,
	} {
		if err := Sniff(ext, head); !errors.As(err, &mm) {
			t.Errorf("%s: expected mismatch, got %v", ext, err)
		}
	}
	if err := Sniff(".epub", exe); !errors.As(err, &mm) || mm.Detected != "Windows executable" {
		t.Errorf("exe detection: %v", err)
	}
	if err := Sniff(".txt", []byte("abc\x00def")); err == nil {
		t.Error("binary txt accepted")
	}
	if err := Sniff(".txt", nil); !errors.Is(err, ErrEmpty) {
		t.Errorf("empty: %v", err)
	}
	if err := Sniff(".exe", exe); !errors.Is(err, ErrUnsupportedType) {
		t.Errorf("exe: %v", err)
	}
}

// chunkReader hands out data in small reads and fails if anyone tries to
// read the whole body at once, which guards the streaming contract.
type chunkReader struct {
	r       io.Reader
	maxRead int
}

func (c *chunkReader) Read(p []byte) (int, error) {
	if len(p) > c.maxRead {
		p = p[:c.maxRead]
	}
	return c.r.Read(p)
}

func TestReceiveStreamsAndHashes(t *testing.T) {
	dir := t.TempDir()
	data := append([]byte("PK\x03\x04"), bytes.Repeat([]byte("0123456789"), 300_000)...) // ~3 MB
	rc, err := Receive(dir, ".cbz", &chunkReader{r: bytes.NewReader(data), maxRead: 32 << 10}, 10<<20)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(data)
	if rc.Hash != hex.EncodeToString(sum[:]) || rc.Size != int64(len(data)) {
		t.Fatalf("hash/size mismatch: %d", rc.Size)
	}
	if !strings.HasPrefix(filepath.Base(rc.TempPath), ".") {
		t.Fatalf("temp file must be hidden from the scanner: %s", rc.TempPath)
	}
	final, err := rc.Place("comic.cbz")
	if err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(final)
	if !bytes.Equal(got, data) || filepath.Base(final) != "comic.cbz" {
		t.Fatalf("placed %s", final)
	}
	if _, err := os.Stat(rc.TempPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("temp file left behind")
	}
}

func TestReceiveLimits(t *testing.T) {
	dir := t.TempDir()
	body := append([]byte("%PDF-1.4\n"), make([]byte, 20_000)...)
	if _, err := Receive(dir, ".pdf", bytes.NewReader(body), int64(len(body))-1); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("over limit: %v", err)
	}
	if _, err := Receive(dir, ".pdf", bytes.NewReader(body[:100]), 50); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("over limit within the sniffed head: %v", err)
	}
	if rc, err := Receive(dir, ".pdf", bytes.NewReader(body), int64(len(body))); err != nil || rc.Size != int64(len(body)) {
		t.Fatalf("exactly at limit: %v", err)
	} else {
		rc.Discard()
	}
	var mm *MismatchError
	if _, err := Receive(dir, ".epub", bytes.NewReader([]byte("MZ\x90\x00 fake epub")), 1<<20); !errors.As(err, &mm) {
		t.Fatalf("fake epub: %v", err)
	}
	if _, err := Receive(dir, ".txt", bytes.NewReader(nil), 1<<20); !errors.Is(err, ErrEmpty) {
		t.Fatalf("empty: %v", err)
	}
	if _, err := Receive(dir, ".pdf", io.MultiReader(bytes.NewReader(body[:9000]), errReader{}), 1<<20); err == nil {
		t.Fatal("interrupted body accepted")
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 0 {
		t.Fatalf("failed uploads must leave nothing behind: %v", entries)
	}
}

type errReader struct{}

func (errReader) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

func TestPlaceNeverOverwrites(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "书.epub"), []byte("original"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "书 (2).epub"), []byte("second"), 0o644); err != nil {
		t.Fatal(err)
	}
	rc, err := Receive(dir, ".epub", bytes.NewReader([]byte("PK\x03\x04new")), 1<<20)
	if err != nil {
		t.Fatal(err)
	}
	final, err := rc.Place("书.epub")
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(final) != "书 (3).epub" {
		t.Fatalf("got %s", final)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "书.epub")); string(b) != "original" {
		t.Fatal("existing file overwritten")
	}
	for _, bad := range []string{"../x.epub", ".x.epub", "a/b.epub", ""} {
		if _, err := rc.Place(bad); err == nil {
			t.Errorf("Place(%q) accepted", bad)
		}
	}
}

func TestCleanStale(t *testing.T) {
	dir := t.TempDir()
	old := filepath.Join(dir, tempPrefix+"old"+tempSuffix)
	fresh := filepath.Join(dir, tempPrefix+"new"+tempSuffix)
	keep := filepath.Join(dir, "book.epub")
	for _, p := range []string{old, fresh, keep} {
		_ = os.WriteFile(p, []byte("x"), 0o644)
	}
	past := time.Now().Add(-48 * time.Hour)
	_ = os.Chtimes(old, past, past)
	_ = os.Chtimes(keep, past, past)
	CleanStale(dir, 24*time.Hour)
	for p, want := range map[string]bool{old: false, fresh: true, keep: true} {
		if _, err := os.Stat(p); (err == nil) != want {
			t.Errorf("%s exists=%v want %v", filepath.Base(p), err == nil, want)
		}
	}
}
