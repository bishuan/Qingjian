package metadata

import (
	"bytes"
	"encoding/hex"
	"io"
	"os"
	"regexp"
	"strconv"
	"unicode/utf16"
)

// PDF support is intentionally basic (M1): title, author and page count from
// the uncompressed document information dictionary / XMP packet and the page
// tree. Rendering is done client-side by foliate-js (pdf.js).

const pdfScanLimit = 64 << 20

var (
	pdfCountRe   = regexp.MustCompile(`/Type\s*/Pages\b[^>]*?/Count\s+(\d+)|/Count\s+(\d+)[^>]*?/Type\s*/Pages\b`)
	pdfPageRe    = regexp.MustCompile(`/Type\s*/Page\b`)
	pdfXMPTitle  = regexp.MustCompile(`(?s)<dc:title>.*?<rdf:li[^>]*>(.*?)</rdf:li>`)
	pdfXMPAuthor = regexp.MustCompile(`(?s)<dc:creator>.*?<rdf:li[^>]*>(.*?)</rdf:li>`)
)

// ParsePDF extracts basic PDF information.
func ParsePDF(p string) (*Metadata, error) {
	f, err := os.Open(p)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	b, err := io.ReadAll(io.LimitReader(f, pdfScanLimit))
	if err != nil {
		return nil, err
	}
	if !bytes.HasPrefix(b, []byte("%PDF-")) {
		return nil, ErrUnsupported
	}
	m := &Metadata{Format: FormatPDF}
	m.Title = pdfInfoString(b, "Title")
	if a := pdfInfoString(b, "Author"); a != "" {
		m.Authors = []string{a}
	}
	if s := pdfInfoString(b, "Subject"); s != "" {
		m.Subjects = []string{s}
	}
	if m.Title == "" {
		if x := pdfXMPTitle.FindSubmatch(b); x != nil {
			m.Title = clean(stripTags(string(x[1])))
		}
	}
	if len(m.Authors) == 0 {
		if x := pdfXMPAuthor.FindSubmatch(b); x != nil {
			if a := clean(stripTags(string(x[1]))); a != "" {
				m.Authors = []string{a}
			}
		}
	}
	for _, x := range pdfCountRe.FindAllSubmatch(b, -1) {
		g := x[1]
		if len(g) == 0 {
			g = x[2]
		}
		if n, err := strconv.Atoi(string(g)); err == nil && n > m.PageCount {
			m.PageCount = n
		}
	}
	if m.PageCount == 0 {
		m.PageCount = len(pdfPageRe.FindAllIndex(b, -1))
	}
	return m, nil
}

// pdfInfoString finds "/Key (literal)" or "/Key <hex>" and decodes it.
func pdfInfoString(b []byte, key string) string {
	k := []byte("/" + key)
	for i := 0; ; {
		j := bytes.Index(b[i:], k)
		if j < 0 {
			return ""
		}
		i += j + len(k)
		rest := bytes.TrimLeft(b[i:], " \r\n\t")
		if len(rest) == 0 {
			return ""
		}
		var raw []byte
		switch rest[0] {
		case '(':
			raw = pdfLiteral(rest[1:])
		case '<':
			if len(rest) > 1 && rest[1] != '<' {
				end := bytes.IndexByte(rest, '>')
				if end < 0 {
					return ""
				}
				h := bytes.Map(func(r rune) rune {
					if r == ' ' || r == '\n' || r == '\r' {
						return -1
					}
					return r
				}, rest[1:end])
				if len(h)%2 == 1 {
					h = append(h, '0')
				}
				raw, _ = hex.DecodeString(string(h))
			}
		}
		if raw != nil {
			if s := clean(pdfText(raw)); s != "" {
				return s
			}
		}
	}
}

func pdfLiteral(b []byte) []byte {
	var out []byte
	depth := 0
	for i := 0; i < len(b); i++ {
		c := b[i]
		switch c {
		case '\\':
			if i+1 >= len(b) {
				return out
			}
			i++
			switch b[i] {
			case 'n':
				out = append(out, '\n')
			case 'r':
				out = append(out, '\r')
			case 't':
				out = append(out, '\t')
			case 'b', 'f':
			case '\r', '\n':
			default:
				if b[i] >= '0' && b[i] <= '7' {
					v := 0
					k := 0
					for ; k < 3 && i+k < len(b) && b[i+k] >= '0' && b[i+k] <= '7'; k++ {
						v = v*8 + int(b[i+k]-'0')
					}
					i += k - 1
					out = append(out, byte(v))
				} else {
					out = append(out, b[i])
				}
			}
		case '(':
			depth++
			out = append(out, c)
		case ')':
			if depth == 0 {
				return out
			}
			depth--
			out = append(out, c)
		default:
			out = append(out, c)
		}
	}
	return out
}

// pdfText decodes UTF-16BE (with BOM), UTF-8 (with BOM) or PDFDocEncoding
// (approximated as Latin-1).
func pdfText(b []byte) string {
	if len(b) >= 2 && b[0] == 0xFE && b[1] == 0xFF {
		u := make([]uint16, 0, len(b)/2)
		for i := 2; i+1 < len(b); i += 2 {
			u = append(u, uint16(b[i])<<8|uint16(b[i+1]))
		}
		return string(utf16.Decode(u))
	}
	if len(b) >= 3 && b[0] == 0xEF && b[1] == 0xBB && b[2] == 0xBF {
		return string(b[3:])
	}
	r := make([]rune, len(b))
	for i, c := range b {
		r[i] = rune(c)
	}
	return string(r)
}
