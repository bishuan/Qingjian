package archive

import (
	"archive/zip"
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func names(es []Entry) []string {
	out := make([]string, len(es))
	for i, e := range es {
		out[i] = e.Name
	}
	return out
}

func TestFormats(t *testing.T) {
	cases := []struct {
		file  string
		kind  Kind
		solid bool
		names []string
	}{
		{"store-rar4.cbr", RAR, false, []string{"pages/p10.png", "pages/p1.png", "pages/p2.png", "pages/p9.png", "pages/p3.png", "ComicInfo.xml"}},
		{"store-rar5.cbr", RAR, false, []string{"第1话/001.png", "第1话/002.png", "第2话/001.png", "第2话/002.png"}},
		{"solid.cb7", SevenZip, true, []string{"Ch.2/img12.png", "Ch.1/img1.png", "Ch.1/img2.png", "Ch.2/img11.png"}},
		{"rar3-solid.rar", RAR, true, []string{"stest1.txt", "stest2.txt"}},
		{"rar5-solid.rar", RAR, true, []string{"stest1.txt", "stest2.txt"}},
	}
	for _, c := range cases {
		t.Run(c.file, func(t *testing.T) {
			a, err := Open(filepath.Join("testdata", c.file))
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = a.Close() }()
			if a.Kind() != c.kind || a.Solid() != c.solid {
				t.Errorf("kind %s solid %v", a.Kind(), a.Solid())
			}
			if got := names(a.Entries()); !reflect.DeepEqual(got, c.names) {
				t.Errorf("entries %q", got)
			}
			// Open (random access) and Walk (in order) agree byte for byte.
			walked := map[string][]byte{}
			if err := a.Walk(func(e Entry, r io.Reader) error {
				b, err := io.ReadAll(r)
				walked[e.Name] = b
				return err
			}); err != nil {
				t.Fatal(err)
			}
			for i := len(c.names) - 1; i >= 0; i-- { // backwards: worst case for solid archives
				n := c.names[i]
				b, err := ReadAll(a, n, MaxEntrySize)
				if err != nil {
					t.Fatalf("%s: %v", n, err)
				}
				if len(b) == 0 || !bytes.Equal(b, walked[n]) {
					t.Errorf("%s: open %d bytes, walk %d bytes", n, len(b), len(walked[n]))
				}
			}
			if _, err := a.Open("missing.png"); !errors.Is(err, ErrNotFound) {
				t.Errorf("missing entry: %v", err)
			}
		})
	}
}

// The compressed RAR 3 and RAR 5 samples hold the same two files.
func TestRARCompressedContentMatches(t *testing.T) {
	read := func(f string) map[string][]byte {
		a, err := Open(filepath.Join("testdata", f))
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = a.Close() }()
		out := map[string][]byte{}
		for _, e := range a.Entries() {
			b, err := ReadAll(a, e.Name, MaxEntrySize)
			if err != nil {
				t.Fatal(err)
			}
			out[e.Name] = b
		}
		return out
	}
	if a, b := read("rar3-solid.rar"), read("rar5-solid.rar"); !reflect.DeepEqual(a, b) || len(a["stest1.txt"]) != 2048 {
		t.Error("rar3 and rar5 samples differ")
	}
}

func TestZIPAndDetection(t *testing.T) {
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for _, n := range []string{"b/2.jpg", "a/", "a/1.jpg"} {
		w, _ := zw.Create(n)
		_, _ = w.Write([]byte(n))
	}
	_ = zw.Close()
	// A ZIP named .cbr is read as a ZIP: the magic number decides.
	p := filepath.Join(t.TempDir(), "really-a-zip.cbr")
	if err := os.WriteFile(p, buf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	a, err := Open(p)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	if a.Kind() != ZIP || a.Solid() || !reflect.DeepEqual(names(a.Entries()), []string{"b/2.jpg", "a/1.jpg"}) {
		t.Errorf("%s %v %q", a.Kind(), a.Solid(), names(a.Entries()))
	}
	if b, _ := ReadAll(a, "a/1.jpg", 3); b != nil {
		t.Error("limit not enforced")
	}
	if _, err := ReadAll(a, "a/1.jpg", 3); !errors.Is(err, ErrTooLarge) {
		t.Errorf("limit: %v", err)
	}

	bad := filepath.Join(t.TempDir(), "x.cbr")
	_ = os.WriteFile(bad, []byte("not an archive"), 0o600)
	if _, err := Open(bad); !errors.Is(err, ErrUnknownFormat) {
		t.Errorf("unknown: %v", err)
	}
	for head, want := range map[string]Kind{"PK\x03\x04": ZIP, "Rar!\x1a\x07\x00": RAR, "Rar!\x1a\x07\x01\x00": RAR, "7z\xbc\xaf\x27\x1c": SevenZip, "%PDF": ""} {
		if got := Detect([]byte(head)); got != want {
			t.Errorf("%q: %q", head, got)
		}
	}
}

func TestClean(t *testing.T) {
	for in, want := range map[string]string{`a\b.png`: "a/b.png", "./x/y.png": "x/y.png", "/abs.png": "abs.png", "../up.png": "up.png"} {
		if got := clean(in); got != want {
			t.Errorf("%q: %q", in, got)
		}
	}
}
