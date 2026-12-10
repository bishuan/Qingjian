package notes

import (
	"strings"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/store"
)

var (
	shanghai = time.FixedZone("CST", 8*3600)
	now      = time.Date(2026, 12, 10, 19, 30, 0, 0, shanghai)
	at       = time.Date(2026, 12, 10, 14, 32, 0, 0, shanghai).UnixMilli()
)

func TestAnnotationsAllBooks(t *testing.T) {
	list := []store.Annotation{
		{BookID: "b2", BookTitle: "深度学习", Chapter: "6.5 反向传播", Quote: "反向传播的核心是链式法则。", Kind: store.KindAI,
			Body: "把规则递归应用。", Position: 0.5, CreatedAt: at},
		{BookID: "b1", BookTitle: "呐喊", Chapter: "故乡", Quote: "其实地上本没有路，\n走的人多了，也便成了路。",
			Kind: store.KindNote, Body: "希望", Tags: []string{"核心概念"}, Position: 0.9, CreatedAt: at},
		{BookID: "b1", BookTitle: "呐喊", Chapter: "故乡", Quote: "我冒了严寒", Kind: store.KindHighlight, Position: 0.8, CreatedAt: at},
		{BookID: "b1", BookTitle: "呐喊", Chapter: "", Quote: "序", Kind: store.KindHighlight, Position: 0.1, CreatedAt: at},
	}
	md := Annotations(list, Options{Zone: shanghai, Now: now})
	for _, want := range []string{
		"# 青简笔记\n\n导出于 2026-12-10 19:30 · 共 4 条\n",
		"\n## 《呐喊》\n\n### 未分章节\n\n> 序\n\n<sub>划线 · 2026-12-10 14:32</sub>\n",
		"\n### 故乡\n\n> 我冒了严寒\n\n<sub>划线 · 2026-12-10 14:32</sub>\n\n> 其实地上本没有路，\n> 走的人多了，也便成了路。\n\n希望\n\n<sub>想法 · 2026-12-10 14:32 · #核心概念</sub>\n",
		"\n## 《深度学习》\n\n### 6.5 反向传播\n\n> 反向传播的核心是链式法则。\n\n**AI 讲解**：把规则递归应用。\n\n<sub>AI 讲解 · 2026-12-10 14:32</sub>\n",
	} {
		if !strings.Contains(md, want) {
			t.Errorf("missing %q in\n%s", want, md)
		}
	}
	// 呐喊 sorts before 深度学习 (book title), entries in reading order.
	if strings.Index(md, "呐喊") > strings.Index(md, "深度学习") || strings.Index(md, "> 序") > strings.Index(md, "我冒了严寒") {
		t.Errorf("order:\n%s", md)
	}
}

func TestAnnotationsOneBookEnglish(t *testing.T) {
	list := []store.Annotation{{BookID: "b1", BookTitle: "Alice\n# injected", Chapter: "Down the\nRabbit-Hole",
		Quote: "Curiouser", Kind: store.KindHighlight, CreatedAt: at}}
	md := Annotations(list, Options{Lang: "en", Now: now, BookTitle: "Alice\n# injected"})
	if !strings.HasPrefix(md, "# Qingjian notes · *Alice # injected*\n\nExported 2026-12-10 11:30 · 1 entries\n") {
		t.Errorf("header:\n%s", md)
	}
	if !strings.Contains(md, "\n## Down the Rabbit-Hole\n\n> Curiouser\n\n<sub>Highlight · 2026-12-10 06:32</sub>\n") {
		t.Errorf("one-book export uses ## for chapters, UTC by default:\n%s", md)
	}
}

func TestIdeas(t *testing.T) {
	list := []store.Idea{
		{Body: "随手一记", CreatedAt: at - 1000},
		{Body: "希望是本无所谓有", BookTitle: "呐喊", Chapter: "故乡", Quote: "其实地上本没有路", CreatedAt: at},
	}
	md := Ideas(list, Options{Zone: shanghai, Now: now})
	want := "# 青简灵感\n\n导出于 2026-12-10 19:30 · 共 2 条\n\n## 2026-12-10 14:32\n\n希望是本无所谓有\n\n> 其实地上本没有路\n>\n> — 来自《呐喊》 · 故乡\n\n## 2026-12-10 14:31\n\n随手一记\n"
	if md != want {
		t.Errorf("got\n%q\nwant\n%q", md, want)
	}
}
