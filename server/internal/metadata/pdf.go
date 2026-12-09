package metadata

import (
	"bytes"
	"compress/zlib"
	"encoding/hex"
	"io"
	"os"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf16"
	"unicode/utf8"
)

// PDF support is intentionally basic: title, author and page count from the
// document information dictionary (located through the trailer's /Info
// reference, also inside compressed object streams), the XMP packet and the
// page tree. Rendering and covers are done client-side by pdf.js, which also
// decodes JPEG 2000 / JBIG2 scans that Go cannot.

const (
	pdfScanLimit   = 64 << 20
	pdfObjStmLimit = 8 << 20 // decompressed bytes inspected across object streams
)

var (
	pdfCountRe   = regexp.MustCompile(`/Type\s*/Pages\b[^>]*?/Count\s+(\d+)|/Count\s+(\d+)[^>]*?/Type\s*/Pages\b`)
	pdfPageRe    = regexp.MustCompile(`/Type\s*/Page\b`)
	pdfInfoRefRe = regexp.MustCompile(`/Info\s+(\d+)\s+(\d+)\s+R`)
	pdfObjStmRe  = regexp.MustCompile(`/Type\s*/ObjStm\b`)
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
	if !bytes.Contains(b[:min(len(b), 1024)], []byte("%PDF-")) {
		return nil, ErrUnsupported
	}
	objstm := pdfObjectStreams(b)
	m := &Metadata{Format: FormatPDF}
	if info := pdfInfoDict(b, objstm); info != nil {
		m.Title = pdfInfoString(info, "Title")
		if a := pdfInfoString(info, "Author"); a != "" {
			m.Authors = []string{a}
		}
		if s := pdfInfoString(info, "Subject"); s != "" {
			m.Subjects = []string{s}
		}
	}
	if m.Title == "" {
		if x := pdfXMPTitle.FindSubmatch(b); x != nil {
			if t := clean(stripTags(string(x[1]))); plausibleText(t) {
				m.Title = t
			}
		}
	}
	if len(m.Authors) == 0 {
		if x := pdfXMPAuthor.FindSubmatch(b); x != nil {
			if a := clean(stripTags(string(x[1]))); a != "" && plausibleText(a) {
				m.Authors = []string{a}
			}
		}
	}
	for _, src := range [][]byte{b, objstm} {
		for _, x := range pdfCountRe.FindAllSubmatch(src, -1) {
			g := x[1]
			if len(g) == 0 {
				g = x[2]
			}
			if n, err := strconv.Atoi(string(g)); err == nil && n > m.PageCount {
				m.PageCount = n
			}
		}
	}
	if m.PageCount == 0 {
		m.PageCount = len(pdfPageRe.FindAllIndex(b, -1)) + len(pdfPageRe.FindAllIndex(objstm, -1))
	}
	return m, nil
}

// pdfInfoDict returns the bytes of the document information dictionary: the
// object named by the last /Info reference (the newest trailer after
// incremental updates), looked up as a plain "N G obj" or inside an object
// stream. Nil when the file has none; other /Title keys (outline entries,
// annotations) are never used.
func pdfInfoDict(b, objstm []byte) []byte {
	refs := pdfInfoRefRe.FindAllSubmatch(b, -1)
	if len(refs) == 0 {
		return nil
	}
	ref := refs[len(refs)-1]
	num, gen := string(ref[1]), string(ref[2])
	objRe := regexp.MustCompile(`(?:^|[^0-9])` + num + `\s+` + gen + `\s+obj\b`)
	if locs := objRe.FindAllIndex(b, -1); len(locs) > 0 {
		return pdfDictAt(b, locs[len(locs)-1][1])
	}
	// Object streams: "<<objnum>> <<dict>>" with a header of number/offset pairs,
	// flattened by pdfObjectStreams into "\n%obj N\n<<...>>" chunks.
	if i := bytes.Index(objstm, []byte("\n%obj "+num+"\n")); i >= 0 {
		return pdfDictAt(objstm, i+len("\n%obj "+num+"\n"))
	}
	return nil
}

// pdfDictAt returns the balanced "<< ... >>" starting at or after i.
func pdfDictAt(b []byte, i int) []byte {
	start := bytes.Index(b[i:min(len(b), i+64)], []byte("<<"))
	if start < 0 {
		return nil
	}
	start += i
	depth := 0
	for j := start; j < len(b)-1; j++ {
		switch {
		case b[j] == '(': // skip literal strings, which may contain << >>
			lit := 0
			for ; j < len(b); j++ {
				if b[j] == '\\' {
					j++
					continue
				}
				if b[j] == '(' {
					lit++
				} else if b[j] == ')' {
					lit--
					if lit == 0 {
						break
					}
				}
			}
		case b[j] == '<' && b[j+1] == '<':
			depth++
			j++
		case b[j] == '>' && b[j+1] == '>':
			depth--
			j++
			if depth == 0 {
				return b[start : j+1]
			}
		}
	}
	return nil
}

// pdfObjectStreams inflates every FlateDecode object stream (PDF 1.5+) and
// returns their objects as "\n%obj N\n<object>" chunks, bounded by
// pdfObjStmLimit. Malformed streams are skipped.
func pdfObjectStreams(b []byte) []byte {
	var out bytes.Buffer
	for _, loc := range pdfObjStmRe.FindAllIndex(b, -1) {
		if out.Len() >= pdfObjStmLimit {
			break
		}
		// The stream dictionary starts before /Type; find its "stream" keyword.
		dictStart := bytes.LastIndex(b[max(0, loc[0]-512):loc[0]], []byte("obj"))
		if dictStart < 0 {
			continue
		}
		dictStart += max(0, loc[0]-512)
		dict := pdfDictAt(b, dictStart)
		if dict == nil || !bytes.Contains(dict, []byte("/FlateDecode")) {
			continue
		}
		first := pdfIntKey(dict, "First")
		n := pdfIntKey(dict, "N")
		s := bytes.Index(b[dictStart:], []byte("stream"))
		if s < 0 || first <= 0 || n <= 0 {
			continue
		}
		s += dictStart + len("stream")
		for s < len(b) && (b[s] == '\r' || b[s] == '\n') {
			s++
		}
		zr, err := zlib.NewReader(bytes.NewReader(b[s:]))
		if err != nil {
			continue
		}
		data, _ := io.ReadAll(io.LimitReader(zr, pdfObjStmLimit))
		_ = zr.Close()
		if first > len(data) {
			continue
		}
		head := strings.Fields(string(data[:first]))
		for k := 0; k+1 < len(head) && k/2 < n; k += 2 {
			off, err := strconv.Atoi(head[k+1])
			if err != nil || first+off > len(data) {
				break
			}
			end := len(data)
			if k+3 < len(head) {
				if next, err := strconv.Atoi(head[k+3]); err == nil && first+next <= len(data) && next >= off {
					end = first + next
				}
			}
			out.WriteString("\n%obj " + head[k] + "\n")
			out.Write(data[first+off : end])
		}
	}
	return out.Bytes()
}

var (
	pdfFirstRe = regexp.MustCompile(`/First\s+(\d+)\b`)
	pdfNRe     = regexp.MustCompile(`/N\s+(\d+)\b`)
)

func pdfIntKey(dict []byte, key string) int {
	re := pdfNRe
	if key == "First" {
		re = pdfFirstRe
	}
	if x := re.FindSubmatch(dict); x != nil {
		n, _ := strconv.Atoi(string(x[1]))
		return n
	}
	return 0
}

// plausibleText rejects strings that decoded to garbage, typically a UTF-16
// string written with a misaligned or missing byte-order mark (hyperref does
// this), which turns ASCII into CJK-looking runs such as "業洀攀搀".
func plausibleText(s string) bool {
	if s == "" {
		return false
	}
	total, bad := 0, 0
	for _, r := range s {
		total++
		if r == utf8.RuneError || (r < 0x20 && r != '\t') {
			bad++
		} else if r >= 0x100 && r&0xFF == 0 { // "X\0" read as one UTF-16 unit
			bad++
		}
	}
	return bad*4 < total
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
			if s := clean(pdfText(raw)); s != "" && plausibleText(s) {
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
