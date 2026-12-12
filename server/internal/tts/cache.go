package tts

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Cache keeps synthesized audio on disk, least recently used first out, up
// to a total size. Each entry is one file named by its key: the content
// type, a newline, then the audio. A hit touches the file's mtime, which is
// the LRU order (it survives restarts).
type Cache struct {
	dir string
	max int64

	mu   sync.Mutex
	size int64
	now  func() time.Time
}

// Key is the cache key of a request to a provider: sha256 of the endpoint,
// model, voice, speed, format and text (the API key is not part of it: the
// same voice reads the same sentence the same way for every user).
func Key(p Provider, r Request) string {
	h := sha256.New()
	_, _ = fmt.Fprintf(h, "v1\x00%s\x00%s\x00%s\x00%s\x00%s\x00%s",
		NormalizeBaseURL(p.BaseURL), strings.TrimSpace(p.Model), strings.TrimSpace(r.Voice),
		strconv.FormatFloat(NormalizeSpeed(r.Speed), 'f', 3, 64), NormalizeFormat(r.Format), r.Text)
	return hex.EncodeToString(h.Sum(nil))
}

// NewCache opens (creating) dir with a size cap in bytes; max <= 0 disables caching.
func NewCache(dir string, max int64) (*Cache, error) {
	c := &Cache{dir: dir, max: max, now: time.Now}
	if max <= 0 {
		return c, nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), ".tmp-") { // a write cut short by a crash
			_ = os.Remove(filepath.Join(dir, e.Name()))
			continue
		}
		if info, err := e.Info(); err == nil && info.Mode().IsRegular() {
			c.size += info.Size()
		}
	}
	return c, nil
}

func validKey(key string) bool {
	if len(key) != 64 {
		return false
	}
	_, err := hex.DecodeString(key)
	return err == nil
}

// Get returns the audio cached under key, or nil.
func (c *Cache) Get(key string) *Audio {
	if c == nil || c.max <= 0 || !validKey(key) {
		return nil
	}
	path := filepath.Join(c.dir, key)
	b, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	i := bytes.IndexByte(b, '\n')
	if i <= 0 || i == len(b)-1 {
		return nil
	}
	now := c.now()
	_ = os.Chtimes(path, now, now)
	return &Audio{ContentType: string(b[:i]), Data: b[i+1:]}
}

// Put stores audio under key and evicts the least recently used entries
// when the cache is over its size.
func (c *Cache) Put(key string, a *Audio) error {
	if c == nil || c.max <= 0 || a == nil || !validKey(key) {
		return nil
	}
	n := int64(len(a.ContentType) + 1 + len(a.Data))
	if n > c.max {
		return nil
	}
	tmp, err := os.CreateTemp(c.dir, ".tmp-*")
	if err != nil {
		return err
	}
	_, err = tmp.WriteString(a.ContentType + "\n")
	if err == nil {
		_, err = tmp.Write(a.Data)
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(tmp.Name())
		return err
	}
	path := filepath.Join(c.dir, key)
	c.mu.Lock()
	defer c.mu.Unlock()
	if info, err := os.Stat(path); err == nil {
		c.size -= info.Size()
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		_ = os.Remove(tmp.Name())
		return err
	}
	now := c.now()
	_ = os.Chtimes(path, now, now)
	c.size += n
	if c.size > c.max {
		c.evict(c.max * 9 / 10)
	}
	return nil
}

// Size is the cache's total size in bytes.
func (c *Cache) Size() int64 {
	if c == nil {
		return 0
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.size
}

// evict removes the oldest entries until the cache is at most target bytes
// (and recounts its size from the directory). c.mu is held.
func (c *Cache) evict(target int64) {
	type entry struct {
		path string
		size int64
		at   time.Time
	}
	var all []entry
	var total int64
	_ = filepath.WalkDir(c.dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), ".tmp-") {
			return nil
		}
		if info, err := d.Info(); err == nil {
			all = append(all, entry{p, info.Size(), info.ModTime()})
			total += info.Size()
		}
		return nil
	})
	sort.Slice(all, func(i, j int) bool { return all[i].at.Before(all[j].at) })
	for _, e := range all {
		if total <= target {
			break
		}
		if err := os.Remove(e.path); err == nil || errors.Is(err, fs.ErrNotExist) {
			total -= e.size
		}
	}
	c.size = total
}
