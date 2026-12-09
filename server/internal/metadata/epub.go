package metadata

import (
	"archive/zip"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"path"
	"strings"
)

const maxXMLSize = 8 << 20 // guard against zip bombs in metadata files

type container struct {
	Rootfiles []struct {
		FullPath  string `xml:"full-path,attr"`
		MediaType string `xml:"media-type,attr"`
	} `xml:"rootfiles>rootfile"`
}

type opfMeta struct {
	Name     string `xml:"name,attr"`
	Content  string `xml:"content,attr"`
	Property string `xml:"property,attr"`
	Refines  string `xml:"refines,attr"`
	ID       string `xml:"id,attr"`
	Value    string `xml:",chardata"`
}

type opfText struct {
	ID    string `xml:"id,attr"`
	Value string `xml:",chardata"`
}

type opfPackage struct {
	Metadata struct {
		Titles      []opfText `xml:"title"`
		Creators    []opfText `xml:"creator"`
		Languages   []string  `xml:"language"`
		Publisher   string    `xml:"publisher"`
		Description string    `xml:"description"`
		Subjects    []string  `xml:"subject"`
		Identifiers []opfText `xml:"identifier"`
		Metas       []opfMeta `xml:"meta"`
	} `xml:"metadata"`
	Manifest []struct {
		ID         string `xml:"id,attr"`
		Href       string `xml:"href,attr"`
		MediaType  string `xml:"media-type,attr"`
		Properties string `xml:"properties,attr"`
	} `xml:"manifest>item"`
	Spine struct {
		Toc       string `xml:"toc,attr"`
		Direction string `xml:"page-progression-direction,attr"`
		Itemrefs  []struct {
			IDRef string `xml:"idref,attr"`
		} `xml:"itemref"`
	} `xml:"spine"`
}

type zipFS struct {
	files map[string]*zip.File
}

func newZipFS(r *zip.Reader) *zipFS {
	z := &zipFS{files: map[string]*zip.File{}}
	for _, f := range r.File {
		z.files[f.Name] = f
	}
	return z
}

func (z *zipFS) read(name string, limit int64) ([]byte, error) {
	f, ok := z.files[name]
	if !ok {
		// Some producers percent-encode or vary case in hrefs.
		for k, v := range z.files {
			if strings.EqualFold(k, name) {
				f, ok = v, true
				break
			}
		}
	}
	if !ok {
		return nil, fmt.Errorf("epub: missing %s", name)
	}
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer func() { _ = rc.Close() }()
	b, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, fmt.Errorf("epub: %s too large", name)
	}
	return b, nil
}

func unmarshalXML(b []byte, v any) error {
	d := xml.NewDecoder(strings.NewReader(string(b)))
	d.Strict = false
	d.CharsetReader = func(_ string, in io.Reader) (io.Reader, error) { return in, nil }
	d.Entity = xml.HTMLEntity
	return d.Decode(v)
}

// ParseEPUB reads the OPF package document of an EPUB 2/3.
func ParseEPUB(p string) (*Metadata, error) {
	zr, err := zip.OpenReader(p)
	if err != nil {
		return nil, fmt.Errorf("epub: %w", err)
	}
	defer func() { _ = zr.Close() }()
	return parseEPUB(&zr.Reader)
}

func parseEPUB(zr *zip.Reader) (*Metadata, error) {
	z := newZipFS(zr)
	cb, err := z.read("META-INF/container.xml", maxXMLSize)
	if err != nil {
		return nil, err
	}
	var c container
	if err := unmarshalXML(cb, &c); err != nil {
		return nil, fmt.Errorf("epub: container.xml: %w", err)
	}
	opfPath := ""
	for _, rf := range c.Rootfiles {
		if rf.MediaType == "" || rf.MediaType == "application/oebps-package+xml" {
			opfPath = rf.FullPath
			break
		}
	}
	if opfPath == "" {
		return nil, errors.New("epub: no OPF rootfile")
	}
	ob, err := z.read(opfPath, maxXMLSize)
	if err != nil {
		return nil, err
	}
	var pkg opfPackage
	if err := unmarshalXML(ob, &pkg); err != nil {
		return nil, fmt.Errorf("epub: opf: %w", err)
	}
	base := path.Dir(opfPath)
	resolve := func(href string) string {
		href = strings.SplitN(href, "#", 2)[0]
		return path.Clean(path.Join(base, unescape(href)))
	}

	md := pkg.Metadata
	m := &Metadata{Format: FormatEPUB}
	if len(md.Titles) > 0 {
		m.Title = clean(md.Titles[0].Value)
	}
	for _, c := range md.Creators {
		if v := clean(c.Value); v != "" {
			m.Authors = append(m.Authors, v)
		}
	}
	if len(md.Languages) > 0 {
		m.Lang = clean(md.Languages[0])
	}
	m.Publisher = clean(md.Publisher)
	m.Description = clean(stripTags(md.Description))
	for _, s := range md.Subjects {
		if s = clean(s); s != "" {
			m.Subjects = append(m.Subjects, s)
		}
	}
	if len(md.Identifiers) > 0 {
		m.Identifier = clean(md.Identifiers[0].Value)
	}
	coverID := ""
	for _, mt := range md.Metas {
		switch {
		case mt.Name == "cover":
			coverID = mt.Content
		case mt.Name == "calibre:series":
			m.Series = clean(mt.Content)
		case mt.Name == "calibre:series_index":
			m.SeriesIndex = clean(mt.Content)
		case mt.Property == "belongs-to-collection" && m.Series == "":
			m.Series = clean(mt.Value)
		case mt.Property == "rendition:layout" && clean(mt.Value) == "pre-paginated":
			m.FixedLayout = true
		}
	}
	if pkg.Spine.Direction == "rtl" {
		m.Direction = DirRTL
	}

	// Cover: EPUB3 properties="cover-image", EPUB2 <meta name="cover">, then
	// any image whose id/href mentions "cover".
	var coverHref, coverMime, navHref, ncxHref string
	for _, it := range pkg.Manifest {
		props := " " + it.Properties + " "
		if strings.Contains(props, " cover-image ") {
			coverHref, coverMime = it.Href, it.MediaType
		}
		if strings.Contains(props, " nav ") {
			navHref = it.Href
		}
		if it.ID == pkg.Spine.Toc || it.MediaType == "application/x-dtbncx+xml" {
			ncxHref = it.Href
		}
	}
	if coverHref == "" && coverID != "" {
		for _, it := range pkg.Manifest {
			if it.ID == coverID && strings.HasPrefix(it.MediaType, "image/") {
				coverHref, coverMime = it.Href, it.MediaType
			}
		}
	}
	if coverHref == "" {
		for _, it := range pkg.Manifest {
			if strings.HasPrefix(it.MediaType, "image/") &&
				(strings.Contains(strings.ToLower(it.ID), "cover") || strings.Contains(strings.ToLower(it.Href), "cover")) {
				coverHref, coverMime = it.Href, it.MediaType
				break
			}
		}
	}
	if coverHref != "" {
		if b, err := z.read(resolve(coverHref), 20<<20); err == nil {
			m.Cover, m.CoverMime = b, coverMime
		}
	}

	// Table of contents: EPUB3 nav document, else NCX.
	if navHref != "" {
		if b, err := z.read(resolve(navHref), maxXMLSize); err == nil {
			m.Chapters = parseNav(b, path.Dir(resolve(navHref)), base)
		}
	}
	if len(m.Chapters) == 0 && ncxHref != "" {
		if b, err := z.read(resolve(ncxHref), maxXMLSize); err == nil {
			m.Chapters = parseNCX(b, path.Dir(resolve(ncxHref)), base)
		}
	}
	m.PageCount = len(pkg.Spine.Itemrefs)
	return m, nil
}

type ncxPoint struct {
	Label   string `xml:"navLabel>text"`
	Content struct {
		Src string `xml:"src,attr"`
	} `xml:"content"`
	Points []ncxPoint `xml:"navPoint"`
}

func parseNCX(b []byte, dir, base string) []Chapter {
	var doc struct {
		Points []ncxPoint `xml:"navMap>navPoint"`
	}
	if err := unmarshalXML(b, &doc); err != nil {
		return nil
	}
	var out []Chapter
	var walk func([]ncxPoint)
	walk = func(ps []ncxPoint) {
		for _, p := range ps {
			if t := clean(p.Label); t != "" {
				out = append(out, Chapter{Title: t, Href: relHref(dir, base, p.Content.Src)})
			}
			walk(p.Points)
		}
	}
	walk(doc.Points)
	return out
}

// parseNav walks the EPUB3 navigation document token by token so that a
// <nav epub:type="toc"> nested anywhere (section, div...) is found.
func parseNav(b []byte, dir, base string) []Chapter {
	d := xml.NewDecoder(strings.NewReader(string(b)))
	d.Strict = false
	d.Entity = xml.HTMLEntity
	d.AutoClose = xml.HTMLAutoClose
	var out []Chapter
	navDepth, depth := 0, 0
	inToc, tocDone := false, false
	var href string
	var text strings.Builder
	inA := false
	for {
		tok, err := d.Token()
		if err != nil {
			break
		}
		switch t := tok.(type) {
		case xml.StartElement:
			depth++
			if t.Name.Local == "nav" && !inToc && !tocDone {
				typ := ""
				for _, a := range t.Attr {
					if a.Name.Local == "type" {
						typ = a.Value
					}
				}
				if strings.Contains(" "+typ+" ", " toc ") || typ == "" {
					inToc, navDepth = true, depth
				}
			}
			if inToc && t.Name.Local == "a" {
				inA, href = true, ""
				text.Reset()
				for _, a := range t.Attr {
					if a.Name.Local == "href" {
						href = a.Value
					}
				}
			}
		case xml.EndElement:
			if inToc && t.Name.Local == "a" && inA {
				inA = false
				if title := clean(text.String()); title != "" && href != "" {
					out = append(out, Chapter{Title: title, Href: relHref(dir, base, href)})
				}
			}
			if inToc && t.Name.Local == "nav" && depth == navDepth {
				inToc, tocDone = false, true
			}
			depth--
		case xml.CharData:
			if inA {
				text.Write(t)
			}
		}
	}
	return out
}

// relHref resolves href (relative to dir) and re-expresses it relative to the
// OPF directory, which is how foliate-js and EPUB CFIs address sections.
func relHref(dir, base, href string) string {
	frag := ""
	if i := strings.IndexByte(href, '#'); i >= 0 {
		href, frag = href[:i], href[i:]
	}
	full := path.Clean(path.Join(dir, unescape(href)))
	if base != "." && strings.HasPrefix(full, base+"/") {
		full = strings.TrimPrefix(full, base+"/")
	}
	return full + frag
}

func unescape(s string) string {
	if !strings.Contains(s, "%") {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '%' && i+2 < len(s) {
			var v byte
			if _, err := fmt.Sscanf(s[i+1:i+3], "%02x", &v); err == nil {
				b.WriteByte(v)
				i += 2
				continue
			}
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

func clean(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

func stripTags(s string) string {
	var b strings.Builder
	in := false
	for _, r := range s {
		switch {
		case r == '<':
			in = true
		case r == '>':
			in = false
			b.WriteRune(' ')
		case !in:
			b.WriteRune(r)
		}
	}
	return strings.NewReplacer("&amp;", "&", "&lt;", "<", "&gt;", ">", "&quot;", `"`, "&#39;", "'", "&nbsp;", " ").Replace(b.String())
}
