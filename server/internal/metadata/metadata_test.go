package metadata

import (
	"archive/zip"
	"bytes"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"

	"golang.org/x/text/encoding/simplifiedchinese"
)

func writeZip(t *testing.T, path string, files map[string][]byte, order []string) {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	if order == nil {
		for k := range files {
			order = append(order, k)
		}
		sort.Strings(order)
	}
	for _, name := range order {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := w.Write(files[name]); err != nil {
			t.Fatal(err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
}

func jpg(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, color.RGBA{uint8(x), uint8(y), 128, 255})
		}
	}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, img, nil); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestNaturalLess(t *testing.T) {
	in := []string{"p10.jpg", "p2.jpg", "P1.jpg", "第10话", "第2话", "a", "p02b.jpg"}
	sort.SliceStable(in, func(i, j int) bool { return NaturalLess(in[i], in[j]) })
	want := []string{"a", "P1.jpg", "p2.jpg", "p02b.jpg", "p10.jpg", "第2话", "第10话"}
	if !reflect.DeepEqual(in, want) {
		t.Fatalf("got %v want %v", in, want)
	}
}

func TestEPUB2WithNCX(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "book.epub")
	opf := `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="id">
 <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
  <dc:title>  深度  学习 </dc:title>
  <dc:creator opf:role="aut">Ian Goodfellow</dc:creator>
  <dc:creator>Yoshua Bengio</dc:creator>
  <dc:language>zh-CN</dc:language>
  <dc:subject>计算机科学</dc:subject>
  <dc:description>&lt;p&gt;A &lt;b&gt;book&lt;/b&gt;&lt;/p&gt;</dc:description>
  <meta name="cover" content="img1"/>
  <meta name="calibre:series" content="AI 丛书"/>
  <meta name="calibre:series_index" content="3"/>
 </metadata>
 <manifest>
  <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
  <item id="img1" href="images/c.jpg" media-type="image/jpeg"/>
  <item id="ch1" href="text/ch%201.xhtml" media-type="application/xhtml+xml"/>
 </manifest>
 <spine toc="ncx"><itemref idref="ch1"/></spine>
</package>`
	ncx := `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>
 <navPoint id="a"><navLabel><text>第一章 引言</text></navLabel><content src="text/ch%201.xhtml"/>
  <navPoint id="b"><navLabel><text>1.1 背景</text></navLabel><content src="text/ch%201.xhtml#s1"/></navPoint>
 </navPoint></navMap></ncx>`
	writeZip(t, p, map[string][]byte{
		"mimetype":               []byte("application/epub+zip"),
		"META-INF/container.xml": []byte(`<container><rootfiles><rootfile full-path="OPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
		"OPS/content.opf":        []byte(opf),
		"OPS/toc.ncx":            []byte(ncx),
		"OPS/images/c.jpg":       jpg(t, 20, 30),
		"OPS/text/ch 1.xhtml":    []byte(`<html><body><p>x</p></body></html>`),
	}, nil)
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Title != "深度 学习" {
		t.Errorf("title %q", m.Title)
	}
	if !reflect.DeepEqual(m.Authors, []string{"Ian Goodfellow", "Yoshua Bengio"}) {
		t.Errorf("authors %v", m.Authors)
	}
	if m.Lang != "zh-CN" || m.Series != "AI 丛书" || m.SeriesIndex != "3" {
		t.Errorf("lang/series %q %q %q", m.Lang, m.Series, m.SeriesIndex)
	}
	if m.Type != TypePro {
		t.Errorf("subject 计算机 should suggest pro, got %s", m.Type)
	}
	if m.Description != "A book" {
		t.Errorf("description %q", m.Description)
	}
	if len(m.Cover) == 0 || m.CoverMime != "image/jpeg" {
		t.Error("cover not extracted via <meta name=cover>")
	}
	want := []Chapter{{Title: "第一章 引言", Href: "text/ch 1.xhtml"}, {Title: "1.1 背景", Href: "text/ch 1.xhtml#s1"}}
	if !reflect.DeepEqual(m.Chapters, want) {
		t.Errorf("chapters %+v", m.Chapters)
	}
}

func TestEPUB3GeneratedRoundTrip(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "gen.epub")
	var buf bytes.Buffer
	err := BuildEPUB(&buf, EPUBSpec{Title: "呐喊", Authors: []string{"鲁迅"}, Lang: "zh", Cover: jpg(t, 30, 45),
		Sections: []TextSection{{Title: "狂人日记", Paras: []string{"某君昆仲……"}}, {Title: "孔乙己", Paras: []string{"鲁镇的酒店的格局……"}}}})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, buf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Title != "呐喊" || len(m.Authors) != 1 || m.Authors[0] != "鲁迅" || m.Type != TypeNovel {
		t.Errorf("meta %+v", m)
	}
	if len(m.Cover) == 0 {
		t.Error("EPUB3 cover-image not found")
	}
	if len(m.Chapters) != 2 || m.Chapters[1].Title != "孔乙己" || m.Chapters[1].Href != "text/c0001.xhtml" {
		t.Errorf("nav chapters %+v", m.Chapters)
	}
	// The mimetype entry must be first and stored (EPUB OCF requirement).
	zr, _ := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
	if zr.File[0].Name != "mimetype" || zr.File[0].Method != zip.Store {
		t.Error("mimetype must be the first, uncompressed entry")
	}
}

func TestEPUBBroken(t *testing.T) {
	p := filepath.Join(t.TempDir(), "bad.epub")
	writeZip(t, p, map[string][]byte{"mimetype": []byte("application/epub+zip")}, nil)
	if _, err := Parse(p); err == nil {
		t.Fatal("expected error for EPUB without container.xml")
	}
	if err := os.WriteFile(p, []byte("not a zip"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Parse(p); err == nil {
		t.Fatal("expected error for non-zip EPUB")
	}
}

func TestTXTGBKChapters(t *testing.T) {
	text := "前言文字\r\n第一章 开端\r\n　　第一段。\r\n\r\n第二段。\r\n第2章 发展\r\n内容\r\n"
	gbk, err := simplifiedchinese.GBK.NewEncoder().String(text)
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(t.TempDir(), "《故事》张三.txt")
	if err := os.WriteFile(p, []byte(gbk), 0o600); err != nil {
		t.Fatal(err)
	}
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Encoding != "gb18030" {
		t.Errorf("encoding %q", m.Encoding)
	}
	if m.Title != "故事" || !reflect.DeepEqual(m.Authors, []string{"张三"}) {
		t.Errorf("title/author %q %v", m.Title, m.Authors)
	}
	if len(m.Chapters) != 2 || m.Chapters[0].Title != "第一章 开端" || m.Chapters[1].Title != "第2章 发展" {
		t.Errorf("chapters %+v", m.Chapters)
	}
	secs := SplitText(text, 0)
	if len(secs) != 3 || secs[0].Paras[0] != "前言文字" || secs[1].Paras[0] != "第一段。" {
		t.Errorf("sections %+v", secs)
	}

	var buf bytes.Buffer
	if err := TXTToEPUB(p, &buf); err != nil {
		t.Fatal(err)
	}
	ep := filepath.Join(t.TempDir(), "conv.epub")
	if err := os.WriteFile(ep, buf.Bytes(), 0o600); err != nil {
		t.Fatal(err)
	}
	em, err := Parse(ep)
	if err != nil {
		t.Fatal(err)
	}
	if em.Title != "故事" || len(em.Chapters) != 3 {
		t.Errorf("converted epub %+v", em)
	}
}

func TestTXTTitleLineBecomesHeading(t *testing.T) {
	p := filepath.Join(t.TempDir(), "背影.txt")
	if err := os.WriteFile(p, []byte("背影\n\n我与父亲不相见已二年余了。\n第二段。\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if len(m.Chapters) != 1 || m.Chapters[0].Title != "背影" {
		t.Fatalf("chapters %+v", m.Chapters)
	}
}

func TestTXTWithoutHeadingsIsChunked(t *testing.T) {
	var sb strings.Builder
	for i := 0; i < 50; i++ {
		sb.WriteString(strings.Repeat("字", 100) + "\n")
	}
	secs := SplitText(sb.String(), 1000)
	if len(secs) != 5 || secs[0].Title != "第 1 部分" {
		t.Fatalf("got %d sections, first %q", len(secs), secs[0].Title)
	}
}

func TestDecodeTextUTF16(t *testing.T) {
	b := []byte{0xFF, 0xFE, 'h', 0, 'i', 0}
	s, enc, err := DecodeText(b)
	if err != nil || s != "hi" || enc != "utf-16le" {
		t.Fatalf("%q %q %v", s, enc, err)
	}
}

func TestCBZComicInfoAndChapters(t *testing.T) {
	p := filepath.Join(t.TempDir(), "fox.cbz")
	page := jpg(t, 76, 113)
	info := `<?xml version="1.0"?><ComicInfo><Series>狐灯夜行</Series><Title>鸟居的另一边</Title><Number>3</Number>
	<Writer>原创示例</Writer><LanguageISO>ja</LanguageISO><Manga>YesAndRightToLeft</Manga><Genre>奇幻, 日常</Genre>
	<Pages><Page Image="0" Type="FrontCover"/></Pages></ComicInfo>`
	writeZip(t, p, map[string][]byte{
		"ComicInfo.xml":   []byte(info),
		"第10话/p1.jpg":     page,
		"第2话/p10.jpg":     page,
		"第2话/p2.jpg":      page,
		"__MACOSX/x.jpg":  page,
		"第2话/.hidden.jpg": page,
		"第2话/notes.txt":   []byte("x"),
	}, nil)
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Type != TypeComic || m.Title != "狐灯夜行 3" || m.Series != "狐灯夜行" || m.Direction != DirRTL {
		t.Errorf("meta %+v", m)
	}
	if m.PageCount != 3 {
		t.Errorf("pages %d", m.PageCount)
	}
	want := []Chapter{{Title: "第2话", Href: "0", Start: 0, PageCount: 2}, {Title: "第10话", Href: "2", Start: 2, PageCount: 1}}
	if !reflect.DeepEqual(m.Chapters, want) {
		t.Errorf("chapters %+v", m.Chapters)
	}
	if !reflect.DeepEqual(m.Subjects, []string{"奇幻", "日常"}) || len(m.Cover) == 0 {
		t.Errorf("subjects %v cover %d", m.Subjects, len(m.Cover))
	}
}

func TestCBZFlatEpisodeMarkersAndWebtoon(t *testing.T) {
	p := filepath.Join(t.TempDir(), "rain.cbz")
	tall := jpg(t, 40, 120) // ratio 3.0 -> webtoon
	writeZip(t, p, map[string][]byte{
		"Ch.1_001.jpg": tall, "Ch.1_002.jpg": tall, "Ch.2_001.jpg": tall,
	}, nil)
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Direction != DirTTB {
		t.Errorf("tall pages should be detected as webtoon, got %s", m.Direction)
	}
	if len(m.Chapters) != 2 || m.Chapters[0].Title != "第 1 话" || m.Chapters[1].PageCount != 1 {
		t.Errorf("chapters %+v", m.Chapters)
	}
}

func TestCBZSingleEpisodeTitleAndLTR(t *testing.T) {
	p := filepath.Join(t.TempDir(), "星海拾荒者 01.cbz")
	writeZip(t, p, map[string][]byte{
		"ComicInfo.xml": []byte(`<ComicInfo><Series>星海拾荒者</Series><Number>7</Number><Title>无名信号</Title><LanguageISO>en</LanguageISO></ComicInfo>`),
		"001.jpg":       jpg(t, 76, 113), "002.jpg": jpg(t, 76, 113),
	}, nil)
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Direction != DirLTR || len(m.Chapters) != 1 || m.Chapters[0].Title != "第 7 话 · 无名信号" {
		t.Errorf("got dir %s chapters %+v", m.Direction, m.Chapters)
	}
}

func TestZipWithoutImagesIsRejected(t *testing.T) {
	p := filepath.Join(t.TempDir(), "docs.zip")
	writeZip(t, p, map[string][]byte{"readme.md": []byte("hi")}, nil)
	if _, err := Parse(p); err == nil {
		t.Fatal("expected error")
	}
}

func TestPDFBasicInfo(t *testing.T) {
	pdf := "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n" +
		"2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >> endobj\n" +
		"3 0 obj << /Type /Page /Parent 2 0 R >> endobj\n4 0 obj << /Type /Page /Parent 2 0 R >> endobj\n" +
		"5 0 obj << /Title (Linear \\(Algebra\\)) /Author <FEFF5F206D01> >> endobj\ntrailer << /Root 1 0 R /Info 5 0 R >>\n%%EOF"
	p := filepath.Join(t.TempDir(), "la.pdf")
	if err := os.WriteFile(p, []byte(pdf), 0o600); err != nil {
		t.Fatal(err)
	}
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Title != "Linear (Algebra)" || len(m.Authors) != 1 || m.Authors[0] != "张洁" || m.PageCount != 2 {
		t.Errorf("pdf meta %+v", m)
	}
}

func TestPDFFallbackToFilename(t *testing.T) {
	p := filepath.Join(t.TempDir(), "线性代数_讲义.pdf")
	if err := os.WriteFile(p, []byte("%PDF-1.7\n/Type /Page\n/Type /Page\n/Type /Pages"), 0o600); err != nil {
		t.Fatal(err)
	}
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Title != "线性代数 讲义" || m.PageCount != 2 {
		t.Errorf("%+v", m)
	}
}

func TestFormatOf(t *testing.T) {
	for in, want := range map[string]string{"a.EPUB": FormatEPUB, "b.cbz": FormatCBZ, "c.zip": FormatCBZ, "d.mobi": FormatMOBI, "f.AZW3": FormatAZW3, "g.fb2": FormatFB2, "h.cbr": FormatCBR, "i.cb7": FormatCB7, "j.exe": "", "e.txt": FormatTXT} {
		if got := FormatOf(in); got != want {
			t.Errorf("%s: %q != %q", in, got, want)
		}
	}
}
