package credentials

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/zalando/go-keyring"
)

func TestFileStore(t *testing.T) {
	t.Setenv(EnvBackend, "file")
	dir := t.TempDir()
	s := Open(dir)
	if s.Backend() != "file" {
		t.Fatal(s.Backend())
	}
	if _, err := s.Get("token"); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if err := s.Set("token", "s3cret-token"); err != nil {
		t.Fatal(err)
	}
	raw, _ := os.ReadFile(filepath.Join(dir, "credentials.json"))
	if strings.Contains(string(raw), "s3cret") {
		t.Fatal("stored in plain text")
	}
	if v, err := Open(dir).Get("token"); err != nil || v != "s3cret-token" {
		t.Fatal(v, err)
	}
	if err := s.Delete("token"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get("token"); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	if err := s.Delete("token"); err != nil {
		t.Fatal(err)
	}
}

func TestKeyringStore(t *testing.T) {
	keyring.MockInit()
	t.Setenv(EnvBackend, "")
	a, b := Open(t.TempDir()), Open(t.TempDir())
	if a.Backend() != "keyring" {
		t.Fatal(a.Backend())
	}
	if err := a.Set("token", "A"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Get("token"); !errors.Is(err, ErrNotFound) {
		t.Fatal("data directories share a secret", err)
	}
	if v, err := a.Get("token"); err != nil || v != "A" {
		t.Fatal(v, err)
	}
	if err := a.Delete("token"); err != nil {
		t.Fatal(err)
	}
	if _, err := a.Get("token"); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
}
