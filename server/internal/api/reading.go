package api

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"time"

	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/danielgtaylor/huma/v2"
)

// ProgressOutput wraps progress.
type ProgressOutput struct {
	Body *ProgressView
}

// Bookmark is a saved position.
type Bookmark struct {
	ID        string `json:"id"`
	Locator   string `json:"locator"`
	Label     string `json:"label"`
	UpdatedAt int64  `json:"updatedAt"`
}

// BookmarksOutput lists bookmarks.
type BookmarksOutput struct {
	Body struct {
		Bookmarks []Bookmark `json:"bookmarks"`
	}
}

// StatsOutput feeds the 今日阅读 ring.
type StatsOutput struct {
	Body struct {
		TodayMinutes int `json:"todayMinutes"`
		GoalMinutes  int `json:"goalMinutes"`
		WeekMinutes  int `json:"weekMinutes"`
		StreakDays   int `json:"streakDays"`
		TodaySeconds int `json:"todaySeconds" doc:"Reading time today, added up over every device"`
		WeekSeconds  int `json:"weekSeconds" doc:"The last seven days, every device"`
	}
}

var dayRe = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

func (h *handlers) registerReading(a huma.API) {
	tags := []string{"reading"}
	huma.Register(a, huma.Operation{OperationID: "getProgress", Method: http.MethodGet, Path: "/api/books/{id}/progress",
		Summary: "Reading position", Tags: tags, Security: secUser},
		func(ctx context.Context, in *BookIDInput) (*ProgressOutput, error) {
			p, err := h.d.Store.GetProgress(ctx, userFrom(ctx).ID, in.ID)
			if err != nil {
				return nil, storeErr(h.d, err, "阅读进度")
			}
			return &ProgressOutput{Body: toProgress(p)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "saveProgress", Method: http.MethodPut, Path: "/api/books/{id}/progress",
		Summary: "Save reading position", Description: "Last writer wins on `updatedAt` (client clock, unix ms). A stale update is ignored and the stored position is returned, so the client can offer to jump. `readSeconds` adds reading time to `day` (the client's local date) on this device's row (`deviceId`); totals add up every device.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			ID   string `path:"id"`
			Body struct {
				Locator     string  `json:"locator" minLength:"1" maxLength:"2048"`
				Percent     float64 `json:"percent" minimum:"0" maximum:"1"`
				Chapter     string  `json:"chapter,omitempty" maxLength:"256"`
				DeviceID    string  `json:"deviceId,omitempty" maxLength:"64"`
				Finished    bool    `json:"finished,omitempty"`
				UpdatedAt   int64   `json:"updatedAt,omitempty" doc:"Client time of the change, unix ms; defaults to now"`
				ReadSeconds int     `json:"readSeconds,omitempty" minimum:"0" maximum:"3600"`
				Day         string  `json:"day,omitempty" doc:"YYYY-MM-DD"`
			}
		}) (*ProgressOutput, error) {
			uid := userFrom(ctx).ID
			if _, err := h.loadBook(ctx, in.ID); err != nil {
				return nil, err
			}
			bd := in.Body
			if bd.UpdatedAt > time.Now().Add(5*time.Minute).UnixMilli() {
				bd.UpdatedAt = time.Now().UnixMilli() // do not let a skewed clock win forever
			}
			p, err := h.d.Store.SaveProgress(ctx, uid, &store.Progress{BookID: in.ID, Locator: bd.Locator, Percent: bd.Percent,
				Chapter: bd.Chapter, DeviceID: bd.DeviceID, Finished: bd.Finished || bd.Percent >= 0.999, UpdatedAt: bd.UpdatedAt})
			if err != nil {
				return nil, internal(h.d, err)
			}
			if bd.ReadSeconds > 0 {
				day := bd.Day
				if !dayRe.MatchString(day) {
					day = time.Now().Format("2006-01-02")
				}
				if err := h.d.Store.AddReadingTime(ctx, uid, bd.DeviceID, in.ID, day, bd.ReadSeconds); err != nil {
					return nil, internal(h.d, err)
				}
			}
			return &ProgressOutput{Body: toProgress(p)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "listBookmarks", Method: http.MethodGet, Path: "/api/books/{id}/bookmarks",
		Summary: "Bookmarks of a book", Tags: tags, Security: secUser},
		func(ctx context.Context, in *BookIDInput) (*BookmarksOutput, error) {
			bs, err := h.d.Store.Bookmarks(ctx, userFrom(ctx).ID, in.ID)
			if err != nil {
				return nil, internal(h.d, err)
			}
			out := &BookmarksOutput{}
			out.Body.Bookmarks = []Bookmark{}
			for _, b := range bs {
				out.Body.Bookmarks = append(out.Body.Bookmarks, Bookmark{ID: b.ID, Locator: b.Locator, Label: b.Label, UpdatedAt: b.UpdatedAt})
			}
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "saveBookmark", Method: http.MethodPost, Path: "/api/books/{id}/bookmarks",
		Summary: "Add or update a bookmark", Description: "`id` may be a client-generated UUIDv7 (offline creation).",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			ID   string `path:"id"`
			Body struct {
				ID      string `json:"id,omitempty" maxLength:"64"`
				Locator string `json:"locator" minLength:"1" maxLength:"2048"`
				Label   string `json:"label,omitempty" maxLength:"256"`
			}
		}) (*struct{ Body Bookmark }, error) {
			if _, err := h.loadBook(ctx, in.ID); err != nil {
				return nil, err
			}
			b := &store.Bookmark{ID: in.Body.ID, BookID: in.ID, Locator: in.Body.Locator, Label: in.Body.Label}
			if err := h.d.Store.SaveBookmark(ctx, userFrom(ctx).ID, b); err != nil {
				return nil, storeErr(h.d, err, "书签")
			}
			return &struct{ Body Bookmark }{Body: Bookmark{ID: b.ID, Locator: b.Locator, Label: b.Label, UpdatedAt: b.UpdatedAt}}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "deleteBookmark", Method: http.MethodDelete, Path: "/api/bookmarks/{id}",
		Summary: "Delete a bookmark", Tags: tags, Security: secUser, DefaultStatus: http.StatusNoContent},
		func(ctx context.Context, in *struct {
			ID string `path:"id"`
		}) (*struct{}, error) {
			err := h.d.Store.DeleteBookmark(ctx, userFrom(ctx).ID, in.ID)
			if errors.Is(err, store.ErrNotFound) {
				return nil, huma.Error404NotFound("书签不存在")
			}
			if err != nil {
				return nil, internal(h.d, err)
			}
			return nil, nil
		})

	huma.Register(a, huma.Operation{OperationID: "getStats", Method: http.MethodGet, Path: "/api/stats",
		Summary: "Reading time today, this week and the streak", Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			Day string `query:"day" doc:"The client's local date, YYYY-MM-DD"`
		}) (*StatsOutput, error) {
			today := time.Now()
			if dayRe.MatchString(in.Day) {
				if t, err := time.Parse("2006-01-02", in.Day); err == nil {
					today = t
				}
			}
			st, err := h.d.Store.ReadingStats(ctx, userFrom(ctx).ID, today)
			if err != nil {
				return nil, internal(h.d, err)
			}
			out := &StatsOutput{}
			out.Body.TodayMinutes = st.TodaySeconds / 60
			out.Body.WeekMinutes = st.WeekSeconds / 60
			out.Body.StreakDays = st.StreakDays
			out.Body.TodaySeconds = st.TodaySeconds
			out.Body.WeekSeconds = st.WeekSeconds
			out.Body.GoalMinutes = 45
			return out, nil
		})
}
