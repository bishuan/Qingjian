// Package archive reads comic archives — ZIP (CBZ), RAR 1.5–5 (CBR) and 7z
// (CB7) — behind one small interface, in pure Go. The format is detected
// from the file's magic number, not its extension, because CBR files that are
// really ZIPs (and the reverse) are common.
package archive

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"strings"

	"github.com/bodgit/sevenzip"
	"github.com/nwaples/rardecode/v2"
)

// MaxEntrySize bounds one decompressed entry (a page image or ComicInfo.xml).
const MaxEntrySize = 100 << 20

var (
	// ErrUnknownFormat is returned for files that are not ZIP, RAR or 7z.
	ErrUnknownFormat = errors.New("archive: not a zip, rar or 7z file")
	// ErrNotFound is returned by Open for a name that is not in the archive.
	ErrNotFound = errors.New("archive: entry not found")
	// ErrEncrypted is returned for password-protected archives.
	ErrEncrypted = errors.New("archive: encrypted archives are not supported")
	// ErrTooLarge is returned for entries above MaxEntrySize.
	ErrTooLarge = errors.New("archive: entry too large")
)

// Kind names an archive format.
type Kind string

// Archive formats.
const (
	ZIP      Kind = "zip"
	RAR      Kind = "rar"
	SevenZip Kind = "7z"
)

// Entry is one regular file in an archive.
type Entry struct {
	Name string // slash-separated path inside the archive
	Size int64  // uncompressed size, -1 when unknown
}

// Archive is an open comic archive.
type Archive interface {
	Kind() Kind
	// Entries lists regular files in archive order.
	Entries() []Entry
	// Solid reports whether entries can only be decoded in order, so that
	// reading one late entry means decompressing everything before it.
	Solid() bool
	// Open opens one entry. On solid archives it decodes every entry before
	// it; prefer Walk when reading many entries.
	Open(name string) (io.ReadCloser, error)
	// Walk streams every regular file in archive order until fn returns an
	// error (ErrStop ends the walk without error).
	Walk(fn func(e Entry, r io.Reader) error) error
	Close() error
}

// ErrStop ends a Walk early without an error.
var ErrStop = errors.New("archive: stop")

// Detect returns the archive kind of a file header, or "".
func Detect(head []byte) Kind {
	switch {
	case bytes.HasPrefix(head, []byte("PK\x03\x04")), bytes.HasPrefix(head, []byte("PK\x05\x06")):
		return ZIP
	case bytes.HasPrefix(head, []byte("Rar!\x1a\x07")):
		return RAR
	case bytes.HasPrefix(head, []byte("7z\xbc\xaf\x27\x1c")):
		return SevenZip
	}
	return ""
}

// Open opens the archive at p, detecting its format.
func Open(p string) (Archive, error) {
	f, err := os.Open(p)
	if err != nil {
		return nil, err
	}
	head := make([]byte, 8)
	n, _ := io.ReadFull(f, head)
	_ = f.Close()
	switch Detect(head[:n]) {
	case ZIP:
		zr, err := zip.OpenReader(p)
		if err != nil {
			return nil, fmt.Errorf("zip: %w", err)
		}
		return newZip(zr), nil
	case RAR:
		return openRAR(p)
	case SevenZip:
		return open7z(p)
	}
	return nil, ErrUnknownFormat
}

// ReadAll reads one entry, refusing entries above limit bytes.
func ReadAll(a Archive, name string, limit int64) ([]byte, error) {
	rc, err := a.Open(name)
	if err != nil {
		return nil, err
	}
	defer func() { _ = rc.Close() }()
	return readLimited(rc, limit)
}

func readLimited(r io.Reader, limit int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, ErrTooLarge
	}
	return b, nil
}

// size64 converts an archive's unsigned size, mapping overflow to unknown.
func size64(n uint64) int64 {
	if n > 1<<62 {
		return -1
	}
	return int64(n)
}

// clean normalises an entry name: forward slashes, no leading "./" or "/".
func clean(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = strings.TrimLeft(path.Clean("/"+name), "/")
	return name
}

// ---- ZIP ----

type zipArchive struct {
	zr      *zip.ReadCloser
	entries []Entry
	files   map[string]*zip.File
}

func newZip(zr *zip.ReadCloser) *zipArchive {
	z := &zipArchive{zr: zr, files: map[string]*zip.File{}}
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		n := clean(f.Name)
		if _, dup := z.files[n]; dup {
			continue
		}
		z.files[n] = f
		z.entries = append(z.entries, Entry{Name: n, Size: size64(f.UncompressedSize64)})
	}
	return z
}

func (z *zipArchive) Kind() Kind       { return ZIP }
func (z *zipArchive) Entries() []Entry { return z.entries }
func (z *zipArchive) Solid() bool      { return false }
func (z *zipArchive) Close() error     { return z.zr.Close() }
func (z *zipArchive) file(name string) (*zip.File, error) {
	f, ok := z.files[name]
	if !ok {
		return nil, ErrNotFound
	}
	if f.UncompressedSize64 > MaxEntrySize {
		return nil, ErrTooLarge
	}
	if f.Flags&0x1 != 0 {
		return nil, ErrEncrypted
	}
	return f, nil
}

func (z *zipArchive) Open(name string) (io.ReadCloser, error) {
	f, err := z.file(name)
	if err != nil {
		return nil, err
	}
	return f.Open()
}

func (z *zipArchive) Walk(fn func(Entry, io.Reader) error) error {
	for _, e := range z.entries {
		rc, err := z.Open(e.Name)
		if err != nil {
			return err
		}
		err = fn(e, rc)
		_ = rc.Close()
		if errors.Is(err, ErrStop) {
			return nil
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// ---- RAR ----

type rarArchive struct {
	path    string
	entries []Entry
	files   map[string]*rardecode.File
	solid   bool
}

func openRAR(p string) (*rarArchive, error) {
	list, err := rardecode.List(p, rardecode.SkipCheck)
	if err != nil {
		return nil, rarErr(err)
	}
	a := &rarArchive{path: p, files: map[string]*rardecode.File{}}
	for _, f := range list {
		if f.Encrypted || f.HeaderEncrypted {
			return nil, ErrEncrypted
		}
		if f.Solid {
			a.solid = true
		}
		if f.IsDir || !f.Mode().IsRegular() {
			continue
		}
		n := clean(f.Name)
		if _, dup := a.files[n]; dup {
			continue
		}
		a.files[n] = f
		size := f.UnPackedSize
		if f.UnKnownSize {
			size = -1
		}
		a.entries = append(a.entries, Entry{Name: n, Size: size})
	}
	return a, nil
}

func rarErr(err error) error {
	if errors.Is(err, rardecode.ErrArchiveEncrypted) || errors.Is(err, rardecode.ErrArchivedFileEncrypted) {
		return ErrEncrypted
	}
	return fmt.Errorf("rar: %w", err)
}

func (a *rarArchive) Kind() Kind       { return RAR }
func (a *rarArchive) Entries() []Entry { return a.entries }
func (a *rarArchive) Solid() bool      { return a.solid }
func (a *rarArchive) Close() error     { return nil }

func (a *rarArchive) Open(name string) (io.ReadCloser, error) {
	f, ok := a.files[name]
	if !ok {
		return nil, ErrNotFound
	}
	if f.UnPackedSize > MaxEntrySize {
		return nil, ErrTooLarge
	}
	if !a.solid {
		rc, err := f.Open()
		if err != nil {
			return nil, rarErr(err)
		}
		return rc, nil
	}
	// Solid: decode in order up to the entry, keeping only its bytes.
	var out []byte
	err := a.Walk(func(e Entry, r io.Reader) error {
		if e.Name != name {
			return nil
		}
		b, err := readLimited(r, MaxEntrySize)
		out = b
		if err != nil {
			return err
		}
		return ErrStop
	})
	if err != nil {
		return nil, err
	}
	if out == nil {
		return nil, ErrNotFound
	}
	return io.NopCloser(bytes.NewReader(out)), nil
}

func (a *rarArchive) Walk(fn func(Entry, io.Reader) error) error {
	rc, err := rardecode.OpenReader(a.path, rardecode.SkipCheck)
	if err != nil {
		return rarErr(err)
	}
	defer func() { _ = rc.Close() }()
	for {
		h, err := rc.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return rarErr(err)
		}
		if h.IsDir || !h.Mode().IsRegular() {
			continue
		}
		n := clean(h.Name)
		if _, known := a.files[n]; !known {
			continue
		}
		err = fn(Entry{Name: n, Size: h.UnPackedSize}, io.LimitReader(rc, MaxEntrySize+1))
		if errors.Is(err, ErrStop) {
			return nil
		}
		if err != nil {
			return err
		}
	}
}

// ---- 7z ----

type sevenZipArchive struct {
	rc      *sevenzip.ReadCloser
	entries []Entry
	files   map[string]*sevenzip.File
	solid   bool
}

func open7z(p string) (*sevenZipArchive, error) {
	rc, err := sevenzip.OpenReader(p)
	if err != nil {
		var re *sevenzip.ReadError
		if errors.As(err, &re) && re.Encrypted {
			return nil, ErrEncrypted
		}
		return nil, fmt.Errorf("7z: %w", err)
	}
	a := &sevenZipArchive{rc: rc, files: map[string]*sevenzip.File{}}
	streams := map[int]int{}
	for _, f := range rc.File {
		if f.FileInfo().IsDir() {
			continue
		}
		streams[f.Stream]++
		if streams[f.Stream] > 1 {
			a.solid = true
		}
		n := clean(f.Name)
		if _, dup := a.files[n]; dup {
			continue
		}
		a.files[n] = f
		a.entries = append(a.entries, Entry{Name: n, Size: size64(f.UncompressedSize)})
	}
	return a, nil
}

func (a *sevenZipArchive) Kind() Kind       { return SevenZip }
func (a *sevenZipArchive) Entries() []Entry { return a.entries }
func (a *sevenZipArchive) Solid() bool      { return a.solid }
func (a *sevenZipArchive) Close() error     { return a.rc.Close() }

func (a *sevenZipArchive) Open(name string) (io.ReadCloser, error) {
	f, ok := a.files[name]
	if !ok {
		return nil, ErrNotFound
	}
	if f.UncompressedSize > MaxEntrySize {
		return nil, ErrTooLarge
	}
	rc, err := f.Open()
	if err != nil {
		var re *sevenzip.ReadError
		if errors.As(err, &re) && re.Encrypted {
			return nil, ErrEncrypted
		}
		return nil, fmt.Errorf("7z: %w", err)
	}
	return rc, nil
}

// Walk reads entries in archive order; sevenzip keeps the decoder of a solid
// block open between consecutive files, so this is one pass per block.
func (a *sevenZipArchive) Walk(fn func(Entry, io.Reader) error) error {
	for _, e := range a.entries {
		rc, err := a.Open(e.Name)
		if err != nil {
			return err
		}
		err = fn(e, rc)
		_ = rc.Close()
		if errors.Is(err, ErrStop) {
			return nil
		}
		if err != nil {
			return err
		}
	}
	return nil
}
