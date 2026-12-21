package metadata

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// buildMOBI writes a minimal BOOKMOBI PalmDB: record 0 with a MOBI header,
// an EXTH block (author, updated title, cover offset) and one image record.
func buildMOBI(t *testing.T, title, author string, cover []byte) []byte {
	t.Helper()
	be := binary.BigEndian
	rec0 := make([]byte, 16+232)
	copy(rec0[16:], "MOBI")
	be.PutUint32(rec0[20:], 232) // MOBI header length
	be.PutUint32(rec0[28:], 65001)
	be.PutUint32(rec0[108:], 1) // first image record
	be.PutUint32(rec0[128:], 0x40)
	var exth bytes.Buffer
	recs := [][2]any{{uint32(100), []byte(author)}, {uint32(503), []byte(title)}, {uint32(201), []byte{0, 0, 0, 0}}, {uint32(524), []byte("zh")}}
	exth.WriteString("EXTH")
	var body bytes.Buffer
	for _, r := range recs {
		d := r[1].([]byte)
		_ = binary.Write(&body, be, r[0].(uint32))
		_ = binary.Write(&body, be, uint32(8+len(d)))
		body.Write(d)
	}
	_ = binary.Write(&exth, be, uint32(12+body.Len()))
	_ = binary.Write(&exth, be, uint32(len(recs)))
	exth.Write(body.Bytes())
	rec0 = append(rec0, exth.Bytes()...)
	full := []byte("Full Name Ignored")
	be.PutUint32(rec0[84:], uint32(len(rec0)))
	be.PutUint32(rec0[88:], uint32(len(full)))
	rec0 = append(rec0, full...)

	records := [][]byte{rec0, cover}
	head := make([]byte, 78+8*len(records)+2)
	copy(head, "pdb-name")
	copy(head[60:], "BOOKMOBI")
	be.PutUint16(head[76:], uint16(len(records)))
	off := len(head)
	for i, r := range records {
		be.PutUint32(head[78+8*i:], uint32(off))
		off += len(r)
	}
	out := append([]byte{}, head...)
	for _, r := range records {
		out = append(out, r...)
	}
	return out
}

func TestMOBIMetadataAndCover(t *testing.T) {
	cover := jpg(t, 30, 45)
	p := filepath.Join(t.TempDir(), "book.azw3")
	if err := os.WriteFile(p, buildMOBI(t, "边城", "沈从文", cover), 0o644); err != nil {
		t.Fatal(err)
	}
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Format != FormatAZW3 || m.Title != "边城" || len(m.Authors) != 1 || m.Authors[0] != "沈从文" || m.Lang != "zh" {
		t.Fatalf("%+v", m)
	}
	if !bytes.Equal(m.Cover, cover) || m.CoverMime != "image/jpeg" || m.Type != TypeNovel {
		t.Fatalf("cover %d bytes, mime %q, type %q", len(m.Cover), m.CoverMime, m.Type)
	}
	bad := filepath.Join(t.TempDir(), "bad.mobi")
	_ = os.WriteFile(bad, []byte("MZ not a mobi file at all, just some bytes padding the header out to 80 bytes......"), 0o644)
	if _, err := Parse(bad); err == nil {
		t.Fatal("expected error for non-MOBI content")
	}
}

func TestFB2MetadataAndCover(t *testing.T) {
	cover := jpg(t, 20, 30)
	doc := `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>prose</genre>
<author><first-name>Лев</first-name><last-name>Толстой</last-name></author>
<book-title>Война и мир</book-title><annotation><p>Роман.</p></annotation>
<coverpage><image l:href="#cover.jpg"/></coverpage><lang>ru</lang>
<sequence name="Классика" number="1"/></title-info></description>
<body><section><p>Text</p></section></body>
<binary id="other" content-type="image/png">AAAA</binary>
<binary id="cover.jpg" content-type="image/jpeg">` + base64.StdEncoding.EncodeToString(cover) + `</binary>
</FictionBook>`
	p := filepath.Join(t.TempDir(), "war.fb2")
	if err := os.WriteFile(p, []byte(doc), 0o644); err != nil {
		t.Fatal(err)
	}
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Title != "Война и мир" || m.Authors[0] != "Лев Толстой" || m.Lang != "ru" || m.Series != "Классика" || m.Description != "Роман." {
		t.Fatalf("%+v", m)
	}
	if !bytes.Equal(m.Cover, cover) {
		t.Fatalf("cover %d bytes", len(m.Cover))
	}
	if _, err := parseFB2(bytes.NewReader([]byte("<html><body/></html>"))); err == nil {
		t.Fatal("expected error for non-FB2 XML")
	}
}

func copyFixture(t *testing.T, name, as string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("..", "archive", "testdata", name))
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(t.TempDir(), as)
	if err := os.WriteFile(p, b, 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestCBRAndCB7Comics(t *testing.T) {
	// RAR 4, flat folder: natural page order, ComicInfo title and episode.
	m, err := Parse(copyFixture(t, "store-rar4.cbr", "rar4.cbr"))
	if err != nil {
		t.Fatal(err)
	}
	if m.Format != FormatCBR || m.Type != TypeComic || m.Title != "Store Test 3" || m.PageCount != 5 ||
		len(m.Cover) == 0 || m.CoverMime != "image/png" || len(m.Chapters) != 1 || m.Chapters[0].Title != "第 3 话 · Pages" {
		t.Errorf("rar4: %+v", m)
	}
	// RAR 5 with Chinese folder names: one episode per folder.
	m, err = Parse(copyFixture(t, "store-rar5.cbr", "两话.cbr"))
	if err != nil {
		t.Fatal(err)
	}
	if m.PageCount != 4 || len(m.Chapters) != 2 || m.Chapters[0].Title != "第1话" || m.Chapters[1].PageCount != 2 || m.Title != "两话" {
		t.Errorf("rar5: %+v %+v", m, m.Chapters)
	}
	// Solid 7z: "Ch.N" folders, natural order inside each.
	m, err = Parse(copyFixture(t, "solid.cb7", "solid.cb7"))
	if err != nil {
		t.Fatal(err)
	}
	if m.Format != FormatCB7 || m.PageCount != 4 || len(m.Chapters) != 2 || len(m.Cover) == 0 {
		t.Errorf("cb7: %+v", m)
	}
	// Content decides, not the extension: a RAR text archive is not a comic.
	if _, err := Parse(copyFixture(t, "rar5-solid.rar", "texts.cbr")); !errors.Is(err, ErrUnsupported) {
		t.Errorf("rar without images: %v", err)
	}
	for _, name := range []string{"a.cbr", "b.cb7"} {
		p := filepath.Join(t.TempDir(), name)
		_ = os.WriteFile(p, []byte("Rar!\x1a\x07\x00"), 0o644)
		if _, err := Parse(p); err == nil {
			t.Fatalf("%s: truncated archive parsed", name)
		}
	}
	if SuggestType(&Metadata{Format: FormatCBR}) != TypeComic {
		t.Fatal("cbr must be a comic")
	}
}
