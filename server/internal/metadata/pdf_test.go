package metadata

import (
	"bytes"
	"compress/zlib"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func writePDF(t *testing.T, body string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "doc.pdf")
	if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

// Outline entries and annotations also carry /Title; only the trailer's
// /Info dictionary may name the book.
func TestPDFIgnoresOutlineTitles(t *testing.T) {
	p := writePDF(t, "%PDF-1.5\n"+
		"1 0 obj << /Type /Catalog /Pages 2 0 R /Outlines 6 0 R >> endobj\n"+
		"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n"+
		"3 0 obj << /Type /Page /Parent 2 0 R >> endobj\n"+
		"6 0 obj << /Title (making_more_difficult5_new) /Dest [3 0 R /Fit] >> endobj\n"+
		"7 0 obj << /Producer (pdfTeX) /Title () >> endobj\n"+
		"trailer << /Root 1 0 R /Info 7 0 R >>\n%%EOF")
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Title != "doc" || m.PageCount != 1 {
		t.Errorf("want filename title, got %q (%d pages)", m.Title, m.PageCount)
	}
}

// hyperref writes UTF-16 with a broken byte-order mark; such strings decode to
// CJK-looking garbage and must be dropped rather than shown as the author.
func TestPDFRejectsGarbledInfoStrings(t *testing.T) {
	garbled := "\xfe\xffimm\x00e\x00d\x00i\x00a\x00t\x00e\x00"
	p := writePDF(t, "%PDF-1.5\n1 0 obj << /Title (Real Title) /Author ("+garbled+") >> endobj\n"+
		"trailer << /Info 1 0 R >>\n%%EOF")
	m, err := Parse(p)
	if err != nil {
		t.Fatal(err)
	}
	if m.Title != "Real Title" || len(m.Authors) != 0 {
		t.Errorf("got title %q authors %q", m.Title, m.Authors)
	}
}

// PDF 1.5 files keep most dictionaries, including /Info and the page tree, in
// compressed object streams.
func TestPDFInfoInObjectStream(t *testing.T) {
	objs := []string{
		"<< /Type /Pages /Kids [] /Count 214 >>",
		"<< /Title (Inside An Object Stream) /Author (Ada Lovelace) >>",
	}
	var head, body bytes.Buffer
	for i, o := range objs {
		fmt.Fprintf(&head, "%d %d ", 10+i, body.Len())
		body.WriteString(o + "\n")
	}
	var z bytes.Buffer
	zw := zlib.NewWriter(&z)
	_, _ = zw.Write(append(head.Bytes(), body.Bytes()...))
	_ = zw.Close()
	pdf := fmt.Sprintf("%%PDF-1.5\n5 0 obj\n<< /Type /ObjStm /N 2 /First %d /Filter /FlateDecode /Length %d >>\nstream\n%s\nendstream\nendobj\n"+
		"9 0 obj << /Type /XRef /Root 1 0 R /Info 11 0 R >> endobj\n%%%%EOF", head.Len(), z.Len(), z.String())
	m, err := Parse(writePDF(t, pdf))
	if err != nil {
		t.Fatal(err)
	}
	if m.Title != "Inside An Object Stream" || len(m.Authors) != 1 || m.Authors[0] != "Ada Lovelace" || m.PageCount != 214 {
		t.Errorf("got %+v", m)
	}
}

func TestPlausibleText(t *testing.T) {
	for s, want := range map[string]bool{"Henry Dunbar": true, "张洁": true, "業洀攀搀椀愀琀攀": false, "": false, "a\x01\x02\x03": false} {
		if got := plausibleText(s); got != want {
			t.Errorf("%q: %v", s, got)
		}
	}
}
