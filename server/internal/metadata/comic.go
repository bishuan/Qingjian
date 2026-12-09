package metadata

import (
	"fmt"
	"image"
	_ "image/gif"  // register decoders for DecodeConfig
	_ "image/jpeg" //
	_ "image/png"  //
	"io"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/archive"
	_ "golang.org/x/image/webp" // webp pages are common in CBZ
)

// WebtoonRatio is the height/width ratio at or above which pages are treated
// as a vertical-scroll webtoon (PRD F-CM-03).
const WebtoonRatio = 2.5

// ComicInfo is the subset of the ComicRack ComicInfo.xml schema we use.
type ComicInfo struct {
	Title       string `xml:"Title"`
	Series      string `xml:"Series"`
	Number      string `xml:"Number"`
	Summary     string `xml:"Summary"`
	Writer      string `xml:"Writer"`
	Penciller   string `xml:"Penciller"`
	Publisher   string `xml:"Publisher"`
	Genre       string `xml:"Genre"`
	LanguageISO string `xml:"LanguageISO"`
	Manga       string `xml:"Manga"`
	PageCount   int    `xml:"PageCount"`
	Pages       []struct {
		Image int    `xml:"Image,attr"`
		Type  string `xml:"Type,attr"`
	} `xml:"Pages>Page"`
}

// Page is one image in a comic archive.
type Page struct {
	Name    string // entry name inside the archive
	Chapter int    // episode index
}

// ComicLayout is the ordered page list and the episode split.
type ComicLayout struct {
	Pages    []Page
	Chapters []Chapter
}

var imageExts = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".gif": true, ".webp": true, ".avif": true, ".bmp": true}

// IsImageName reports whether an archive entry looks like a page image.
func IsImageName(name string) bool {
	base := path.Base(name)
	if strings.HasPrefix(base, ".") || strings.HasPrefix(name, "__MACOSX/") {
		return false
	}
	return imageExts[strings.ToLower(path.Ext(name))]
}

var episodeRe = regexp.MustCompile(`(?i)(?:第\s*([0-9０-９]+)\s*[话話回集]|\bch(?:apter|\.)?\s*[_\- ]?([0-9]+)|\bep(?:isode)?\.?\s*([0-9]+))`)

func episodeNumber(s string) (int, bool) {
	m := episodeRe.FindStringSubmatch(s)
	if m == nil {
		return 0, false
	}
	for _, g := range m[1:] {
		if g != "" {
			g = strings.Map(func(r rune) rune {
				if r >= '０' && r <= '９' {
					return r - '０' + '0'
				}
				return r
			}, g)
			n, err := strconv.Atoi(g)
			return n, err == nil
		}
	}
	return 0, false
}

// LayoutComic orders image entries naturally and splits them into episodes:
// by sub-folder when the archive has several, otherwise by "第N话 / Ch.N"
// markers in the file names, otherwise one episode.
func LayoutComic(names []string) ComicLayout {
	var imgs []string
	for _, n := range names {
		if IsImageName(n) {
			imgs = append(imgs, n)
		}
	}
	sort.SliceStable(imgs, func(i, j int) bool { return NaturalLess(imgs[i], imgs[j]) })

	dirs := map[string]bool{}
	for _, n := range imgs {
		dirs[path.Dir(n)] = true
	}
	var l ComicLayout
	add := func(title string) int {
		l.Chapters = append(l.Chapters, Chapter{Title: title})
		return len(l.Chapters) - 1
	}
	switch {
	case len(dirs) > 1:
		idx := map[string]int{}
		for _, n := range imgs {
			d := path.Dir(n)
			ci, ok := idx[d]
			if !ok {
				ci = add(chapterTitle(path.Base(d), len(l.Chapters)+1))
				idx[d] = ci
			}
			l.Pages = append(l.Pages, Page{Name: n, Chapter: ci})
		}
	default:
		last := -1
		marked := false
		for _, n := range imgs {
			if _, ok := episodeNumber(path.Base(n)); ok {
				marked = true
				break
			}
		}
		for _, n := range imgs {
			ep := 0
			if marked {
				ep, _ = episodeNumber(path.Base(n))
			}
			if len(l.Chapters) == 0 || (marked && ep != last) {
				title := ""
				if marked {
					title = fmt.Sprintf("第 %d 话", ep)
				}
				add(title)
				last = ep
			}
			l.Pages = append(l.Pages, Page{Name: n, Chapter: len(l.Chapters) - 1})
		}
	}
	// Re-group pages so each chapter's pages are contiguous, then fill counts.
	sort.SliceStable(l.Pages, func(i, j int) bool { return l.Pages[i].Chapter < l.Pages[j].Chapter })
	for i, p := range l.Pages {
		c := &l.Chapters[p.Chapter]
		if c.PageCount == 0 {
			c.Start = i
			c.Href = strconv.Itoa(i)
		}
		c.PageCount++
	}
	return l
}

func chapterTitle(dir string, n int) string {
	dir = strings.TrimSpace(strings.ReplaceAll(dir, "_", " "))
	if dir == "" || dir == "." {
		return fmt.Sprintf("第 %d 话", n)
	}
	return dir
}

// ParseCBZ reads a CBZ/ZIP comic.
func ParseCBZ(p string) (*Metadata, error) { return ParseComic(p, FormatCBZ) }

// ParseComic reads a comic archive (ZIP, RAR or 7z, detected from content)
// and reports it as format.
func ParseComic(p, format string) (*Metadata, error) {
	a, err := archive.Open(p)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", format, err)
	}
	defer func() { _ = a.Close() }()
	var names []string
	var infoName string
	for _, e := range a.Entries() {
		names = append(names, e.Name)
		if strings.EqualFold(path.Base(e.Name), "ComicInfo.xml") {
			infoName = e.Name
		}
	}
	layout := LayoutComic(names)
	if len(layout.Pages) == 0 {
		// A ZIP of EPUB-like content or other files is not a comic.
		return nil, fmt.Errorf("%s: no images: %w", format, ErrUnsupported)
	}
	m := &Metadata{Format: format, Type: TypeComic, PageCount: len(layout.Pages), Chapters: layout.Chapters}
	coverIdx := 0
	if infoName != "" {
		if b, err := archive.ReadAll(a, infoName, maxXMLSize); err == nil {
			var ci ComicInfo
			if err := unmarshalXML(b, &ci); err == nil {
				applyComicInfo(m, &ci)
				for _, pg := range ci.Pages {
					if pg.Type == "FrontCover" && pg.Image >= 0 && pg.Image < len(layout.Pages) {
						coverIdx = pg.Image
					}
				}
			}
		}
	}
	if b, err := archive.ReadAll(a, layout.Pages[coverIdx].Name, 30<<20); err == nil {
		m.Cover = b
		m.CoverMime = mimeOf(layout.Pages[coverIdx].Name)
	}
	if m.Direction != DirRTL && isWebtoon(a, layout.Pages) {
		m.Direction = DirTTB
	}
	return m, nil
}

func applyComicInfo(m *Metadata, ci *ComicInfo) {
	m.Series = clean(ci.Series)
	m.Title = clean(ci.Series)
	if m.Title == "" {
		m.Title = clean(ci.Title)
	}
	m.SeriesIndex = clean(ci.Number)
	m.Description = clean(ci.Summary)
	m.Publisher = clean(ci.Publisher)
	m.Lang = clean(ci.LanguageISO)
	for _, s := range []string{ci.Writer, ci.Penciller} {
		for _, a := range strings.Split(s, ",") {
			if a = clean(a); a != "" && !contains(m.Authors, a) {
				m.Authors = append(m.Authors, a)
			}
		}
	}
	for _, g := range strings.Split(ci.Genre, ",") {
		if g = clean(g); g != "" {
			m.Subjects = append(m.Subjects, g)
		}
	}
	if strings.EqualFold(ci.Manga, "YesAndRightToLeft") || strings.HasPrefix(strings.ToLower(m.Lang), "ja") {
		m.Direction = DirRTL
	}
	// A single-episode archive takes the ComicInfo episode title.
	if len(m.Chapters) == 1 && m.Chapters[0].Title == "" {
		t := ""
		if ci.Number != "" {
			t = "第 " + clean(ci.Number) + " 话"
		}
		if ci.Title != "" && clean(ci.Title) != m.Title {
			t = strings.TrimSpace(t + " · " + clean(ci.Title))
			t = strings.TrimPrefix(t, "· ")
		}
		m.Chapters[0].Title = t
	}
}

// isWebtoon samples up to five pages (skipping a leading cover) and reports
// whether their median height/width ratio reaches WebtoonRatio.
func isWebtoon(a archive.Archive, pages []Page) bool {
	start := 0
	if len(pages) > 1 {
		start = 1
	}
	var ratios []float64
	for i := start; i < len(pages) && len(ratios) < 5; i++ {
		rc, err := a.Open(pages[i].Name)
		if err != nil {
			continue
		}
		cfg, _, err := image.DecodeConfig(rc)
		_ = rc.Close()
		if err != nil || cfg.Width == 0 {
			continue
		}
		ratios = append(ratios, float64(cfg.Height)/float64(cfg.Width))
	}
	if len(ratios) == 0 {
		return false
	}
	sort.Float64s(ratios)
	return ratios[len(ratios)/2] >= WebtoonRatio
}

func mimeOf(name string) string {
	switch strings.ToLower(path.Ext(name)) {
	case ".png":
		return "image/png"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	default:
		return "image/jpeg"
	}
}

func contains(xs []string, s string) bool {
	for _, x := range xs {
		if x == s {
			return true
		}
	}
	return false
}

var _ io.Reader
