// Package notes renders a reader's highlights, notes and ideas as Markdown
// (PRD F-NT-05: export one book or everything).
package notes

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/bishuan/Qingjian/server/internal/store"
)

// Options control an export.
type Options struct {
	// Lang picks the headings: "en", otherwise Chinese.
	Lang string
	// Zone formats dates in the reader's local time (UTC when nil).
	Zone *time.Location
	// Now is the export time shown in the header.
	Now time.Time
	// Title of the single book being exported; empty for "all books".
	BookTitle string
}

type labels struct {
	notes, ideas, exported, count, noChapter, highlight, note, ai, from, colon string
}

var zh = labels{
	notes: "青简笔记", ideas: "青简灵感", exported: "导出于", count: "共 %d 条", noChapter: "未分章节",
	highlight: "划线", note: "想法", ai: "AI 讲解", from: "来自%s", colon: "：",
}

var en = labels{
	notes: "Qingjian notes", ideas: "Qingjian ideas", exported: "Exported", count: "%d entries",
	noChapter: "Unsorted", highlight: "Highlight", note: "Note", ai: "AI explanation", from: "From %s",
	colon: ": ",
}

func (o Options) labels() labels {
	if strings.HasPrefix(strings.ToLower(o.Lang), "en") {
		return en
	}
	return zh
}

func (o Options) zone() *time.Location {
	if o.Zone == nil {
		return time.UTC
	}
	return o.Zone
}

func (o Options) stamp(ms int64) string {
	return time.UnixMilli(ms).In(o.zone()).Format("2006-01-02 15:04")
}

func (o Options) bookName(title string) string {
	if strings.HasPrefix(strings.ToLower(o.Lang), "en") {
		return "*" + title + "*"
	}
	return "《" + title + "》"
}

// quote prefixes every line with "> " (an empty line keeps the block going).
func quote(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	for i, l := range lines {
		l = strings.TrimRight(l, " \t\r")
		if l == "" {
			lines[i] = ">"
		} else {
			lines[i] = "> " + l
		}
	}
	return strings.Join(lines, "\n")
}

// heading keeps a title on one line so it cannot break the document structure.
func heading(s string) string {
	return strings.Join(strings.Fields(s), " ")
}

// Annotations renders annotations grouped by book (when several) and by
// chapter, each book's entries in reading order.
func Annotations(list []store.Annotation, o Options) string {
	l := o.labels()
	var b strings.Builder
	if o.BookTitle != "" {
		fmt.Fprintf(&b, "# %s · %s\n\n", l.notes, heading(o.bookName(o.BookTitle)))
	} else {
		fmt.Fprintf(&b, "# %s\n\n", l.notes)
	}
	fmt.Fprintf(&b, "%s %s · %s\n", l.exported, o.Now.In(o.zone()).Format("2006-01-02 15:04"),
		fmt.Sprintf(l.count, len(list)))

	sorted := append([]store.Annotation(nil), list...)
	sort.SliceStable(sorted, func(i, j int) bool {
		a, c := sorted[i], sorted[j]
		if a.BookTitle != c.BookTitle {
			return a.BookTitle < c.BookTitle
		}
		if a.BookID != c.BookID {
			return a.BookID < c.BookID
		}
		if a.Position != c.Position {
			return a.Position < c.Position
		}
		return a.CreatedAt < c.CreatedAt
	})
	book, chapter := "\x00", "\x00"
	for _, a := range sorted {
		if o.BookTitle == "" && a.BookID != book {
			fmt.Fprintf(&b, "\n## %s\n", heading(o.bookName(a.BookTitle)))
			chapter = "\x00"
		}
		book = a.BookID
		if a.Chapter != chapter {
			ch := heading(a.Chapter)
			if ch == "" {
				ch = l.noChapter
			}
			level := "###"
			if o.BookTitle != "" {
				level = "##"
			}
			fmt.Fprintf(&b, "\n%s %s\n", level, ch)
			chapter = a.Chapter
		}
		b.WriteString("\n")
		if strings.TrimSpace(a.Quote) != "" {
			b.WriteString(quote(a.Quote))
			b.WriteString("\n\n")
		}
		if body := strings.TrimSpace(a.Body); body != "" {
			if a.Kind == store.KindAI {
				fmt.Fprintf(&b, "**%s**%s", l.ai, l.colon)
			}
			b.WriteString(body)
			b.WriteString("\n\n")
		}
		kind := l.highlight
		switch a.Kind {
		case store.KindNote:
			kind = l.note
		case store.KindAI:
			kind = l.ai
		}
		meta := []string{kind, o.stamp(a.CreatedAt)}
		for _, t := range a.Tags {
			if t = heading(t); t != "" {
				meta = append(meta, "#"+t)
			}
		}
		fmt.Fprintf(&b, "<sub>%s</sub>\n", strings.Join(meta, " · "))
	}
	return b.String()
}

// Ideas renders ideas newest first, each with its source when it has one.
func Ideas(list []store.Idea, o Options) string {
	l := o.labels()
	var b strings.Builder
	fmt.Fprintf(&b, "# %s\n\n", l.ideas)
	fmt.Fprintf(&b, "%s %s · %s\n", l.exported, o.Now.In(o.zone()).Format("2006-01-02 15:04"),
		fmt.Sprintf(l.count, len(list)))
	sorted := append([]store.Idea(nil), list...)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].CreatedAt > sorted[j].CreatedAt })
	for _, i := range sorted {
		fmt.Fprintf(&b, "\n## %s\n\n", o.stamp(i.CreatedAt))
		b.WriteString(strings.TrimSpace(i.Body))
		b.WriteString("\n")
		if i.BookTitle != "" {
			b.WriteString("\n")
			if strings.TrimSpace(i.Quote) != "" {
				b.WriteString(quote(i.Quote))
				b.WriteString("\n>\n")
			}
			src := fmt.Sprintf(l.from, o.bookName(i.BookTitle))
			if ch := heading(i.Chapter); ch != "" {
				src += " · " + ch
			}
			fmt.Fprintf(&b, "> — %s\n", src)
		}
	}
	return b.String()
}
