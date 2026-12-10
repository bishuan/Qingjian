package secret

import (
	"bytes"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSealOpen(t *testing.T) {
	k := bytes.Repeat([]byte{7}, 32)
	b, err := New(k)
	if err != nil {
		t.Fatal(err)
	}
	s1, _ := b.Seal("sk-secret-1234", "user-a")
	s2, _ := b.Seal("sk-secret-1234", "user-a")
	if s1 == s2 {
		t.Fatal("same ciphertext twice: nonce not random")
	}
	if !strings.HasPrefix(s1, "v1:") || strings.Contains(s1, "sk-secret") {
		t.Fatalf("sealed %q", s1)
	}
	if got, err := b.Open(s1, "user-a"); err != nil || got != "sk-secret-1234" {
		t.Fatalf("open %q %v", got, err)
	}
	// Bound to its context: another user's row does not open.
	if _, err := b.Open(s1, "user-b"); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("other context: %v", err)
	}
	// Tampering is detected.
	raw, _ := base64.RawStdEncoding.DecodeString(strings.TrimPrefix(s1, "v1:"))
	raw[len(raw)-1] ^= 1
	if _, err := b.Open("v1:"+base64.RawStdEncoding.EncodeToString(raw), "user-a"); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("tampered: %v", err)
	}
	for _, bad := range []string{"", "plain", "v1:!!", "v1:AAAA"} {
		if _, err := b.Open(bad, "user-a"); !errors.Is(err, ErrDecrypt) {
			t.Fatalf("%q: %v", bad, err)
		}
	}
	// Another key cannot open it.
	other, _ := New(bytes.Repeat([]byte{8}, 32))
	if _, err := other.Open(s1, "user-a"); !errors.Is(err, ErrDecrypt) {
		t.Fatalf("other key: %v", err)
	}
	if _, err := New([]byte("short")); err == nil {
		t.Fatal("short key accepted")
	}
}

func TestLoadKey(t *testing.T) {
	dir := t.TempDir()
	k1, err := LoadKey("", dir)
	if err != nil || len(k1) != 32 {
		t.Fatalf("generate: %v", err)
	}
	st, err := os.Stat(filepath.Join(dir, KeyFile))
	if err != nil || st.Mode().Perm() != 0o600 {
		t.Fatalf("key file %v %v", st, err)
	}
	k2, err := LoadKey("", dir)
	if err != nil || !bytes.Equal(k1, k2) {
		t.Fatal("key not stable across starts")
	}
	env := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{1}, 32))
	k3, err := LoadKey(env, t.TempDir())
	if err != nil || !bytes.Equal(k3, bytes.Repeat([]byte{1}, 32)) {
		t.Fatalf("env key: %v", err)
	}
	if _, err := LoadKey("dG9vIHNob3J0", dir); err == nil {
		t.Fatal("short env key accepted")
	}
	if err := os.WriteFile(filepath.Join(dir, KeyFile), []byte("garbage"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadKey("", dir); err == nil {
		t.Fatal("garbage key file accepted")
	}
}
