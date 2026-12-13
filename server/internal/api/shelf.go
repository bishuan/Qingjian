package api

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/danielgtaylor/huma/v2"
)

// 书架分组 (shelf groups) and synced preferences. Both go through the store,
// so every change lands in the sync log (技术方案 §8) and reaches the other
// devices: the Web over the event stream, the App on its next pull.

// Group is a shelf group with its books.
type Group struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Position  float64  `json:"position" doc:"Groups are listed by position, then creation"`
	BookIDs   []string `json:"bookIds"`
	CreatedAt int64    `json:"createdAt"`
	UpdatedAt int64    `json:"updatedAt" doc:"Hybrid logical clock, unix ms"`
	// When the name and the position last changed (they merge field by field).
	NameAt     int64 `json:"nameAt"`
	PositionAt int64 `json:"positionAt"`
}

// GroupsOutput lists the groups in order.
type GroupsOutput struct {
	Body struct {
		Groups []Group `json:"groups"`
	}
}

// GroupInput creates a group.
type GroupInput struct {
	ID       string   `json:"id,omitempty" maxLength:"64" doc:"Client-generated id (UUIDv7)"`
	Name     string   `json:"name" minLength:"1" maxLength:"64"`
	Position *float64 `json:"position,omitempty" doc:"Default: after the last group"`
}

// GroupPatch renames or moves a group.
type GroupPatch struct {
	Name     *string  `json:"name,omitempty" minLength:"1" maxLength:"64"`
	Position *float64 `json:"position,omitempty"`
}

// PrefValue is a synced preference.
type PrefValue struct {
	Value     any   `json:"value" doc:"A JSON value (see the key list)"`
	UpdatedAt int64 `json:"updatedAt,omitempty" doc:"When it was set (hybrid logical clock, unix ms); a newer value wins per key"`
}

// PrefsOutput lists the synced preferences.
type PrefsOutput struct {
	Body struct {
		Prefs map[string]PrefValue `json:"prefs"`
	}
}

// Synced preference keys and what their values may be. Anything else (the
// AI key, the server address, voices, the device id) stays on its device.
var prefRules = map[string]func(v any) bool{
	"reader.theme":    oneOf("paper", "green", "sepia", "night"),
	"reader.font":     oneOf("serif", "kai", "sans"),
	"reader.spacing":  oneOf("compact", "standard", "loose"),
	"reader.fontSize": func(v any) bool { f, ok := v.(float64); return ok && f >= 10 && f <= 48 && f == float64(int(f)) },
}

func oneOf(vals ...string) func(any) bool {
	return func(v any) bool {
		s, ok := v.(string)
		if !ok {
			return false
		}
		for _, x := range vals {
			if s == x {
				return true
			}
		}
		return false
	}
}

// PrefKeys lists the keys that sync (for docs and tests).
func PrefKeys() []string {
	return []string{"reader.theme", "reader.fontSize", "reader.font", "reader.spacing"}
}

// checkPref validates a key and its JSON value; it returns the value as stored.
func checkPref(key string, v any) (string, bool) {
	rule, ok := prefRules[key]
	if !ok || !rule(v) {
		return "", false
	}
	j, err := json.Marshal(v)
	if err != nil {
		return "", false
	}
	return string(j), true
}

func cleanGroupName(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) > 64 {
		s = string([]rune(s)[:64])
	}
	return s
}

func (h *handlers) groups(ctx context.Context, uid string) (*GroupsOutput, error) {
	gs, err := h.d.Store.Groups(ctx, uid)
	if err != nil {
		return nil, internal(h.d, err)
	}
	ms, err := h.d.Store.Members(ctx, uid)
	if err != nil {
		return nil, internal(h.d, err)
	}
	books := map[string][]string{}
	for _, m := range ms {
		books[m.GroupID] = append(books[m.GroupID], m.BookID)
	}
	out := &GroupsOutput{}
	out.Body.Groups = make([]Group, 0, len(gs))
	for _, g := range gs {
		ids := books[g.ID]
		if ids == nil {
			ids = []string{}
		}
		out.Body.Groups = append(out.Body.Groups, Group{ID: g.ID, Name: g.Name, Position: g.Position, BookIDs: ids,
			CreatedAt: g.CreatedAt, UpdatedAt: g.UpdatedAt, NameAt: g.NameAt, PositionAt: g.PositionAt})
	}
	return out, nil
}

// liveGroup returns the user's group or a 404.
func (h *handlers) liveGroup(ctx context.Context, uid, id string) (*store.Group, error) {
	g, err := h.d.Store.GroupForSync(ctx, uid, id)
	if errors.Is(err, store.ErrNotFound) || (err == nil && g.DeletedAt != 0) {
		return nil, huma.Error404NotFound("分组不存在")
	}
	if err != nil {
		return nil, internal(h.d, err)
	}
	return g, nil
}

func (h *handlers) prefs(ctx context.Context, uid string) (*PrefsOutput, error) {
	ps, err := h.d.Store.Prefs(ctx, uid)
	if err != nil {
		return nil, internal(h.d, err)
	}
	out := &PrefsOutput{}
	out.Body.Prefs = map[string]PrefValue{}
	for _, p := range ps {
		var v any
		if json.Unmarshal([]byte(p.Value), &v) == nil {
			out.Body.Prefs[p.Key] = PrefValue{Value: v, UpdatedAt: p.UpdatedAt}
		}
	}
	return out, nil
}

func (h *handlers) registerShelf(a huma.API) {
	tags := []string{"shelf"}
	huma.Register(a, huma.Operation{OperationID: "listGroups", Method: http.MethodGet, Path: "/api/groups",
		Summary: "Shelf groups", Description: "The caller's 书架分组 in order, each with the ids of its books.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, _ *struct{}) (*GroupsOutput, error) {
			return h.groups(ctx, userFrom(ctx).ID)
		})

	huma.Register(a, huma.Operation{OperationID: "createGroup", Method: http.MethodPost, Path: "/api/groups",
		Summary: "Create a shelf group", Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct{ Body GroupInput }) (*GroupsOutput, error) {
			uid := userFrom(ctx).ID
			name := cleanGroupName(in.Body.Name)
			if name == "" {
				return nil, huma.Error422UnprocessableEntity("分组名不能为空")
			}
			g := &store.Group{ID: in.Body.ID, Name: name}
			if in.Body.Position != nil {
				g.Position = *in.Body.Position
			} else {
				p, err := h.d.Store.NextGroupPosition(ctx, uid)
				if err != nil {
					return nil, internal(h.d, err)
				}
				g.Position = p
			}
			if err := h.d.Store.SaveGroup(ctx, uid, g); err != nil {
				return nil, storeErr(h.d, err, "分组")
			}
			return h.groups(ctx, uid)
		})

	huma.Register(a, huma.Operation{OperationID: "updateGroup", Method: http.MethodPatch, Path: "/api/groups/{id}",
		Summary: "Rename or move a shelf group", Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			ID   string `path:"id"`
			Body GroupPatch
		}) (*GroupsOutput, error) {
			uid := userFrom(ctx).ID
			g, err := h.liveGroup(ctx, uid, in.ID)
			if err != nil {
				return nil, err
			}
			if in.Body.Name != nil {
				if g.Name = cleanGroupName(*in.Body.Name); g.Name == "" {
					return nil, huma.Error422UnprocessableEntity("分组名不能为空")
				}
			}
			if in.Body.Position != nil {
				g.Position = *in.Body.Position
			}
			// Only the field that changed takes a new stamp (store.FillGroupStamps),
			// so a reorder elsewhere is not undone by this rename, or the other way.
			g.UpdatedAt, g.NameAt, g.PositionAt = 0, 0, 0
			if err := h.d.Store.SaveGroup(ctx, uid, g); err != nil {
				return nil, internal(h.d, err)
			}
			return h.groups(ctx, uid)
		})

	huma.Register(a, huma.Operation{OperationID: "deleteGroup", Method: http.MethodDelete, Path: "/api/groups/{id}",
		Summary: "Delete a shelf group", Description: "The books stay on the shelf.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			ID string `path:"id"`
		}) (*GroupsOutput, error) {
			uid := userFrom(ctx).ID
			err := h.d.Store.DeleteGroupAt(ctx, uid, in.ID, 0)
			if errors.Is(err, store.ErrNotFound) {
				return nil, huma.Error404NotFound("分组不存在")
			}
			if err != nil {
				return nil, internal(h.d, err)
			}
			return h.groups(ctx, uid)
		})

	member := func(in bool) func(context.Context, *struct {
		ID     string `path:"id"`
		BookID string `path:"bookId"`
	}) (*GroupsOutput, error) {
		return func(ctx context.Context, p *struct {
			ID     string `path:"id"`
			BookID string `path:"bookId"`
		}) (*GroupsOutput, error) {
			uid := userFrom(ctx).ID
			if _, err := h.liveGroup(ctx, uid, p.ID); err != nil {
				return nil, err
			}
			if _, err := h.loadBook(ctx, p.BookID); err != nil {
				return nil, err
			}
			if _, err := h.d.Store.SetMember(ctx, uid, p.ID, p.BookID, in, 0); err != nil {
				return nil, storeErr(h.d, err, "书")
			}
			return h.groups(ctx, uid)
		}
	}
	huma.Register(a, huma.Operation{OperationID: "addGroupBook", Method: http.MethodPut, Path: "/api/groups/{id}/books/{bookId}",
		Summary: "Put a book in a group", Tags: tags, Security: secUser}, member(true))
	huma.Register(a, huma.Operation{OperationID: "removeGroupBook", Method: http.MethodDelete, Path: "/api/groups/{id}/books/{bookId}",
		Summary: "Take a book out of a group", Tags: tags, Security: secUser}, member(false))

	huma.Register(a, huma.Operation{OperationID: "getPrefs", Method: http.MethodGet, Path: "/api/prefs",
		Summary: "Synced preferences", Description: "Preferences that follow the user across devices: `reader.theme` (paper / green / sepia / night), `reader.fontSize` (px), `reader.font` (serif / kai / sans), `reader.spacing` (compact / standard / loose). Device-local settings are never stored here.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, _ *struct{}) (*PrefsOutput, error) {
			return h.prefs(ctx, userFrom(ctx).ID)
		})

	huma.Register(a, huma.Operation{OperationID: "savePrefs", Method: http.MethodPut, Path: "/api/prefs",
		Summary: "Save synced preferences", Description: "Per key, the newer `updatedAt` wins (default: now). Unknown keys and invalid values are refused with 422 and nothing is saved.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *struct {
			Body struct {
				Prefs map[string]PrefValue `json:"prefs"`
			}
		}) (*PrefsOutput, error) {
			uid := userFrom(ctx).ID
			vals := map[string]string{}
			for k, p := range in.Body.Prefs {
				v, ok := checkPref(k, p.Value)
				if !ok {
					return nil, huma.Error422UnprocessableEntity("不支持同步的设置：" + k)
				}
				vals[k] = v
			}
			for k, v := range vals {
				if _, err := h.d.Store.SavePref(ctx, uid, store.Pref{Key: k, Value: v,
					UpdatedAt: clientTime(in.Body.Prefs[k].UpdatedAt)}); err != nil {
					return nil, internal(h.d, err)
				}
			}
			return h.prefs(ctx, uid)
		})
}
