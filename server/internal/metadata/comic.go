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

// The marker may follow letters, digits or "_" ("OnePiece_Ch001_01.jpg",
// "p001_ch2.jpg"), so it is anchored on a non-letter rather than \b.
var episodeRe = regexp.MustCompile(`(?i)(?:第\s*([0-9０-９]+)\s*[话話回集]|(?:^|[^a-z])ch(?:apter|\.)?\s*[_\- ]?([0-9]+)|(?:^|[^a-z])ep(?:isode)?\.?\s*[_\- ]?([0-9]+))`)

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

// SortedImages is the archive's page images in natural order: the order
// ComicInfo's <Page Image="N"> indexes count in.
func SortedImages(names []string) []string {
	var imgs []string
	for _, n := range names {
		if IsImageName(n) {
			imgs = append(imgs, n)
		}
	}
	sort.SliceStable(imgs, func(i, j int) bool { return NaturalLess(imgs[i], imgs[j]) })
	return imgs
}

// isAncestor reports whether dir a contains dir b ("." contains everything).
func isAncestor(a, b string) bool {
	return a != b && (a == "." || strings.HasPrefix(b, a+"/"))
}

// LayoutComic orders image entries naturally and splits them into episodes:
// by sub-folder when the archive has several (pages loose in a parent
// folder, such as a cover at the root, open the first episode below it),
// otherwise by "第N话 / Ch.N / Ep.N" markers in the file names (unmarked
// pages join the episode around them, episodes in number order), otherwise
// one episode.
func LayoutComic(names []string) ComicLayout {
	imgs := SortedImages(names)
	var l ComicLayout
	// chapterOf[i] is the chapter of imgs[i]; lead[i] puts it before the
	// chapter's own pages (a cover loose in a parent folder).
	chapterOf := make([]int, len(imgs))
	lead := make([]bool, len(imgs))

	dirSet := map[string]bool{}
	for _, n := range imgs {
		dirSet[path.Dir(n)] = true
	}
	var leaves []string
	for d := range dirSet {
		leaf := true
		for o := range dirSet {
			if isAncestor(d, o) {
				leaf = false
				break
			}
		}
		if leaf {
			leaves = append(leaves, d)
		}
	}
	sort.Slice(leaves, func(i, j int) bool { return NaturalLess(leaves[i], leaves[j]) })

	switch {
	case len(dirSet) > 1:
		prefix := commonDir(leaves)
		idx := map[string]int{}
		for i, d := range leaves {
			idx[d] = i
			l.Chapters = append(l.Chapters, Chapter{Title: chapterTitle(relDir(prefix, d), i+1)})
		}
		for i, n := range imgs {
			d := path.Dir(n)
			ci, ok := idx[d]
			if !ok { // a parent folder: its pages open the first episode below it
				lead[i] = true
				for j, leaf := range leaves {
					if isAncestor(d, leaf) {
						ci = j
						break
					}
				}
			}
			chapterOf[i] = ci
		}
	default:
		eps := make([]int, len(imgs))
		has := make([]bool, len(imgs))
		var numbers []int
		seen := map[int]bool{}
		for i, n := range imgs {
			if ep, ok := episodeNumber(path.Base(n)); ok {
				eps[i], has[i] = ep, true
				if !seen[ep] {
					seen[ep] = true
					numbers = append(numbers, ep)
				}
			}
		}
		if len(numbers) == 0 {
			l.Chapters = []Chapter{{}}
			break
		}
		sort.Ints(numbers)
		idx := map[int]int{}
		for i, ep := range numbers {
			idx[ep] = i
			l.Chapters = append(l.Chapters, Chapter{Title: fmt.Sprintf("第 %d 话", ep)})
		}
		// Unmarked pages join the episode before them; leading ones the first after.
		cur := -1
		for i := range imgs {
			if has[i] {
				cur = idx[eps[i]]
			}
			chapterOf[i] = cur
		}
		next := -1
		for i := len(imgs) - 1; i >= 0; i-- {
			if has[i] {
				next = idx[eps[i]]
			}
			if chapterOf[i] < 0 {
				chapterOf[i] = next
			}
		}
	}
	order := make([]int, len(imgs))
	for i := range order {
		order[i] = i
	}
	sort.SliceStable(order, func(a, b int) bool {
		x, y := order[a], order[b]
		if chapterOf[x] != chapterOf[y] {
			return chapterOf[x] < chapterOf[y]
		}
		return lead[x] && !lead[y]
	})
	for _, i := range order {
		l.Pages = append(l.Pages, Page{Name: imgs[i], Chapter: chapterOf[i]})
	}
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

// commonDir is the folder every dir in dirs sits in ("." when none).
func commonDir(dirs []string) string {
	if len(dirs) == 0 {
		return "."
	}
	parts := strings.Split(dirs[0], "/")
	for _, d := range dirs[1:] {
		q := strings.Split(d, "/")
		n := 0
		for n < len(parts) && n < len(q) && parts[n] == q[n] {
			n++
		}
		parts = parts[:n]
	}
	if len(parts) == 0 {
		return "."
	}
	return strings.Join(parts, "/")
}

// relDir names dir below prefix, nested folders joined ("Vol 1 · Ch 1").
func relDir(prefix, dir string) string {
	rel := dir
	if prefix != "." && dir != prefix {
		rel = strings.TrimPrefix(dir, prefix+"/")
	} else if dir == prefix && prefix != "." {
		rel = path.Base(dir)
	}
	if rel == "." {
		return ""
	}
	segs := strings.Split(rel, "/")
	for i, s := range segs {
		segs[i] = strings.TrimSpace(strings.ReplaceAll(s, "_", " "))
	}
	return strings.Join(segs, " · ")
}

func chapterTitle(dir string, n int) string {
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
				coverIdx = frontCover(&ci, names, layout)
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

// frontCover is the reading-order index of the page ComicInfo marks
// FrontCover (its Image counts the archive's images in natural order), or 0.
func frontCover(ci *ComicInfo, names []string, layout ComicLayout) int {
	sorted := SortedImages(names)
	for _, pg := range ci.Pages {
		if pg.Type != "FrontCover" || pg.Image < 0 || pg.Image >= len(sorted) {
			continue
		}
		for i, p := range layout.Pages {
			if p.Name == sorted[pg.Image] {
				return i
			}
		}
	}
	return 0
}

// comicTitle names one volume of a series: "Series Number" when ComicInfo
// numbers it (so the volumes of a series stay apart), else its Title, else
// the series.
func comicTitle(ci *ComicInfo) string {
	series, num := clean(ci.Series), clean(ci.Number)
	switch {
	case series != "" && num != "":
		return series + " " + num
	case clean(ci.Title) != "":
		return clean(ci.Title)
	}
	return series
}

func applyComicInfo(m *Metadata, ci *ComicInfo) {
	m.Series = clean(ci.Series)
	m.Title = comicTitle(ci)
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
