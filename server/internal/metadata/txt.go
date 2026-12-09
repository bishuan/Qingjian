package metadata

import (
	"archive/zip"
	"bytes"
	"fmt"
	"html"
	"io"
	"os"
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
	"golang.org/x/text/encoding/unicode"
	"golang.org/x/text/transform"
)

// MaxTXTSize bounds how much of a TXT file is loaded into memory.
const MaxTXTSize = 64 << 20

// chapterRe matches common Chinese and English chapter headings.
var chapterRe = regexp.MustCompile(`^\s*(第[0-9０-９零〇一二三四五六七八九十百千万两]+[章回节卷集部篇话]|序[章言]?|楔子|引子|前言|尾声|后记|番外|(?i:chapter|part)\s+[0-9ivxlc]+)(\s|：|:|·|$)`)

// DecodeText converts raw TXT bytes to UTF-8, detecting BOMs, then UTF-8,
// then falling back to GB18030 (a superset of GBK/GB2312) or Big5.
func DecodeText(b []byte) (string, string, error) {
	switch {
	case bytes.HasPrefix(b, []byte{0xEF, 0xBB, 0xBF}):
		return string(b[3:]), "utf-8", nil
	case bytes.HasPrefix(b, []byte{0xFF, 0xFE}):
		s, err := decodeWith(b, unicode.UTF16(unicode.LittleEndian, unicode.UseBOM).NewDecoder())
		return s, "utf-16le", err
	case bytes.HasPrefix(b, []byte{0xFE, 0xFF}):
		s, err := decodeWith(b, unicode.UTF16(unicode.BigEndian, unicode.UseBOM).NewDecoder())
		return s, "utf-16be", err
	}
	if utf8.Valid(b) {
		return string(b), "utf-8", nil
	}
	if s, err := decodeWith(b, simplifiedchinese.GB18030.NewDecoder()); err == nil && !strings.ContainsRune(s, utf8.RuneError) {
		return s, "gb18030", nil
	}
	if s, err := decodeWith(b, traditionalchinese.Big5.NewDecoder()); err == nil && !strings.ContainsRune(s, utf8.RuneError) {
		return s, "big5", nil
	}
	s, err := decodeWith(b, simplifiedchinese.GB18030.NewDecoder())
	return s, "gb18030", err
}

func decodeWith(b []byte, t transform.Transformer) (string, error) {
	out, _, err := transform.Bytes(t, b)
	return string(out), err
}

// TextSection is one chapter of a TXT book.
type TextSection struct {
	Title string
	Paras []string
}

// SplitText splits decoded text into chapters by heading lines. Text before
// the first heading becomes an untitled preface; with no headings, the text is
// cut into parts of roughly partSize characters so pages stay light.
func SplitText(text string, partSize int) []TextSection {
	text = strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
	var secs []TextSection
	cur := TextSection{}
	headings := 0
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(strings.TrimLeft(line, "\u3000\ufeff"))
		if line == "" {
			continue
		}
		if utf8.RuneCountInString(line) <= 40 && chapterRe.MatchString(line) {
			if cur.Title != "" || len(cur.Paras) > 0 {
				secs = append(secs, cur)
			}
			cur = TextSection{Title: line}
			headings++
			continue
		}
		cur.Paras = append(cur.Paras, line)
	}
	if cur.Title != "" || len(cur.Paras) > 0 {
		secs = append(secs, cur)
	}
	if headings > 0 || partSize <= 0 {
		return secs
	}
	// No headings: chunk by size.
	var out []TextSection
	part := TextSection{}
	n := 0
	for _, s := range secs {
		for _, p := range s.Paras {
			part.Paras = append(part.Paras, p)
			n += utf8.RuneCountInString(p)
			if n >= partSize {
				out = append(out, part)
				part, n = TextSection{}, 0
			}
		}
	}
	if len(part.Paras) > 0 {
		out = append(out, part)
	}
	if len(out) > 1 {
		for i := range out {
			out[i].Title = fmt.Sprintf("第 %d 部分", i+1)
		}
	}
	return out
}

// promoteTitle turns a leading line that repeats the book title into the
// first section's heading (common in TXT files: "书名\n\n正文…").
func promoteTitle(secs []TextSection, title string) []TextSection {
	if len(secs) > 0 && secs[0].Title == "" && len(secs[0].Paras) > 1 && strings.TrimSpace(secs[0].Paras[0]) == title {
		secs[0].Title = title
		secs[0].Paras = secs[0].Paras[1:]
	}
	return secs
}

func readTXT(path string) (string, string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", "", err
	}
	defer func() { _ = f.Close() }()
	b, err := io.ReadAll(io.LimitReader(f, MaxTXTSize))
	if err != nil {
		return "", "", err
	}
	return DecodeText(b)
}

// ParseTXT extracts the title (from the filename), encoding and chapters.
func ParseTXT(path string) (*Metadata, error) {
	text, enc, err := readTXT(path)
	if err != nil {
		return nil, err
	}
	m := &Metadata{Format: FormatTXT, Encoding: enc, Lang: guessLang(text)}
	m.Title, m.Authors = titleAuthorFromName(TitleFromFilename(path))
	for i, s := range promoteTitle(SplitText(text, 20000), m.Title) {
		if s.Title != "" {
			m.Chapters = append(m.Chapters, Chapter{Title: s.Title, Href: fmt.Sprintf("text/c%04d.xhtml", i)})
		}
	}
	m.PageCount = len(m.Chapters)
	return m, nil
}

// titleAuthorFromName handles the common "书名 - 作者" / "《书名》作者" patterns.
func titleAuthorFromName(name string) (string, []string) {
	if strings.HasPrefix(name, "《") {
		if i := strings.Index(name, "》"); i > 0 {
			title := name[len("《"):i]
			author := strings.Trim(strings.TrimSpace(name[i+len("》"):]), "-_ ")
			if author != "" {
				return title, []string{author}
			}
			return title, nil
		}
	}
	for _, sep := range []string{" - ", "——", "－"} {
		if parts := strings.SplitN(name, sep, 2); len(parts) == 2 && parts[0] != "" && parts[1] != "" {
			return strings.TrimSpace(parts[0]), []string{strings.TrimSpace(parts[1])}
		}
	}
	return name, nil
}

func guessLang(s string) string {
	if len(s) > 4096 {
		s = s[:4096]
	}
	han := 0
	total := 0
	for _, r := range s {
		if r > ' ' {
			total++
			if r >= 0x4E00 && r <= 0x9FFF {
				han++
			}
		}
	}
	if total > 0 && han*3 > total {
		return "zh"
	}
	return ""
}

// TXTToEPUB converts a TXT file to an EPUB 3 book (one XHTML document per
// detected chapter) so the reader can address every format with EPUB CFIs.
func TXTToEPUB(path string, w io.Writer) error {
	text, _, err := readTXT(path)
	if err != nil {
		return err
	}
	title, authors := titleAuthorFromName(TitleFromFilename(path))
	return BuildEPUB(w, EPUBSpec{Title: title, Authors: authors, Lang: firstNonEmpty(guessLang(text), "und"),
		Sections: promoteTitle(SplitText(text, 20000), title)})
}

func firstNonEmpty(a ...string) string {
	for _, s := range a {
		if s != "" {
			return s
		}
	}
	return ""
}

// EPUBSpec describes a generated EPUB.
type EPUBSpec struct {
	ID       string
	Title    string
	Authors  []string
	Lang     string
	Subjects []string
	Cover    []byte // JPEG
	Sections []TextSection
}

// BuildEPUB writes a minimal, valid EPUB 3 (with an NCX for EPUB 2 readers).
func BuildEPUB(w io.Writer, s EPUBSpec) error {
	zw := zip.NewWriter(w)
	mt, err := zw.CreateHeader(&zip.FileHeader{Name: "mimetype", Method: zip.Store})
	if err != nil {
		return err
	}
	if _, err := io.WriteString(mt, "application/epub+zip"); err != nil {
		return err
	}
	put := func(name, body string) error {
		f, err := zw.Create(name)
		if err != nil {
			return err
		}
		_, err = io.WriteString(f, body)
		return err
	}
	if err := put("META-INF/container.xml", `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`); err != nil {
		return err
	}
	esc := html.EscapeString
	id := s.ID
	if id == "" {
		id = "urn:qingjian:" + fmt.Sprintf("%x", len(s.Title)*7919+len(s.Sections))
	}
	var manifest, spine, nav, ncx strings.Builder
	if err := put("OEBPS/style.css", "body{margin:0;padding:0}h2{text-align:center;margin:1em 0 1.5em;font-weight:600}p{text-indent:2em;margin:0 0 .6em;text-align:justify}\n"); err != nil {
		return err
	}
	manifest.WriteString(`<item id="css" href="style.css" media-type="text/css"/>` + "\n")
	if len(s.Cover) > 0 {
		f, err := zw.Create("OEBPS/images/cover.jpg")
		if err != nil {
			return err
		}
		if _, err := f.Write(s.Cover); err != nil {
			return err
		}
		manifest.WriteString(`<item id="cover-image" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>` + "\n")
		if err := put("OEBPS/text/cover.xhtml", xhtmlDoc(s.Title, s.Lang,
			`<div style="text-align:center;margin:0;padding:0"><img src="../images/cover.jpg" alt="`+esc(s.Title)+`" style="max-width:100%;max-height:100vh"/></div>`)); err != nil {
			return err
		}
		manifest.WriteString(`<item id="cover" href="text/cover.xhtml" media-type="application/xhtml+xml"/>` + "\n")
		spine.WriteString(`<itemref idref="cover" linear="no"/>` + "\n")
	}
	for i, sec := range s.Sections {
		name := fmt.Sprintf("text/c%04d.xhtml", i)
		var body strings.Builder
		if sec.Title != "" {
			body.WriteString("<h2>" + esc(sec.Title) + "</h2>\n")
		}
		for _, p := range sec.Paras {
			body.WriteString("<p>" + esc(p) + "</p>\n")
		}
		title := sec.Title
		if title == "" {
			title = s.Title
		}
		if err := put("OEBPS/"+name, xhtmlDoc(title, s.Lang, body.String())); err != nil {
			return err
		}
		item := fmt.Sprintf("c%04d", i)
		fmt.Fprintf(&manifest, `<item id="%s" href="%s" media-type="application/xhtml+xml"/>`+"\n", item, name)
		fmt.Fprintf(&spine, `<itemref idref="%s"/>`+"\n", item)
		label := sec.Title
		if label == "" {
			label = s.Title
		}
		fmt.Fprintf(&nav, `<li><a href="%s">%s</a></li>`+"\n", name, esc(label))
		fmt.Fprintf(&ncx, `<navPoint id="n%d" playOrder="%d"><navLabel><text>%s</text></navLabel><content src="%s"/></navPoint>`+"\n",
			i+1, i+1, esc(label), name)
	}
	if err := put("OEBPS/nav.xhtml", `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="`+esc(s.Lang)+`" xml:lang="`+esc(s.Lang)+`">
<head><meta charset="UTF-8"/><title>目录</title></head>
<body><nav epub:type="toc" id="toc"><h1>目录</h1><ol>
`+nav.String()+`</ol></nav></body></html>`); err != nil {
		return err
	}
	manifest.WriteString(`<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>` + "\n")
	if err := put("OEBPS/toc.ncx", `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="`+esc(id)+`"/></head>
<docTitle><text>`+esc(s.Title)+`</text></docTitle><navMap>
`+ncx.String()+`</navMap></ncx>`); err != nil {
		return err
	}
	manifest.WriteString(`<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>` + "\n")
	var meta strings.Builder
	for _, a := range s.Authors {
		meta.WriteString("<dc:creator>" + esc(a) + "</dc:creator>\n")
	}
	for _, sub := range s.Subjects {
		meta.WriteString("<dc:subject>" + esc(sub) + "</dc:subject>\n")
	}
	if len(s.Cover) > 0 {
		meta.WriteString(`<meta name="cover" content="cover-image"/>` + "\n")
	}
	opf := `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="` + esc(s.Lang) + `">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">` + esc(id) + `</dc:identifier>
<dc:title>` + esc(s.Title) + `</dc:title>
<dc:language>` + esc(s.Lang) + `</dc:language>
` + meta.String() + `<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>
</metadata>
<manifest>
` + manifest.String() + `</manifest>
<spine toc="ncx">
` + spine.String() + `</spine>
</package>`
	if err := put("OEBPS/content.opf", opf); err != nil {
		return err
	}
	return zw.Close()
}

func xhtmlDoc(title, lang, body string) string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="` + html.EscapeString(lang) + `" xml:lang="` + html.EscapeString(lang) + `">
<head><meta charset="UTF-8"/><title>` + html.EscapeString(title) + `</title><link rel="stylesheet" type="text/css" href="../style.css"/></head>
<body>
` + body + `</body>
</html>
`
}
