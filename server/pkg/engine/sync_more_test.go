package engine

import (
	"testing"
	"time"
)

// Shelf groups, preferences, reading time and per-field annotation merges
// travel through the same change log (技术方案 §8).

func TestSyncGroupsAndPrefs(t *testing.T) {
	_, c, _, novel := syncSetup(t)
	cur, _, _ := pull(c, 0)

	// The Web creates a group and puts the novel in it.
	out := c.do("POST", "/api/groups", map[string]any{"name": "  鲁迅  作品 "}, 200)
	groups := list(out, "groups")
	if len(groups) != 1 || groups[0]["name"] != "鲁迅 作品" {
		t.Fatalf("created %v", groups)
	}
	gid := groups[0]["id"].(string)
	c.do("PUT", "/api/groups/"+gid+"/books/"+novel, nil, 200)
	cur2, changes, _ := pull(c, cur)
	if g := find(changes, "group", gid); g == nil || g["group"].(map[string]any)["name"] != "鲁迅 作品" {
		t.Fatalf("group in pull: %v", changes)
	}
	if m := find(changes, "member", gid+"|"+novel); m == nil || m["deleted"] != false {
		t.Fatalf("member in pull: %v", changes)
	}

	// A phone renames it (newer) and takes the book out; an older rename from a third device loses.
	res := push(c,
		map[string]any{"entity": "group", "id": gid, "op": "upsert", "updatedAt": nowMs() + 1000,
			"group": map[string]any{"name": "鲁迅", "position": 2}},
		map[string]any{"entity": "member", "id": gid + "|" + novel, "op": "delete", "updatedAt": nowMs() + 1000,
			"member": map[string]any{"groupId": gid, "bookId": novel}},
		map[string]any{"entity": "group", "id": gid, "op": "upsert", "updatedAt": 1000,
			"group": map[string]any{"name": "旧名", "position": 0}},
		map[string]any{"entity": "member", "id": "x|" + novel, "op": "upsert", "updatedAt": 1000,
			"member": map[string]any{"groupId": "y", "bookId": novel}},
		map[string]any{"entity": "member", "id": gid + "|no-book", "op": "upsert", "updatedAt": nowMs(),
			"member": map[string]any{"groupId": gid, "bookId": "no-book"}},
	)
	want := []string{"applied", "applied", "stale", "invalid", "missing"}
	for i, r := range res {
		if r["status"] != want[i] {
			t.Errorf("push %d: %v, want %s", i, r, want[i])
		}
	}
	groups = list(c.do("GET", "/api/groups", nil, 200), "groups")
	if len(groups) != 1 || groups[0]["name"] != "鲁迅" || len(groups[0]["bookIds"].([]any)) != 0 {
		t.Fatalf("after the phone: %v", groups)
	}

	// A group made on the phone with a book in it; then deleted on the Web: a tombstone.
	push(c,
		map[string]any{"entity": "group", "id": "phone-g", "op": "upsert", "updatedAt": nowMs(),
			"group": map[string]any{"name": "在读", "position": 1, "createdAt": 5}},
		map[string]any{"entity": "member", "id": "phone-g|" + novel, "op": "upsert", "updatedAt": nowMs(),
			"member": map[string]any{"groupId": "phone-g", "bookId": novel}})
	groups = list(c.do("GET", "/api/groups", nil, 200), "groups")
	if len(groups) != 2 || groups[0]["id"] != "phone-g" || groups[0]["bookIds"].([]any)[0] != novel {
		t.Fatalf("ordered by position, with the book: %v", groups)
	}
	c.do("PATCH", "/api/groups/phone-g", map[string]any{"name": "正在读", "position": 9}, 200)
	c.do("DELETE", "/api/groups/"+gid, nil, 200)
	_, changes, _ = pull(c, cur2)
	if g := find(changes, "group", gid); g == nil || g["deleted"] != true {
		t.Fatalf("deleted group is a tombstone: %v", g)
	}
	if g := find(changes, "group", "phone-g"); g == nil || g["group"].(map[string]any)["name"] != "正在读" {
		t.Fatalf("renamed: %v", g)
	}
	c.do("DELETE", "/api/groups/"+gid, nil, 404)

	// Preferences: allowed keys sync, per key; anything device-local is refused.
	out = c.do("PUT", "/api/prefs", map[string]any{"prefs": map[string]any{
		"reader.fontSize": map[string]any{"value": 22, "updatedAt": 1000},
		"reader.theme":    map[string]any{"value": "sepia"},
	}}, 200)
	prefs := out["prefs"].(map[string]any)
	if prefs["reader.fontSize"].(map[string]any)["value"] != float64(22) || prefs["reader.theme"] == nil {
		t.Fatalf("prefs %v", prefs)
	}
	c.do("PUT", "/api/prefs", map[string]any{"prefs": map[string]any{"ai.apiKey": map[string]any{"value": "sk-1"}}}, 422)
	c.do("PUT", "/api/prefs", map[string]any{"prefs": map[string]any{"reader.theme": map[string]any{"value": "pink"}}}, 422)
	res = push(c,
		map[string]any{"entity": "pref", "id": "reader.fontSize", "op": "upsert", "updatedAt": 900, "pref": map[string]any{"value": 16}},
		map[string]any{"entity": "pref", "id": "reader.font", "op": "upsert", "updatedAt": 900, "pref": map[string]any{"value": "kai"}},
		map[string]any{"entity": "pref", "id": "server.url", "op": "upsert", "updatedAt": 900, "pref": map[string]any{"value": "http://x"}},
	)
	if res[0]["status"] != "stale" || res[1]["status"] != "applied" || res[2]["status"] != "invalid" {
		t.Fatalf("pref pushes: %v", res)
	}
	_, changes, _ = pull(c, cur2)
	if p := find(changes, "pref", "reader.font"); p == nil || p["pref"].(map[string]any)["value"] != "kai" {
		t.Fatalf("pref in pull: %v", p)
	}
	if find(changes, "pref", "server.url") != nil {
		t.Fatal("a device-local setting reached the change log")
	}
}

func TestSyncReadingTimeAddsUp(t *testing.T) {
	_, c, _, novel := syncSetup(t)
	cur, _, _ := pull(c, 0)
	day := "2026-12-13"
	// The browser reads 120 s (two REST saves), the phone 300 s (its own total, pushed twice).
	for i := 0; i < 2; i++ {
		c.do("PUT", "/api/books/"+novel+"/progress", map[string]any{"locator": "epubcfi(/6/2)", "percent": 0.1,
			"deviceId": "web-1", "readSeconds": 60, "day": day}, 200)
	}
	reading := func(secs int) map[string]any {
		return map[string]any{"entity": "reading", "id": novel, "op": "upsert", "updatedAt": nowMs(),
			"reading": map[string]any{"bookId": novel, "day": day, "seconds": secs}}
	}
	for i := 0; i < 2; i++ {
		if r := push(c, reading(300)); r[0]["status"] != "applied" {
			t.Fatalf("reading push: %v", r[0])
		}
	}
	push(c, reading(200)) // an older, smaller total changes nothing
	stats := c.do("GET", "/api/stats?day="+day, nil, 200)
	if stats["todaySeconds"] != float64(420) || stats["todayMinutes"] != float64(7) {
		t.Fatalf("stats add devices up once: %v", stats)
	}
	_, changes, _ := pull(c, cur)
	phone := find(changes, "reading", novel+"|"+day+"|phone")
	web := find(changes, "reading", novel+"|"+day+"|web-1")
	if phone == nil || web == nil {
		t.Fatalf("reading rows in pull: %v", changes)
	}
	if r := phone["reading"].(map[string]any); r["seconds"] != float64(300) || r["deviceId"] != "phone" {
		t.Fatalf("phone row %v", r)
	}
	if r := web["reading"].(map[string]any); r["seconds"] != float64(120) {
		t.Fatalf("web row %v", r)
	}
	// Without a device id a reading push is refused (it could not be told apart).
	res := list(c.do("POST", "/api/sync/push", map[string]any{"changes": []any{reading(10)}}, 200), "results")
	if res[0]["status"] != "invalid" {
		t.Fatalf("no device: %v", res[0])
	}
}

func TestSyncHighlightColourVsText(t *testing.T) {
	_, c, _, novel := syncSetup(t)
	loc := "epubcfi(/6/4!/4,/1:0,/1:2)"
	push(c, map[string]any{"entity": "annotation", "id": "h-1", "op": "upsert", "updatedAt": 1000,
		"annotation": map[string]any{"bookId": novel, "locator": loc, "quote": "正文", "body": "原文", "color": "teal"}})
	// The Web edits the text (server copy now at 3000) ...
	c.do("PATCH", "/api/annotations/h-1", map[string]any{"body": "网页改的", "updatedAt": 3000}, 200)
	// ... while the phone, synced at 1000, only changed the colour at 2000.
	res := push(c, map[string]any{"entity": "annotation", "id": "h-1", "op": "upsert", "updatedAt": 2000, "base": 1000,
		"annotation": map[string]any{"bookId": novel, "locator": loc, "quote": "正文", "body": "原文", "color": "rose",
			"textAt": 1000, "colorAt": 2000}})
	if res[0]["status"] != "merged" || res[0]["conflictId"] != nil || res[0]["updatedAt"].(float64) <= 3000 {
		t.Fatalf("colour vs text: %v", res[0])
	}
	notes := list(c.do("GET", "/api/books/"+novel+"/annotations", nil, 200), "annotations")
	if len(notes) != 1 || notes[0]["body"] != "网页改的" || notes[0]["color"] != "rose" {
		t.Fatalf("merged, no copy: %v", notes)
	}
	// The phone retries: nothing changes.
	again := push(c, map[string]any{"entity": "annotation", "id": "h-1", "op": "upsert", "updatedAt": 2000, "base": 1000,
		"annotation": map[string]any{"bookId": novel, "locator": loc, "quote": "正文", "body": "原文", "color": "rose",
			"textAt": 1000, "colorAt": 2000}})
	if again[0]["status"] != "stale" {
		t.Fatalf("retry: %v", again[0])
	}
	// A colour change on the Web and a text change on an older client (no stamps) merge too.
	c.do("PATCH", "/api/annotations/h-1", map[string]any{"color": "blue"}, 200)
	cur := notes[0]["updatedAt"].(float64)
	res = push(c, map[string]any{"entity": "annotation", "id": "h-1", "op": "upsert", "updatedAt": nowMs() + 1000,
		"base":       int64(res[0]["updatedAt"].(float64)),
		"annotation": map[string]any{"bookId": novel, "locator": loc, "quote": "正文", "body": "手机改的", "color": "rose"}})
	if res[0]["conflictId"] != nil {
		t.Fatalf("no copy when only one side changed the text: %v (was %v)", res[0], cur)
	}
	notes = list(c.do("GET", "/api/books/"+novel+"/annotations", nil, 200), "annotations")
	if len(notes) != 1 || notes[0]["body"] != "手机改的" {
		t.Fatalf("text from the phone: %v", notes)
	}
}

// A rename on one device and a reorder on another both survive (技术方案
// §8.3): the name and the position merge by their own stamps, whether the
// edits come as pushes or through the Web's REST calls.
func TestSyncGroupRenameVsReorder(t *testing.T) {
	_, c, _, _ := syncSetup(t)
	group := func() map[string]any {
		gs := list(c.do("GET", "/api/groups", nil, 200), "groups")
		if len(gs) != 1 {
			t.Fatalf("groups %v", gs)
		}
		return gs[0]
	}
	push(c, map[string]any{"entity": "group", "id": "g-1", "op": "upsert", "updatedAt": 1000,
		"group": map[string]any{"name": "在读", "position": 1, "createdAt": 1000}})

	// Phone A renames at 3000; phone B, synced at 1000, moved it at 2000 and pushes later.
	res := push(c, map[string]any{"entity": "group", "id": "g-1", "op": "upsert", "updatedAt": 3000, "base": 1000,
		"group": map[string]any{"name": "正在读", "position": 1, "nameAt": 3000, "positionAt": 1000}})
	if res[0]["status"] != "applied" {
		t.Fatalf("rename: %v", res[0])
	}
	res = push(c, map[string]any{"entity": "group", "id": "g-1", "op": "upsert", "updatedAt": 2000, "base": 1000,
		"group": map[string]any{"name": "在读", "position": 7, "nameAt": 1000, "positionAt": 2000}})
	if res[0]["status"] != "merged" || res[0]["updatedAt"].(float64) <= 3000 {
		t.Fatalf("reorder after rename: %v", res[0])
	}
	if g := group(); g["name"] != "正在读" || g["position"] != float64(7) || g["nameAt"] != float64(3000) ||
		g["positionAt"] != float64(2000) {
		t.Fatalf("merged group: %v", g)
	}
	_, changes, _ := pull(c, 0)
	pg := find(changes, "group", "g-1")["group"].(map[string]any)
	if pg["name"] != "正在读" || pg["position"] != float64(7) || pg["nameAt"] != float64(3000) {
		t.Fatalf("pulled merge: %v", pg)
	}
	// B retries: nothing changes.
	if r := push(c, map[string]any{"entity": "group", "id": "g-1", "op": "upsert", "updatedAt": 2000, "base": 1000,
		"group": map[string]any{"name": "在读", "position": 7, "nameAt": 1000, "positionAt": 2000}}); r[0]["status"] != "stale" {
		t.Fatalf("retry: %v", r[0])
	}

	// The Web renames (REST) while a phone that last saw the old name moves the group:
	// the phone's push carries the name it had, stamped before the Web's rename.
	before := group()
	c.do("PATCH", "/api/groups/g-1", map[string]any{"name": "网页改名"}, 200)
	g := group()
	if g["positionAt"] != before["positionAt"] || g["nameAt"].(float64) <= before["nameAt"].(float64) {
		t.Fatalf("a REST rename stamps only the name: %v -> %v", before, g)
	}
	res = push(c, map[string]any{"entity": "group", "id": "g-1", "op": "upsert", "updatedAt": nowMs() + 5000,
		"base": int64(before["updatedAt"].(float64)),
		"group": map[string]any{"name": "正在读", "position": 3, "nameAt": int64(before["nameAt"].(float64)),
			"positionAt": nowMs() + 5000}})
	if res[0]["status"] != "merged" {
		t.Fatalf("phone reorder after the Web rename: %v", res[0])
	}
	if g := group(); g["name"] != "网页改名" || g["position"] != float64(3) {
		t.Fatalf("Web rename + phone reorder: %v", g)
	}
	// And the other way round: a Web move keeps a phone's newer rename.
	c.do("PATCH", "/api/groups/g-1", map[string]any{"position": 0.5}, 200)
	if g := group(); g["name"] != "网页改名" || g["position"] != 0.5 {
		t.Fatalf("Web move: %v", g)
	}
}

func nowMs() int64 { return time.Now().UnixMilli() }
