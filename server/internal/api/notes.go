package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/bishuan/Qingjian/server/internal/notes"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
)

// Annotation is a highlight, a note (highlight + the reader's thought) or an
// AI explanation saved as a note (PRD §4.6).
type Annotation struct {
	ID        string   `json:"id"`
	BookID    string   `json:"bookId"`
	BookTitle string   `json:"bookTitle"`
	Kind      string   `json:"kind" enum:"highlight,note,ai" doc:"highlight: a marked passage; note: with the reader's thought in body; ai: an AI explanation in body"`
	Locator   string   `json:"locator" doc:"EPUB CFI range of the passage"`
	Chapter   string   `json:"chapter"`
	Quote     string   `json:"quote" doc:"The passage text"`
	Body      string   `json:"body"`
	Color     string   `json:"color" enum:"teal,amber,blue,rose"`
	Tags      []string `json:"tags"`
	Position  float64  `json:"position" doc:"0..1 through the book; orders a book's notes"`
	CreatedAt int64    `json:"createdAt" doc:"Unix ms"`
	UpdatedAt int64    `json:"updatedAt" doc:"Unix ms; last writer wins"`
	TextAt    int64    `json:"textAt" doc:"When body, kind or tags last changed (hybrid logical clock)"`
	ColorAt   int64    `json:"colorAt" doc:"When the colour last changed"`
}

// Idea is a 灵感 (PRD §4.7), optionally with the passage it came from.
type Idea struct {
	ID        string `json:"id"`
	Kind      string `json:"kind" enum:"text,sticky,voice" doc:"sticky: the yellow note card; voice is reserved"`
	Body      string `json:"body"`
	BookID    string `json:"bookId,omitempty" doc:"Source book, when taken while reading"`
	BookTitle string `json:"bookTitle,omitempty"`
	Locator   string `json:"locator,omitempty" doc:"EPUB CFI of the source passage"`
	Chapter   string `json:"chapter,omitempty"`
	Quote     string `json:"quote,omitempty"`
	CreatedAt int64  `json:"createdAt"`
	UpdatedAt int64  `json:"updatedAt"`
}

// AnnotationsOutput lists annotations.
type AnnotationsOutput struct {
	Body struct {
		Annotations []Annotation `json:"annotations"`
	}
}

// IdeasOutput lists ideas.
type IdeasOutput struct {
	Body struct {
		Ideas []Idea `json:"ideas"`
	}
}

// AnnotationInput creates or replaces an annotation.
type AnnotationInput struct {
	ID        string   `json:"id,omitempty" maxLength:"64" doc:"Client-generated id (UUIDv7) for offline creation"`
	Kind      string   `json:"kind,omitempty" enum:"highlight,note,ai" default:"highlight"`
	Locator   string   `json:"locator" minLength:"1" maxLength:"4096"`
	Chapter   string   `json:"chapter,omitempty" maxLength:"256"`
	Quote     string   `json:"quote,omitempty" maxLength:"8000"`
	Body      string   `json:"body,omitempty" maxLength:"20000"`
	Color     string   `json:"color,omitempty" enum:"teal,amber,blue,rose" default:"teal"`
	Tags      []string `json:"tags,omitempty" maxItems:"20"`
	Position  float64  `json:"position,omitempty" minimum:"0" maximum:"1"`
	CreatedAt int64    `json:"createdAt,omitempty" doc:"Client time, unix ms; defaults to updatedAt"`
	UpdatedAt int64    `json:"updatedAt,omitempty" doc:"Client time of the change, unix ms; defaults to now"`
	TextAt    int64    `json:"textAt,omitempty" doc:"When the text (body, kind, tags) last changed; inferred from the stored version when absent"`
	ColorAt   int64    `json:"colorAt,omitempty" doc:"When the colour last changed; inferred when absent"`
}

// AnnotationPatch changes some fields of an annotation.
type AnnotationPatch struct {
	Kind      *string   `json:"kind,omitempty" enum:"highlight,note,ai"`
	Body      *string   `json:"body,omitempty" maxLength:"20000"`
	Color     *string   `json:"color,omitempty" enum:"teal,amber,blue,rose"`
	Tags      *[]string `json:"tags,omitempty" maxItems:"20"`
	UpdatedAt int64     `json:"updatedAt,omitempty" doc:"Client time of the change, unix ms; defaults to now"`
}

// IdeaInput creates or replaces an idea.
type IdeaInput struct {
	ID        string `json:"id,omitempty" maxLength:"64"`
	Kind      string `json:"kind,omitempty" enum:"text,sticky" default:"text"`
	Body      string `json:"body" minLength:"1" maxLength:"4000"`
	BookID    string `json:"bookId,omitempty" maxLength:"64"`
	Locator   string `json:"locator,omitempty" maxLength:"4096"`
	Chapter   string `json:"chapter,omitempty" maxLength:"256"`
	Quote     string `json:"quote,omitempty" maxLength:"8000"`
	CreatedAt int64  `json:"createdAt,omitempty"`
	UpdatedAt int64  `json:"updatedAt,omitempty"`
}

// IdeaPatch changes some fields of an idea.
type IdeaPatch struct {
	Kind      *string `json:"kind,omitempty" enum:"text,sticky"`
	Body      *string `json:"body,omitempty" minLength:"1" maxLength:"4000"`
	UpdatedAt int64   `json:"updatedAt,omitempty"`
}

// ExportInput selects what to export and how to format it.
type ExportInput struct {
	BookID   string `query:"bookId" maxLength:"64" doc:"Export one book; empty for all books"`
	Lang     string `query:"lang" enum:"zh-CN,en" default:"zh-CN" doc:"Language of the headings"`
	TZOffset int    `query:"tzOffset" minimum:"-840" maximum:"840" doc:"Minutes east of UTC for the dates (JS: -getTimezoneOffset())"`
}

func toAnnotation(a *store.Annotation) Annotation {
	tags := a.Tags
	if tags == nil {
		tags = []string{}
	}
	return Annotation{ID: a.ID, BookID: a.BookID, BookTitle: a.BookTitle, Kind: a.Kind, Locator: a.Locator,
		Chapter: a.Chapter, Quote: a.Quote, Body: a.Body, Color: a.Color, Tags: tags, Position: a.Position,
		CreatedAt: a.CreatedAt, UpdatedAt: a.UpdatedAt, TextAt: a.TextAt, ColorAt: a.ColorAt}
}

func toIdea(i *store.Idea) Idea {
	return Idea{ID: i.ID, Kind: i.Kind, Body: i.Body, BookID: i.BookID, BookTitle: i.BookTitle, Locator: i.Locator,
		Chapter: i.Chapter, Quote: i.Quote, CreatedAt: i.CreatedAt, UpdatedAt: i.UpdatedAt}
}

// clientTime keeps a skewed client clock from winning forever.
func clientTime(ms int64) int64 {
	if now := time.Now(); ms > now.Add(5*time.Minute).UnixMilli() {
		return now.UnixMilli()
	}
	return ms
}

// normalizeKind keeps the kind consistent with the body: a highlight with a
// thought is a note, a note without one is a highlight. AI notes stay AI.
func normalizeKind(kind, body string) string {
	switch {
	case kind == store.KindAI:
		return kind
	case strings.TrimSpace(body) != "":
		return store.KindNote
	default:
		return store.KindHighlight
	}
}

func cleanTags(tags []string) []string {
	out := []string{}
	seen := map[string]bool{}
	for _, t := range tags {
		t = strings.Join(strings.Fields(strings.TrimPrefix(strings.TrimSpace(t), "#")), " ")
		if r := []rune(t); len(r) > 32 {
			t = string(r[:32])
		}
		if t != "" && !seen[t] {
			seen[t] = true
			out = append(out, t)
		}
	}
	return out
}

func defaultString(s, def string) string {
	if s == "" {
		return def
	}
	return s
}

func markdownResponses() map[string]*huma.Response {
	return map[string]*huma.Response{
		"200": {Description: "Markdown document", Content: map[string]*huma.MediaType{
			"text/markdown": {Schema: &huma.Schema{Type: "string"}},
		}},
	}
}

func markdown(name, doc string) *huma.StreamResponse {
	return &huma.StreamResponse{Body: func(hc huma.Context) {
		_, w := humachi.Unwrap(hc)
		w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename*=UTF-8''%s", pathEscape(name)))
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write([]byte(doc))
	}}
}

func (in *ExportInput) options(bookTitle string) notes.Options {
	return notes.Options{Lang: in.Lang, Zone: time.FixedZone("client", in.TZOffset*60), Now: time.Now(),
		BookTitle: bookTitle}
}

// safeName makes a book title usable in a file name.
func safeName(s string) string {
	s = strings.Map(func(r rune) rune {
		if strings.ContainsRune(`/\:*?"<>|`, r) || r < 32 {
			return '-'
		}
		return r
	}, strings.TrimSpace(s))
	if r := []rune(s); len(r) > 60 {
		s = string(r[:60])
	}
	return s
}

func (h *handlers) registerNotes(a huma.API) {
	tags := []string{"notes"}

	huma.Register(a, huma.Operation{OperationID: "listAnnotations", Method: http.MethodGet, Path: "/api/annotations",
		Summary: "Highlights and notes of every book", Description: "Newest first. Empty filters are ignored; `q` matches the passage, the note, the chapter, tags and the book title.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			BookID string `query:"bookId" maxLength:"64"`
			Kind   string `query:"kind" enum:"highlight,note,ai" required:"false"`
			Q      string `query:"q" maxLength:"100"`
		}) (*AnnotationsOutput, error) {
			list, err := h.d.Store.Annotations(ctx, userFrom(ctx).ID, store.NoteFilter{BookID: in.BookID, Kind: in.Kind, Query: in.Q})
			if err != nil {
				return nil, internal(h.d, err)
			}
			out := &AnnotationsOutput{}
			out.Body.Annotations = make([]Annotation, 0, len(list))
			for i := range list {
				out.Body.Annotations = append(out.Body.Annotations, toAnnotation(&list[i]))
			}
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "listBookAnnotations", Method: http.MethodGet, Path: "/api/books/{id}/annotations",
		Summary: "Highlights and notes of a book", Description: "In reading order (position, then creation).",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *BookIDInput) (*AnnotationsOutput, error) {
			list, err := h.d.Store.Annotations(ctx, userFrom(ctx).ID, store.NoteFilter{BookID: in.ID})
			if err != nil {
				return nil, internal(h.d, err)
			}
			sort.SliceStable(list, func(i, j int) bool {
				if list[i].Position != list[j].Position {
					return list[i].Position < list[j].Position
				}
				return list[i].CreatedAt < list[j].CreatedAt
			})
			out := &AnnotationsOutput{}
			out.Body.Annotations = make([]Annotation, 0, len(list))
			for i := range list {
				out.Body.Annotations = append(out.Body.Annotations, toAnnotation(&list[i]))
			}
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "saveAnnotation", Method: http.MethodPost, Path: "/api/books/{id}/annotations",
		Summary:     "Add or replace a highlight or note",
		Description: "`id` may be client-generated (offline creation). Last writer wins on `updatedAt`: a stale write leaves the stored annotation alone and returns it. `kind` follows `body`: a highlight with a thought is a note, a note without one a highlight (AI notes stay `ai`).",
		Tags:        tags, Security: secUser},
		func(ctx context.Context, in *struct {
			ID   string `path:"id"`
			Body AnnotationInput
		}) (*struct{ Body Annotation }, error) {
			if _, err := h.loadBook(ctx, in.ID); err != nil {
				return nil, err
			}
			bd := in.Body
			an := &store.Annotation{ID: bd.ID, BookID: in.ID, Kind: normalizeKind(bd.Kind, bd.Body),
				Locator: bd.Locator, Chapter: strings.TrimSpace(bd.Chapter), Quote: strings.TrimSpace(bd.Quote),
				Body: strings.TrimSpace(bd.Body), Color: defaultString(bd.Color, "teal"), Tags: cleanTags(bd.Tags),
				Position: bd.Position, CreatedAt: bd.CreatedAt, UpdatedAt: clientTime(bd.UpdatedAt),
				TextAt: clientTime(bd.TextAt), ColorAt: clientTime(bd.ColorAt)}
			if err := h.d.Store.SaveAnnotation(ctx, userFrom(ctx).ID, an); err != nil {
				return nil, storeErr(h.d, err, "笔记")
			}
			return &struct{ Body Annotation }{Body: toAnnotation(an)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "updateAnnotation", Method: http.MethodPatch, Path: "/api/annotations/{id}",
		Summary: "Change a highlight or note", Description: "Only the given fields change; the same last-writer-wins rule as saveAnnotation.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			ID   string `path:"id"`
			Body AnnotationPatch
		}) (*struct{ Body Annotation }, error) {
			uid := userFrom(ctx).ID
			an, err := h.d.Store.Annotation(ctx, uid, in.ID)
			if err != nil {
				return nil, storeErr(h.d, err, "笔记")
			}
			p := in.Body
			if p.Body != nil {
				an.Body = strings.TrimSpace(*p.Body)
			}
			if p.Color != nil {
				an.Color = *p.Color
			}
			if p.Tags != nil {
				an.Tags = cleanTags(*p.Tags)
			}
			kind := an.Kind
			if p.Kind != nil {
				kind = *p.Kind
			}
			an.Kind = normalizeKind(kind, an.Body)
			an.UpdatedAt = clientTime(p.UpdatedAt)
			an.TextAt, an.ColorAt = 0, 0 // the store stamps the fields that changed
			if err := h.d.Store.SaveAnnotation(ctx, uid, an); err != nil {
				return nil, storeErr(h.d, err, "笔记")
			}
			return &struct{ Body Annotation }{Body: toAnnotation(an)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "deleteAnnotation", Method: http.MethodDelete, Path: "/api/annotations/{id}",
		Summary: "Delete a highlight or note", Tags: tags, Security: secUser, DefaultStatus: http.StatusNoContent},
		func(ctx context.Context, in *struct {
			ID string `path:"id"`
		}) (*struct{}, error) {
			err := h.d.Store.DeleteAnnotation(ctx, userFrom(ctx).ID, in.ID)
			if errors.Is(err, store.ErrNotFound) {
				return nil, huma.Error404NotFound("笔记不存在")
			}
			if err != nil {
				return nil, internal(h.d, err)
			}
			return nil, nil
		})

	huma.Register(a, huma.Operation{OperationID: "exportAnnotations", Method: http.MethodGet, Path: "/api/annotations/export",
		Summary: "Export highlights and notes as Markdown", Description: "One book (`bookId`) or all books, grouped by book and chapter in reading order (F-NT-05).",
		Tags: tags, Security: secUser, Responses: markdownResponses()},
		func(ctx context.Context, in *ExportInput) (*huma.StreamResponse, error) {
			title := ""
			if in.BookID != "" {
				b, err := h.d.Store.BookByID(ctx, in.BookID)
				if err != nil {
					return nil, storeErr(h.d, err, "书籍")
				}
				title = b.Title
			}
			list, err := h.d.Store.Annotations(ctx, userFrom(ctx).ID, store.NoteFilter{BookID: in.BookID})
			if err != nil {
				return nil, internal(h.d, err)
			}
			name := "qingjian-notes.md"
			if title != "" {
				name = safeName(title) + ".md"
			}
			return markdown(name, notes.Annotations(list, in.options(title))), nil
		})

	huma.Register(a, huma.Operation{OperationID: "listIdeas", Method: http.MethodGet, Path: "/api/ideas",
		Summary: "Ideas, newest first", Description: "`q` matches the idea, its source passage and the source book title.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			BookID string `query:"bookId" maxLength:"64"`
			Q      string `query:"q" maxLength:"100"`
		}) (*IdeasOutput, error) {
			list, err := h.d.Store.Ideas(ctx, userFrom(ctx).ID, store.NoteFilter{BookID: in.BookID, Query: in.Q})
			if err != nil {
				return nil, internal(h.d, err)
			}
			out := &IdeasOutput{}
			out.Body.Ideas = make([]Idea, 0, len(list))
			for i := range list {
				out.Body.Ideas = append(out.Body.Ideas, toIdea(&list[i]))
			}
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "saveIdea", Method: http.MethodPost, Path: "/api/ideas",
		Summary:     "Add or replace an idea",
		Description: "With `bookId` (and `locator` / `chapter` / `quote`) the idea links back to the passage it was taken from (F-ID-03). `id` may be client-generated; last writer wins on `updatedAt`.",
		Tags:        tags, Security: secUser},
		func(ctx context.Context, in *struct{ Body IdeaInput }) (*struct{ Body Idea }, error) {
			bd := in.Body
			body := strings.TrimSpace(bd.Body)
			if body == "" {
				return nil, huma.Error422UnprocessableEntity("灵感不能为空")
			}
			if bd.BookID != "" {
				if _, err := h.loadBook(ctx, bd.BookID); err != nil {
					return nil, err
				}
			}
			idea := &store.Idea{ID: bd.ID, Kind: defaultString(bd.Kind, "text"), Body: body, BookID: bd.BookID,
				CreatedAt: bd.CreatedAt, UpdatedAt: clientTime(bd.UpdatedAt)}
			if bd.BookID != "" {
				idea.Locator, idea.Chapter, idea.Quote = bd.Locator, strings.TrimSpace(bd.Chapter), strings.TrimSpace(bd.Quote)
			}
			if err := h.d.Store.SaveIdea(ctx, userFrom(ctx).ID, idea); err != nil {
				return nil, storeErr(h.d, err, "灵感")
			}
			return &struct{ Body Idea }{Body: toIdea(idea)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "updateIdea", Method: http.MethodPatch, Path: "/api/ideas/{id}",
		Summary: "Change an idea", Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			ID   string `path:"id"`
			Body IdeaPatch
		}) (*struct{ Body Idea }, error) {
			uid := userFrom(ctx).ID
			idea, err := h.d.Store.Idea(ctx, uid, in.ID)
			if err != nil {
				return nil, storeErr(h.d, err, "灵感")
			}
			if in.Body.Body != nil {
				body := strings.TrimSpace(*in.Body.Body)
				if body == "" {
					return nil, huma.Error422UnprocessableEntity("灵感不能为空")
				}
				idea.Body = body
			}
			if in.Body.Kind != nil {
				idea.Kind = *in.Body.Kind
			}
			idea.UpdatedAt = clientTime(in.Body.UpdatedAt)
			if err := h.d.Store.SaveIdea(ctx, uid, idea); err != nil {
				return nil, storeErr(h.d, err, "灵感")
			}
			return &struct{ Body Idea }{Body: toIdea(idea)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "deleteIdea", Method: http.MethodDelete, Path: "/api/ideas/{id}",
		Summary: "Delete an idea", Tags: tags, Security: secUser, DefaultStatus: http.StatusNoContent},
		func(ctx context.Context, in *struct {
			ID string `path:"id"`
		}) (*struct{}, error) {
			err := h.d.Store.DeleteIdea(ctx, userFrom(ctx).ID, in.ID)
			if errors.Is(err, store.ErrNotFound) {
				return nil, huma.Error404NotFound("灵感不存在")
			}
			if err != nil {
				return nil, internal(h.d, err)
			}
			return nil, nil
		})

	huma.Register(a, huma.Operation{OperationID: "exportIdeas", Method: http.MethodGet, Path: "/api/ideas/export",
		Summary: "Export ideas as Markdown", Description: "`bookId` limits the export to ideas taken from one book.",
		Tags: tags, Security: secUser, Responses: markdownResponses()},
		func(ctx context.Context, in *ExportInput) (*huma.StreamResponse, error) {
			list, err := h.d.Store.Ideas(ctx, userFrom(ctx).ID, store.NoteFilter{BookID: in.BookID})
			if err != nil {
				return nil, internal(h.d, err)
			}
			return markdown("qingjian-ideas.md", notes.Ideas(list, in.options(""))), nil
		})
}
