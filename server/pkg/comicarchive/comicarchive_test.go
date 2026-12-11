package comicarchive

import (
	"archive/zip"
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/archive"
)

const testdata = "../../internal/archive/testdata"

// contents reads every regular file of an archive through internal/archive.
func contents(t *testing.T, p string) map[string][]byte {
	t.Helper()
	a, err := archive.Open(p)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = a.Close() }()
	out := map[string][]byte{}
	if err := a.Walk(func(e archive.Entry, r io.Reader) error {
		b, err := io.ReadAll(r)
		out[e.Name] = b
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestToZip(t *testing.T) {
	fixtures := []string{"store-rar4.cbr", "store-rar5.cbr", "rar3-solid.rar", "rar5-solid.rar", "solid.cb7",
		"../../../../e2e/fixtures/library/漫画/星海拾荒者 第7话.cbr"}
	for _, name := range fixtures {
		t.Run(filepath.Base(name), func(t *testing.T) {
			src := filepath.Join(testdata, name)
			want := contents(t, src)
			dst := filepath.Join(t.TempDir(), "out.cbz")
			n, err := ToZip(src, dst)
			if err != nil {
				t.Fatal(err)
			}
			if n != len(want) || n == 0 {
				t.Fatalf("%d files, want %d", n, len(want))
			}
			zr, err := zip.OpenReader(dst)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = zr.Close() }()
			if len(zr.File) != n {
				t.Fatalf("zip has %d entries, want %d", len(zr.File), n)
			}
			for _, f := range zr.File {
				if f.Method != zip.Store {
					t.Fatalf("%s: method %d, want store", f.Name, f.Method)
				}
				rc, err := f.Open()
				if err != nil {
					t.Fatal(err)
				}
				got, _ := io.ReadAll(rc)
				_ = rc.Close()
				if !bytes.Equal(got, want[f.Name]) {
					t.Fatalf("%s: %d bytes differ from the archive's %d", f.Name, len(got), len(want[f.Name]))
				}
			}
			// The result is a comic archive the same package reads as ZIP.
			if k := archive.Detect(head(t, dst)); k != archive.ZIP {
				t.Fatalf("kind %q", k)
			}
			if _, err := os.Stat(dst + ".part"); !os.IsNotExist(err) {
				t.Fatalf("temporary file left behind: %v", err)
			}
		})
	}
}

func head(t *testing.T, p string) []byte {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return b[:8]
}

func TestToZipErrors(t *testing.T) {
	dir := t.TempDir()
	notArchive := filepath.Join(dir, "x.cbr")
	if err := os.WriteFile(notArchive, []byte("just some text, not an archive"), 0o644); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(dir, "out.cbz")
	if _, err := ToZip(notArchive, dst); err == nil || !strings.HasPrefix(err.Error(), CodeUnsupported+":") {
		t.Fatalf("not an archive: %v", err)
	}
	// A RAR cut short: damaged, and no output left behind.
	full, err := os.ReadFile(filepath.Join(testdata, "rar5-solid.rar"))
	if err != nil {
		t.Fatal(err)
	}
	cut := filepath.Join(dir, "cut.cbr")
	if err := os.WriteFile(cut, full[:len(full)*2/3], 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := ToZip(cut, dst); err == nil || !strings.HasPrefix(err.Error(), CodeDamaged+":") {
		t.Fatalf("truncated rar: %v", err)
	}
	for _, p := range []string{dst, dst + ".part"} {
		if _, err := os.Stat(p); !os.IsNotExist(err) {
			t.Fatalf("%s left behind: %v", p, err)
		}
	}
	if _, err := ToZip(filepath.Join(dir, "missing.cbr"), dst); err == nil {
		t.Fatal("missing file: no error")
	}
}
