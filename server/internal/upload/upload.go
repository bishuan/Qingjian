// Package upload receives book files over HTTP: it cleans the client's file
// name, checks the extension against the file's magic bytes, streams the body
// to a temporary file in the target library while hashing it (the file is
// never held in memory), and finally places it under a unique name.
package upload

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"
)

// Errors returned while receiving a file. The API maps each to a status code.
var (
	ErrUnsupportedType = errors.New("upload: unsupported file type")
	ErrTooLarge        = errors.New("upload: file too large")
	ErrEmpty           = errors.New("upload: empty file")
	ErrNoSpace         = errors.New("upload: no space left on the library disk")
)

// MismatchError reports that a file's content does not match its extension.
type MismatchError struct {
	Ext      string // ".epub"
	Detected string // what the content looks like, "" if unknown
}

func (e *MismatchError) Error() string {
	if e.Detected != "" {
		return fmt.Sprintf("upload: content is %s, not %s", e.Detected, e.Ext)
	}
	return fmt.Sprintf("upload: content does not match %s", e.Ext)
}

// Extensions are the accepted file extensions (lower case, with the dot).
var Extensions = []string{".epub", ".txt", ".cbz", ".cbr", ".cb7", ".pdf", ".mobi", ".azw3", ".fb2", ".zip"}

// Allowed reports whether ext (with dot, any case) is accepted.
func Allowed(ext string) bool {
	ext = strings.ToLower(ext)
	for _, e := range Extensions {
		if e == ext {
			return true
		}
	}
	return false
}

const (
	maxNameBytes = 180 // leaves room for " (99)" and the extension under the usual 255-byte limit
	tempPrefix   = ".qj-upload-"
	tempSuffix   = ".part"
	sniffLen     = 8 << 10
)

// SanitizeFilename turns a client-supplied file name into a safe base name:
// directory components (both / and \) are dropped, control and reserved
// characters replaced, leading dots and trailing dots/spaces removed (hidden
// files are ignored by the scanner, and Windows refuses trailing dots), the
// stem truncated on a rune boundary, and the extension lower-cased. It fails
// with ErrUnsupportedType when the extension is not accepted.
func SanitizeFilename(name string) (string, error) {
	if i := strings.LastIndexAny(name, `/\`); i >= 0 {
		name = name[i+1:]
	}
	ext := strings.ToLower(filepath.Ext(name))
	if !Allowed(ext) {
		return "", ErrUnsupportedType
	}
	stem := cleanStem(strings.TrimSuffix(name, filepath.Ext(name)))
	if stem == "" {
		stem = "book"
	}
	return stem + ext, nil
}

// SanitizeFolderName makes a series or volume name typed by the user safe as
// one folder name: no separators, control or reserved characters, no leading
// or trailing dots, at most maxNameBytes. It returns "" when nothing usable is
// left.
func SanitizeFolderName(name string) string {
	return cleanStem(strings.NewReplacer("/", "_", `\`, "_").Replace(name))
}

// cleanStem drops control and format characters, replaces characters Windows
// forbids, folds whitespace, trims dots and spaces at either end, caps the
// length and escapes reserved Windows device names.
func cleanStem(stem string) string {
	if !utf8.ValidString(stem) {
		stem = strings.ToValidUTF8(stem, "_")
	}
	var b strings.Builder
	for _, r := range stem {
		switch {
		case r < 0x20 || r == 0x7f || unicode.Is(unicode.Cf, r):
			continue
		case strings.ContainsRune(`<>:"|?*`, r):
			b.WriteRune('_')
		default:
			b.WriteRune(r)
		}
	}
	stem = strings.Join(strings.Fields(b.String()), " ")
	stem = strings.TrimLeft(stem, ". ")
	stem = strings.TrimRight(stem, ". ")
	for len(stem) > maxNameBytes {
		_, size := utf8.DecodeLastRuneInString(stem)
		stem = stem[:len(stem)-size]
	}
	stem = strings.TrimRight(stem, ". ")
	if reservedWindowsName(stem) {
		stem = "_" + stem
	}
	return stem
}

func reservedWindowsName(stem string) bool {
	s := strings.ToUpper(stem)
	switch s {
	case "CON", "PRN", "AUX", "NUL":
		return true
	}
	return len(s) == 4 && (strings.HasPrefix(s, "COM") || strings.HasPrefix(s, "LPT")) && s[3] >= '1' && s[3] <= '9'
}

var signatures = []struct {
	magic []byte
	at    int
	label string
}{
	{[]byte("PK\x03\x04"), 0, "ZIP"},
	{[]byte("PK\x05\x06"), 0, "ZIP"},
	{[]byte("Rar!\x1a\x07"), 0, "RAR"},
	{[]byte("7z\xbc\xaf\x27\x1c"), 0, "7z"},
	{[]byte("%PDF-"), 0, "PDF"},
	{[]byte("BOOKMOBI"), 60, "MOBI"},
	{[]byte("TEXtREAd"), 60, "MOBI"},
	{[]byte("MZ"), 0, "Windows executable"},
	{[]byte("\x7fELF"), 0, "ELF executable"},
	{[]byte("\xcf\xfa\xed\xfe"), 0, "Mach-O executable"},
	{[]byte("\xca\xfe\xba\xbe"), 0, "Mach-O executable"},
	{[]byte("#!"), 0, "script"},
	{[]byte("\x1f\x8b"), 0, "gzip"},
	{[]byte("\x89PNG"), 0, "PNG image"},
	{[]byte("\xff\xd8\xff"), 0, "JPEG image"},
	{[]byte("GIF8"), 0, "GIF image"},
	{[]byte("\xd0\xcf\x11\xe0"), 0, "MS Office document"},
}

// Detect names well-known binary formats from a file's first bytes ("" when
// unknown). Used for error messages and to keep binaries out of .txt.
func Detect(head []byte) string {
	for _, s := range signatures {
		if len(head) >= s.at+len(s.magic) && bytes.Equal(head[s.at:s.at+len(s.magic)], s.magic) {
			return s.label
		}
	}
	return ""
}

// Sniff checks that head (the first bytes of a file, up to 8 KiB) matches
// the extension ext. TXT has no magic number: it is accepted unless it looks
// like a known binary or contains NUL bytes without a UTF-16 byte-order mark.
func Sniff(ext string, head []byte) error {
	ext = strings.ToLower(ext)
	if len(head) == 0 {
		return ErrEmpty
	}
	detected := Detect(head)
	ok := false
	switch ext {
	case ".epub", ".zip":
		ok = bytes.HasPrefix(head, []byte("PK\x03\x04"))
	case ".cbz", ".cbr", ".cb7":
		// Comic archives are read by content, and mislabelled ones (a ZIP
		// named .cbr) are common, so any of the three containers is fine.
		ok = bytes.HasPrefix(head, []byte("PK\x03\x04")) || detected == "RAR" || detected == "7z"
	case ".pdf":
		// Some generators put junk before the header; readers accept it in the first KiB.
		ok = bytes.Contains(head[:min(len(head), 1024)], []byte("%PDF-"))
	case ".mobi", ".azw3":
		ok = detected == "MOBI"
	case ".fb2":
		body := bytes.TrimPrefix(head, []byte("\xef\xbb\xbf"))
		ok = bytes.HasPrefix(bytes.TrimLeft(body, " \t\r\n"), []byte("<")) && bytes.Contains(body, []byte("<FictionBook"))
	case ".txt":
		utf16 := bytes.HasPrefix(head, []byte("\xff\xfe")) || bytes.HasPrefix(head, []byte("\xfe\xff"))
		ok = detected == "" && (utf16 || !bytes.Contains(head, []byte{0}))
	default:
		return ErrUnsupportedType
	}
	if !ok {
		return &MismatchError{Ext: ext, Detected: detected}
	}
	return nil
}

// Received is a fully received, validated upload waiting in a temporary file
// inside the target directory.
type Received struct {
	TempPath string
	Hash     string // hex SHA-256
	Size     int64
	dir      string
}

// Receive streams r into a hidden temporary file in dir, checking the first
// bytes against ext and enforcing maxBytes. The body is read in fixed-size
// chunks and hashed on the way, so memory use does not grow with the file.
// On any error the temporary file is removed.
func Receive(dir, ext string, r io.Reader, maxBytes int64) (rc *Received, err error) {
	f, err := os.CreateTemp(dir, tempPrefix+"*"+tempSuffix)
	if err != nil {
		return nil, diskErr(err)
	}
	defer func() {
		if err != nil {
			_ = f.Close()
			_ = os.Remove(f.Name())
		}
	}()
	head := make([]byte, sniffLen)
	n, rerr := io.ReadFull(r, head)
	head = head[:n]
	if rerr != nil && !errors.Is(rerr, io.EOF) && !errors.Is(rerr, io.ErrUnexpectedEOF) {
		return nil, rerr
	}
	if int64(n) > maxBytes {
		return nil, ErrTooLarge
	}
	if err := Sniff(ext, head); err != nil {
		return nil, err
	}
	h := sha256.New()
	w := io.MultiWriter(f, h)
	if _, err := w.Write(head); err != nil {
		return nil, diskErr(err)
	}
	size := int64(n)
	if rerr == nil { // more to come
		// One byte past the limit is enough to know the file is too large.
		left := maxBytes - size
		copied, err := io.Copy(w, io.LimitReader(r, left+1))
		if err != nil {
			return nil, diskErr(err)
		}
		if copied > left {
			return nil, ErrTooLarge
		}
		size += copied
	}
	if err := f.Sync(); err != nil {
		return nil, diskErr(err)
	}
	if err := f.Close(); err != nil {
		return nil, diskErr(err)
	}
	return &Received{TempPath: f.Name(), Hash: hex.EncodeToString(h.Sum(nil)), Size: size, dir: dir}, nil
}

func diskErr(err error) error {
	if errors.Is(err, syscall.ENOSPC) {
		return ErrNoSpace
	}
	return err
}

// Discard removes the temporary file.
func (rc *Received) Discard() { _ = os.Remove(rc.TempPath) }

// Place moves the temporary file to dir/name, or to "name (2).ext", "name
// (3).ext"… when that name is taken. An existing file is never overwritten:
// the final name is reserved with O_EXCL before the rename.
func (rc *Received) Place(name string) (string, error) { return rc.PlaceIn("", name) }

// PlaceIn is Place into sub, a relative folder of the library made of
// SanitizeFolderName segments (a series folder such as "青鸾殇/秦璐").
func (rc *Received) PlaceIn(sub, name string) (string, error) {
	if name != filepath.Base(name) || name == "" || name[0] == '.' {
		return "", fmt.Errorf("upload: unsafe name %q", name)
	}
	dir := rc.dir
	if sub != "" {
		for _, seg := range strings.Split(sub, "/") {
			if seg == "" || seg != filepath.Base(seg) || seg[0] == '.' {
				return "", fmt.Errorf("upload: unsafe folder %q", sub)
			}
		}
		dir = filepath.Join(rc.dir, filepath.FromSlash(sub))
		if err := os.MkdirAll(dir, 0o755); err != nil { //nolint:gosec // G301: library folders are shared like the files
			return "", diskErr(err)
		}
	}
	ext := filepath.Ext(name)
	stem := strings.TrimSuffix(name, ext)
	for i := 1; i <= 1000; i++ {
		candidate := name
		if i > 1 {
			candidate = fmt.Sprintf("%s (%d)%s", stem, i, ext)
		}
		p := filepath.Join(dir, candidate)
		// Book files are shared with other tools (Calibre, SMB shares), like the rest of a library.
		f, err := os.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644) //nolint:gosec // G302: see above
		if errors.Is(err, os.ErrExist) {
			continue
		}
		if err != nil {
			return "", diskErr(err)
		}
		_ = f.Close()
		if err := os.Rename(rc.TempPath, p); err != nil {
			_ = os.Remove(p)
			return "", err
		}
		_ = os.Chmod(p, 0o644) //nolint:gosec // G302: CreateTemp made it 0600; library files are world-readable
		return p, nil
	}
	return "", errors.New("upload: too many files with the same name")
}

// CleanStale removes temporary files older than maxAge left in dir by
// interrupted uploads (for example a server restart mid-transfer).
func CleanStale(dir string, maxAge time.Duration) {
	matches, _ := filepath.Glob(filepath.Join(dir, tempPrefix+"*"+tempSuffix))
	for _, m := range matches {
		if st, err := os.Stat(m); err == nil && time.Since(st.ModTime()) > maxAge {
			_ = os.Remove(m)
		}
	}
}
