// Package comicarchive repacks a RAR (CBR) or 7z (CB7) comic as a ZIP with
// the same entries, for the Android app: it is bound with gomobile into the
// App's qingjian-archive module, so the phone imports CBR / CB7 offline with
// the same pure-Go decoders the server uses (internal/archive:
// nwaples/rardecode, bodgit/sevenzip) and then reads the result like a CBZ.
//
// The API is gomobile-friendly on purpose: strings in, an int and an error
// out. Errors start with a code the App turns into a message:
// "encrypted:", "toolarge:", "unsupported:" or "damaged:".
package comicarchive

import (
	"archive/zip"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"github.com/bishuan/Qingjian/server/internal/archive"
)

// MaxTotalSize bounds everything one archive may unpack to (4 GiB), so a
// crafted archive cannot fill the phone.
const MaxTotalSize int64 = 4 << 30

// Error codes at the start of ToZip's error messages.
const (
	CodeEncrypted   = "encrypted"
	CodeTooLarge    = "toolarge"
	CodeUnsupported = "unsupported"
	CodeDamaged     = "damaged"
)

func coded(code string, err error) error { return fmt.Errorf("%s: %w", code, err) }

// errTotal is returned when the unpacked entries pass MaxTotalSize.
var errTotal = errors.New("archive unpacks to more than 4 GiB")

// ToZip writes every regular file of the RAR or 7z archive at src, in
// archive order and under its cleaned name, into a new ZIP at dst (stored,
// not compressed again: comic pages are JPEG / PNG / WebP already). A ZIP
// src is copied the same way. dst is written next to itself and renamed
// into place, so it never exists half-written. Returns the number of files.
func ToZip(src, dst string) (int, error) {
	a, err := archive.Open(src)
	if err != nil {
		return 0, classify(err)
	}
	defer func() { _ = a.Close() }()

	tmp := dst + ".part"
	f, err := os.Create(tmp)
	if err != nil {
		return 0, err
	}
	ok := false
	defer func() {
		if !ok {
			_ = f.Close()
			_ = os.Remove(tmp)
		}
	}()
	zw := zip.NewWriter(f)
	n := 0
	var total int64
	stamp := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	err = a.Walk(func(e archive.Entry, r io.Reader) error {
		w, err := zw.CreateHeader(&zip.FileHeader{Name: e.Name, Method: zip.Store, Modified: stamp})
		if err != nil {
			return err
		}
		c, err := io.Copy(w, io.LimitReader(r, archive.MaxEntrySize+1))
		if err != nil {
			return err
		}
		if c > archive.MaxEntrySize {
			return archive.ErrTooLarge
		}
		if total += c; total > MaxTotalSize {
			return errTotal
		}
		n++
		return nil
	})
	if err != nil {
		return 0, classify(err)
	}
	if err := zw.Close(); err != nil {
		return 0, err
	}
	if err := f.Close(); err != nil {
		return 0, err
	}
	if err := os.Rename(tmp, dst); err != nil {
		_ = os.Remove(tmp)
		return 0, err
	}
	ok = true
	return n, nil
}

func classify(err error) error {
	switch {
	case errors.Is(err, archive.ErrEncrypted):
		return coded(CodeEncrypted, err)
	case errors.Is(err, archive.ErrTooLarge), errors.Is(err, errTotal):
		return coded(CodeTooLarge, err)
	case errors.Is(err, archive.ErrUnknownFormat):
		return coded(CodeUnsupported, err)
	case errors.Is(err, os.ErrNotExist), errors.Is(err, os.ErrPermission):
		return err
	}
	return coded(CodeDamaged, err)
}
