// Package metadata extracts titles, authors, chapters and covers from book
// files: EPUB (OPF), TXT, CBZ/ZIP comics (with ComicInfo.xml) and PDF (basic
// info only).
package metadata

import (
	"errors"
	"path/filepath"
	"strings"
	"unicode"
)

// Format identifiers.
const (
	FormatEPUB = "epub"
	FormatTXT  = "txt"
	FormatPDF  = "pdf"
	FormatCBZ  = "cbz"
	FormatCBR  = "cbr"
	FormatCB7  = "cb7"
	FormatMOBI = "mobi"
	FormatAZW3 = "azw3"
	FormatFB2  = "fb2"
)

// Formats lists every supported format, in display order.
var Formats = []string{FormatEPUB, FormatTXT, FormatPDF, FormatCBZ, FormatCBR, FormatCB7, FormatMOBI, FormatAZW3, FormatFB2}

// IsComicFormat reports whether a format is a comic archive.
func IsComicFormat(f string) bool { return f == FormatCBZ || f == FormatCBR || f == FormatCB7 }

// Book types.
const (
	TypeNovel = "novel"
	TypePro   = "pro"
	TypeComic = "comic"
)

// Directions. "ttb" marks a vertical-scroll webtoon.
const (
	DirLTR = "ltr"
	DirRTL = "rtl"
	DirTTB = "ttb"
)

// ErrUnsupported is returned for files whose format is not handled.
var ErrUnsupported = errors.New("metadata: unsupported format")

// ErrNoReader marks formats that are indexed (so they appear on the shelf and
// keep their place in the library) but cannot be opened by any client yet.
var ErrNoReader = errors.New("RAR / 7z 漫画暂不支持阅读，请转换为 CBZ")

// Chapter is a TOC entry (EPUB/TXT) or a comic episode.
type Chapter struct {
	Title     string `json:"title"`
	Href      string `json:"href,omitempty"`
	Start     int    `json:"start,omitempty"` // comics: index of the first page
	PageCount int    `json:"pageCount,omitempty"`
}

// Metadata is what a parser extracts from a file.
type Metadata struct {
	Format      string    `json:"format"`
	Type        string    `json:"type"`
	Title       string    `json:"title"`
	Authors     []string  `json:"authors"`
	Series      string    `json:"series,omitempty"`
	SeriesIndex string    `json:"seriesIndex,omitempty"`
	Lang        string    `json:"lang,omitempty"`
	Publisher   string    `json:"publisher,omitempty"`
	Description string    `json:"description,omitempty"`
	Subjects    []string  `json:"subjects,omitempty"`
	Identifier  string    `json:"identifier,omitempty"`
	Direction   string    `json:"direction"`
	PageCount   int       `json:"pageCount,omitempty"`
	Chapters    []Chapter `json:"chapters,omitempty"`
	Encoding    string    `json:"encoding,omitempty"` // TXT source encoding
	FixedLayout bool      `json:"fixedLayout,omitempty"`

	Cover     []byte `json:"-"`
	CoverMime string `json:"-"`
}

// FormatOf maps a filename to a supported format ("" if unsupported).
func FormatOf(name string) string {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".epub":
		return FormatEPUB
	case ".txt":
		return FormatTXT
	case ".pdf":
		return FormatPDF
	case ".cbz", ".zip":
		return FormatCBZ
	case ".cbr":
		return FormatCBR
	case ".cb7":
		return FormatCB7
	case ".mobi":
		return FormatMOBI
	case ".azw3", ".azw":
		return FormatAZW3
	case ".fb2":
		return FormatFB2
	}
	return ""
}

// Parse extracts metadata from the file at path.
func Parse(path string) (*Metadata, error) {
	var (
		m   *Metadata
		err error
	)
	switch FormatOf(path) {
	case FormatEPUB:
		m, err = ParseEPUB(path)
	case FormatTXT:
		m, err = ParseTXT(path)
	case FormatPDF:
		m, err = ParsePDF(path)
	case FormatCBZ:
		m, err = ParseCBZ(path)
	case FormatMOBI, FormatAZW3:
		m, err = ParseMOBI(path)
	case FormatFB2:
		m, err = ParseFB2(path)
	case FormatCBR, FormatCB7:
		return nil, ErrNoReader
	default:
		return nil, ErrUnsupported
	}
	if err != nil {
		return nil, err
	}
	m.finish(path)
	return m, nil
}

func (m *Metadata) finish(path string) {
	m.Title = strings.TrimSpace(m.Title)
	if m.Title == "" {
		m.Title = TitleFromFilename(path)
	}
	if m.Authors == nil {
		m.Authors = []string{}
	}
	if m.Direction == "" {
		m.Direction = DirLTR
	}
	if m.Type == "" {
		m.Type = SuggestType(m)
	}
}

// TitleFromFilename turns "Some_Book-v2.epub" into "Some Book-v2".
func TitleFromFilename(path string) string {
	base := filepath.Base(path)
	base = strings.TrimSuffix(base, filepath.Ext(base))
	return strings.TrimSpace(strings.ReplaceAll(base, "_", " "))
}

// proKeywords flag likely technical / professional books (F-SH-08: suggested
// from title and subject metadata; the user can override).
var proKeywords = []string{
	"计算机", "编程", "程序设计", "算法", "数学", "物理", "经济学", "统计", "工程", "机器学习", "深度学习",
	"人工智能", "数据", "教程", "原理", "导论", "心理学", "医学", "金融", "管理学",
	"computer", "programming", "algorithm", "mathematics", "engineering", "science", "economics",
	"statistics", "machine learning", "deep learning", "textbook", "technology", "reference",
}

// SuggestType guesses novel vs. pro for text books; comics are always comic.
func SuggestType(m *Metadata) string {
	if IsComicFormat(m.Format) {
		return TypeComic
	}
	hay := strings.ToLower(m.Title + " " + strings.Join(m.Subjects, " "))
	for _, k := range proKeywords {
		if strings.Contains(hay, k) {
			return TypePro
		}
	}
	return TypeNovel
}

// NaturalLess compares strings so that "p2" < "p10" and "第2话" < "第10话".
func NaturalLess(a, b string) bool {
	ar, br := []rune(strings.ToLower(a)), []rune(strings.ToLower(b))
	i, j := 0, 0
	for i < len(ar) && j < len(br) {
		if unicode.IsDigit(ar[i]) && unicode.IsDigit(br[j]) {
			si := i
			for i < len(ar) && unicode.IsDigit(ar[i]) {
				i++
			}
			sj := j
			for j < len(br) && unicode.IsDigit(br[j]) {
				j++
			}
			na := strings.TrimLeft(string(ar[si:i]), "0")
			nb := strings.TrimLeft(string(br[sj:j]), "0")
			if len(na) != len(nb) {
				return len(na) < len(nb)
			}
			if na != nb {
				return na < nb
			}
			continue
		}
		if ar[i] != br[j] {
			return ar[i] < br[j]
		}
		i++
		j++
	}
	return len(ar)-i < len(br)-j
}
