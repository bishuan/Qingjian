package metadata

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"os"
	"strings"

	"golang.org/x/text/encoding/charmap"
)

// ParseMOBI reads the title, authors, language and cover of a MOBI / AZW3
// (KF8) file from its PalmDB record 0 and EXTH header. Only the headers and
// the cover record are read, never the whole book.
func ParseMOBI(p string) (*Metadata, error) {
	f, err := os.Open(p)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	st, err := f.Stat()
	if err != nil {
		return nil, err
	}
	return parseMOBI(f, st.Size(), FormatOf(p))
}

var errBadMOBI = errors.New("metadata: not a MOBI file")

func parseMOBI(r io.ReaderAt, size int64, format string) (*Metadata, error) {
	head := make([]byte, 78)
	if _, err := r.ReadAt(head, 0); err != nil {
		return nil, errBadMOBI
	}
	if t := string(head[60:68]); t != "BOOKMOBI" && t != "TEXtREAd" {
		return nil, errBadMOBI
	}
	n := int(binary.BigEndian.Uint16(head[76:78]))
	if n == 0 || n > 1<<16 {
		return nil, errBadMOBI
	}
	recs := make([]byte, 8*n)
	if _, err := r.ReadAt(recs, 78); err != nil {
		return nil, errBadMOBI
	}
	offset := func(i int) int64 { return int64(binary.BigEndian.Uint32(recs[8*i:])) }
	end := func(i int) int64 {
		if i+1 < n {
			return offset(i + 1)
		}
		return size
	}
	record := func(i int, limit int64) []byte {
		if i < 0 || i >= n {
			return nil
		}
		start, stop := offset(i), end(i)
		if start >= stop || stop > size || stop-start > limit {
			return nil
		}
		b := make([]byte, stop-start)
		if _, err := r.ReadAt(b, start); err != nil {
			return nil
		}
		return b
	}

	m := &Metadata{Format: format, Title: strings.TrimRight(string(head[:32]), "\x00"), Direction: DirLTR}
	rec0 := record(0, 1<<20)
	if len(rec0) < 132 || string(rec0[16:20]) != "MOBI" {
		// Old PalmDoc: only the database name is available.
		return m, nil
	}
	u32 := func(b []byte, at int) uint32 {
		if at+4 > len(b) {
			return 0
		}
		return binary.BigEndian.Uint32(b[at:])
	}
	utf8 := u32(rec0, 28) == 65001
	text := func(b []byte) string {
		if !utf8 {
			if d, err := charmap.Windows1252.NewDecoder().Bytes(b); err == nil {
				b = d
			}
		}
		return strings.TrimSpace(string(bytes.TrimRight(b, "\x00")))
	}
	if off, l := int(u32(rec0, 84)), int(u32(rec0, 88)); off > 0 && l > 0 && off+l <= len(rec0) {
		m.Title = text(rec0[off : off+l])
	}
	firstImage := int(u32(rec0, 108))
	hdrLen := int(u32(rec0, 20))
	coverIdx := -1
	if u32(rec0, 128)&0x40 != 0 && 16+hdrLen+12 <= len(rec0) {
		exth := rec0[16+hdrLen:]
		if string(exth[:4]) == "EXTH" {
			count := int(u32(exth, 8))
			pos := 12
			for i := 0; i < count && pos+8 <= len(exth); i++ {
				typ, l := u32(exth, pos), int(u32(exth, pos+4))
				if l < 8 || pos+l > len(exth) {
					break
				}
				data := exth[pos+8 : pos+l]
				switch typ {
				case 100:
					if a := text(data); a != "" {
						m.Authors = append(m.Authors, a)
					}
				case 101:
					m.Publisher = text(data)
				case 103:
					m.Description = stripTags(text(data))
				case 105:
					if s := text(data); s != "" {
						m.Subjects = append(m.Subjects, s)
					}
				case 503:
					if s := text(data); s != "" {
						m.Title = s
					}
				case 524:
					m.Lang = text(data)
				case 201:
					if len(data) == 4 && firstImage > 0 {
						coverIdx = firstImage + int(binary.BigEndian.Uint32(data))
					}
				}
				pos += l
			}
		}
	}
	if coverIdx >= 0 {
		if img := record(coverIdx, 8<<20); len(img) > 4 {
			if mime := sniffImage(img); mime != "" {
				m.Cover, m.CoverMime = img, mime
			}
		}
	}
	return m, nil
}

func sniffImage(b []byte) string {
	switch {
	case bytes.HasPrefix(b, []byte{0xFF, 0xD8, 0xFF}):
		return "image/jpeg"
	case bytes.HasPrefix(b, []byte("\x89PNG")):
		return "image/png"
	case bytes.HasPrefix(b, []byte("GIF8")):
		return "image/gif"
	}
	return ""
}
