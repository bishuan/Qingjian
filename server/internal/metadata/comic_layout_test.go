package metadata

import (
	"reflect"
	"testing"
)

func chapterSummary(l ComicLayout) [][3]any {
	var out [][3]any
	for _, c := range l.Chapters {
		out = append(out, [3]any{c.Title, c.Start, c.PageCount})
	}
	return out
}

func pageNames(l ComicLayout) []string {
	var out []string
	for _, p := range l.Pages {
		out = append(out, p.Name)
	}
	return out
}

func TestEpisodeMarkersAfterLettersAndUnderscores(t *testing.T) {
	for in, want := range map[string]int{
		"OnePiece_Ch001_01.jpg": 1, "p001_ch2.jpg": 2, "Ch.3-01.png": 3, "ep 7.png": 7,
		"show_ep12_03.jpg": 12, "第１２话_01.jpg": 12,
	} {
		if n, ok := episodeNumber(in); !ok || n != want {
			t.Errorf("%s: %d %v", in, n, ok)
		}
	}
	for _, in := range []string{"march5.jpg", "cheap1.jpg", "001.jpg", "deep3.png"} {
		if n, ok := episodeNumber(in); ok {
			t.Errorf("%s: unexpected %d", in, n)
		}
	}
}

func TestRootCoverOpensFirstFolderEpisode(t *testing.T) {
	l := LayoutComic([]string{"cover.jpg", "第1话/01.jpg", "第1话/02.jpg", "第2话/01.jpg"})
	want := [][3]any{{"第1话", 0, 3}, {"第2话", 3, 1}}
	if got := chapterSummary(l); !reflect.DeepEqual(got, want) {
		t.Errorf("chapters %v", got)
	}
	if got := pageNames(l); got[0] != "cover.jpg" {
		t.Errorf("pages %v", got)
	}
}

func TestNestedFoldersKeepTheirPath(t *testing.T) {
	l := LayoutComic([]string{"Book/Vol_2/Ch1/01.jpg", "Book/Vol_1/Ch1/01.jpg", "Book/Vol_1/Ch2/01.jpg"})
	want := [][3]any{{"Vol 1 · Ch1", 0, 1}, {"Vol 1 · Ch2", 1, 1}, {"Vol 2 · Ch1", 2, 1}}
	if got := chapterSummary(l); !reflect.DeepEqual(got, want) {
		t.Errorf("chapters %v", got)
	}
}

func TestUnmarkedPagesJoinNeighbouringEpisodeInNumberOrder(t *testing.T) {
	// "a_ch10" sorts before "b_ch2"; the unmarked pages after b_ch2 join it.
	l := LayoutComic([]string{"cover.jpg", "a_ch10_01.jpg", "b_ch2_01.jpg", "b_ch2_02.jpg", "c_credits.jpg"})
	want := [][3]any{{"第 2 话", 0, 4}, {"第 10 话", 4, 1}}
	if got := chapterSummary(l); !reflect.DeepEqual(got, want) {
		t.Errorf("chapters %v", got)
	}
	if got := pageNames(l); !reflect.DeepEqual(got, []string{"b_ch2_01.jpg", "b_ch2_02.jpg", "c_credits.jpg", "cover.jpg", "a_ch10_01.jpg"}) {
		t.Errorf("pages %v", got)
	}
}

func TestFrontCoverCountsArchiveOrder(t *testing.T) {
	// Natural order: a/01, b/01, z_cover; the root cover then opens episode a.
	names := []string{"z_cover.jpg", "a/01.jpg", "b/01.jpg"}
	l := LayoutComic(names)
	ci := &ComicInfo{}
	ci.Pages = append(ci.Pages, struct {
		Image int    `xml:"Image,attr"`
		Type  string `xml:"Type,attr"`
	}{Image: 2, Type: "FrontCover"})
	if got := frontCover(ci, names, l); got != 0 || l.Pages[got].Name != "z_cover.jpg" {
		t.Errorf("cover %d %s", got, l.Pages[got].Name)
	}
}

func TestComicTitleKeepsVolumesApart(t *testing.T) {
	cases := map[string]ComicInfo{
		"青鸾殇 3": {Series: "青鸾殇", Number: "3", Title: "x"},
		"无名信号":  {Title: "无名信号"},
		"青鸾殇":   {Series: "青鸾殇"},
	}
	for want, ci := range cases {
		if got := comicTitle(&ci); got != want {
			t.Errorf("%+v: %q", ci, got)
		}
	}
}

func TestLeadingUnmarkedCoverJoinsFirstEpisode(t *testing.T) {
	l := LayoutComic([]string{"000.jpg", "ch1_01.jpg", "ch2_01.jpg"})
	want := [][3]any{{"第 1 话", 0, 2}, {"第 2 话", 2, 1}}
	if got := chapterSummary(l); !reflect.DeepEqual(got, want) {
		t.Errorf("chapters %v", got)
	}
}
