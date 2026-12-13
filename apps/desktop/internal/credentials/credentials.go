// Package credentials keeps the sync server's session token out of the
// plain files of the data directory: in the system keyring (Windows
// Credential Manager, macOS Keychain, the Secret Service on Linux) when
// there is one, otherwise AES-256-GCM encrypted in the data directory with
// a key file beside it (readable by this user only).
package credentials

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/bishuan/Qingjian/apps/desktop/internal/store"
	"github.com/zalando/go-keyring"
)

// EnvBackend forces a backend: "file" (tests, CI, portable installs) or "keyring".
const EnvBackend = "QINGJIAN_CREDENTIALS"

// ErrNotFound: nothing stored under that name.
var ErrNotFound = errors.New("credentials: not found")

// Store keeps secrets by name.
type Store interface {
	Get(name string) (string, error)
	Set(name, value string) error
	Delete(name string) error
	// Backend is "keyring" or "file".
	Backend() string
}

// Open picks the keyring when it answers, the encrypted file otherwise.
// Secrets of different data directories never mix.
func Open(dataDir string) Store {
	f := &fileStore{dir: dataDir}
	sum := sha256.Sum256([]byte(dataDir))
	k := &keyringStore{service: "Qingjian", prefix: hex.EncodeToString(sum[:6]) + ":"}
	switch os.Getenv(EnvBackend) {
	case "file":
		return f
	case "keyring":
		return k
	}
	if k.works() {
		return k
	}
	return f
}

// --- system keyring ---

type keyringStore struct {
	service, prefix string
}

// keyringTimeout bounds a keyring call: a Secret Service that never answers
// must not hang the app.
const keyringTimeout = 5 * time.Second

func (k *keyringStore) call(f func() error) error {
	ctx, cancel := context.WithTimeout(context.Background(), keyringTimeout)
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- f() }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
		return errors.New("credentials: the system keyring did not answer")
	}
}

func (k *keyringStore) works() bool {
	err := k.call(func() error {
		_, err := keyring.Get(k.service, k.prefix+"probe")
		return err
	})
	return err == nil || errors.Is(err, keyring.ErrNotFound)
}

func (k *keyringStore) Backend() string { return "keyring" }

func (k *keyringStore) Get(name string) (string, error) {
	var v string
	err := k.call(func() error {
		var err error
		v, err = keyring.Get(k.service, k.prefix+name)
		return err
	})
	if errors.Is(err, keyring.ErrNotFound) {
		return "", ErrNotFound
	}
	return v, err
}

func (k *keyringStore) Set(name, value string) error {
	return k.call(func() error { return keyring.Set(k.service, k.prefix+name, value) })
}

func (k *keyringStore) Delete(name string) error {
	err := k.call(func() error { return keyring.Delete(k.service, k.prefix+name) })
	if errors.Is(err, keyring.ErrNotFound) {
		return nil
	}
	return err
}

// --- encrypted file ---

type fileStore struct {
	dir string
	mu  sync.Mutex
}

func (f *fileStore) Backend() string { return "file" }

func (f *fileStore) path() string    { return filepath.Join(f.dir, "credentials.json") }
func (f *fileStore) keyPath() string { return filepath.Join(f.dir, "credentials.key") }

func (f *fileStore) aead(create bool) (cipher.AEAD, error) {
	key, err := os.ReadFile(f.keyPath())
	if errors.Is(err, fs.ErrNotExist) && create {
		key = make([]byte, 32)
		if _, err := rand.Read(key); err != nil {
			return nil, err
		}
		if err := os.MkdirAll(f.dir, 0o700); err != nil {
			return nil, err
		}
		if err := os.WriteFile(f.keyPath(), []byte(hex.EncodeToString(key)), 0o600); err != nil {
			return nil, err
		}
	} else if err != nil {
		return nil, err
	} else if key, err = hex.DecodeString(strings.TrimSpace(string(key))); err != nil || len(key) != 32 {
		return nil, fmt.Errorf("credentials: %s is damaged", f.keyPath())
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

func (f *fileStore) load() (map[string]string, error) {
	m := map[string]string{}
	return m, store.Load(f.path(), &m)
}

func (f *fileStore) Get(name string) (string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	m, err := f.load()
	if err != nil {
		return "", err
	}
	enc, ok := m[name]
	if !ok {
		return "", ErrNotFound
	}
	a, err := f.aead(false)
	if err != nil {
		return "", err
	}
	raw, err := base64.StdEncoding.DecodeString(enc)
	if err != nil || len(raw) < a.NonceSize() {
		return "", errors.New("credentials: damaged entry")
	}
	plain, err := a.Open(nil, raw[:a.NonceSize()], raw[a.NonceSize():], []byte(name))
	if err != nil {
		return "", errors.New("credentials: cannot decrypt (key changed?)")
	}
	return string(plain), nil
}

func (f *fileStore) Set(name, value string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	m, err := f.load()
	if err != nil {
		return err
	}
	a, err := f.aead(true)
	if err != nil {
		return err
	}
	nonce := make([]byte, a.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	m[name] = base64.StdEncoding.EncodeToString(a.Seal(nonce, nonce, []byte(value), []byte(name)))
	return store.Save(f.path(), m)
}

func (f *fileStore) Delete(name string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	m, err := f.load()
	if err != nil {
		return err
	}
	if _, ok := m[name]; !ok {
		return nil
	}
	delete(m, name)
	if len(m) == 0 {
		return store.Remove(f.path())
	}
	return store.Save(f.path(), m)
}
