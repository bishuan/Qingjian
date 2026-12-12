package engine

import (
	"bufio"
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/bishuan/Qingjian/server/internal/store"
)

// syncSetup starts a server with the sample library and returns a signed-in
// client, its bearer token and the novel's id.
func syncSetup(t *testing.T) (*Engine, *client, string, string) {
	t.Helper()
	e, srv := startEngine(t, nil)
	c := newClient(t, srv)
	out := c.do("POST", "/api/setup", map[string]string{"name": "admin", "password": "password123"}, 200)
	token, _ := out["token"].(string)
	if token == "" {
		out = c.do("POST", "/api/auth/login", map[string]string{"name": "admin", "password": "password123"}, 200)
		token = out["token"].(string)
	}
	lib := t.TempDir()
	makeLibrary(t, lib)
	c.do("POST", "/api/libraries", map[string]string{"path": lib, "name": "示例"}, 201)
	var books map[string]map[string]any
	for i := 0; i < 100; i++ {
		if books = c.shelf(); len(books) == 3 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	return e, c, token, books["示例小说"]["id"].(string)
}

func pull(c *client, since int64) (int64, []map[string]any, map[string]any) {
	out := c.do("GET", fmt.Sprintf("/api/sync/pull?since=%d", since), nil, 200)
	return int64(out["cursor"].(float64)), list(out, "changes"), out
}

func push(c *client, changes ...map[string]any) []map[string]any {
	return list(c.do("POST", "/api/sync/push", map[string]any{"deviceId": "phone", "changes": changes}, 200), "results")
}

func find(changes []map[string]any, entity, id string) map[string]any {
	for _, ch := range changes {
		if ch["entity"] == entity && ch["id"] == id {
			return ch
		}
	}
	return nil
}

func TestSyncPullPush(t *testing.T) {
	_, c, _, novel := syncSetup(t)
	cur, changes, _ := pull(c, 0)
	if cur == 0 || len(changes) < 3 || find(changes, "book", novel) == nil {
		t.Fatalf("first pull: cursor %d, %d changes", cur, len(changes))
	}

	// Another device writes through the REST API: the pull after the cursor has exactly that.
	c.do("PUT", "/api/books/"+novel+"/progress", map[string]any{"locator": "epubcfi(/6/2)", "percent": 0.3, "updatedAt": 1000}, 200)
	cur2, changes, _ := pull(c, cur)
	if len(changes) != 1 || changes[0]["entity"] != "progress" || changes[0]["id"] != novel || cur2 <= cur {
		t.Fatalf("pull after progress: %v", changes)
	}
	if p := changes[0]["progress"].(map[string]any); p["percent"] != 0.3 {
		t.Fatalf("progress %v", p)
	}
	if _, changes, _ := pull(c, cur2); len(changes) != 0 {
		t.Fatalf("nothing new: %v", changes)
	}

	// Push: a newer position applies, an older one is stale.
	res := push(c,
		map[string]any{"entity": "progress", "id": novel, "op": "upsert", "updatedAt": 2000,
			"progress": map[string]any{"locator": "epubcfi(/6/4)", "percent": 0.5}},
		map[string]any{"entity": "annotation", "id": "a-1", "op": "upsert", "updatedAt": 2000,
			"annotation": map[string]any{"bookId": novel, "locator": "epubcfi(/6/4!/4,/1:0,/1:2)", "quote": "正文", "body": "想法"}},
		map[string]any{"entity": "idea", "id": "i-1", "op": "upsert", "updatedAt": 2000,
			"idea": map[string]any{"body": "灵感", "bookId": "no-such-book"}},
		map[string]any{"entity": "bookmark", "id": "b-1", "op": "upsert", "updatedAt": 2000,
			"bookmark": map[string]any{"bookId": novel, "locator": "epubcfi(/6/4)", "label": "书签", "chapter": "第一章", "percent": 0.5}},
		map[string]any{"entity": "annotation", "id": "a-x", "op": "upsert", "updatedAt": 2000,
			"annotation": map[string]any{"bookId": "no-such-book", "locator": "x"}},
	)
	want := []string{"applied", "applied", "applied", "applied", "missing"}
	for i, r := range res {
		if r["status"] != want[i] {
			t.Errorf("push %d (%s): %v, want %s", i, r["entity"], r, want[i])
		}
	}
	res = push(c, map[string]any{"entity": "progress", "id": novel, "op": "upsert", "updatedAt": 1500,
		"progress": map[string]any{"locator": "epubcfi(/6/2)", "percent": 0.2}})
	if res[0]["status"] != "stale" || res[0]["updatedAt"] != float64(2000) {
		t.Fatalf("older position: %v", res[0])
	}
	_, changes, _ = pull(c, cur2)
	if len(changes) != 4 {
		t.Fatalf("pushed records come back in the pull: %d", len(changes))
	}
	if bm := find(changes, "bookmark", "b-1")["bookmark"].(map[string]any); bm["chapter"] != "第一章" {
		t.Fatalf("bookmark %v", bm)
	}
	if i := find(changes, "idea", "i-1")["idea"].(map[string]any); i["bookId"] != nil {
		t.Fatalf("an unknown source book is dropped: %v", i)
	}
}

func TestSyncConflictKeepsBothTexts(t *testing.T) {
	_, c, _, novel := syncSetup(t)
	ann := func(body string) map[string]any {
		return map[string]any{"bookId": novel, "locator": "epubcfi(/6/4!/4,/1:0,/1:2)", "quote": "正文", "body": body}
	}
	push(c, map[string]any{"entity": "annotation", "id": "n-1", "op": "upsert", "updatedAt": 1000, "annotation": ann("原文")})
	// The Web edits the note (server copy now 3000) ...
	c.do("POST", "/api/books/"+novel+"/annotations", map[string]any{"id": "n-1", "locator": "epubcfi(/6/4!/4,/1:0,/1:2)",
		"quote": "正文", "body": "网页改的", "updatedAt": 3000}, 200)
	// ... while the phone, last synced at 1000, edited it offline at 2000: older, so the Web's text wins
	// and the phone's text is kept as a conflict copy.
	res := push(c, map[string]any{"entity": "annotation", "id": "n-1", "op": "upsert", "updatedAt": 2000, "base": 1000,
		"annotation": ann("手机改的")})
	if res[0]["status"] != "conflict" || res[0]["conflictId"] == nil {
		t.Fatalf("conflict: %v", res[0])
	}
	copyID := res[0]["conflictId"].(string)
	// A retried push makes no second copy.
	again := push(c, map[string]any{"entity": "annotation", "id": "n-1", "op": "upsert", "updatedAt": 2000, "base": 1000,
		"annotation": ann("手机改的")})
	if again[0]["conflictId"] != copyID {
		t.Fatalf("retry made another copy: %v", again[0])
	}
	notes := list(c.do("GET", "/api/books/"+novel+"/annotations", nil, 200), "annotations")
	bodies := map[string]string{}
	for _, n := range notes {
		bodies[n["id"].(string)] = n["body"].(string)
	}
	if len(notes) != 2 || bodies["n-1"] != "网页改的" || bodies[copyID] != "手机改的" {
		t.Fatalf("both texts kept: %v", bodies)
	}
	for _, n := range notes {
		if n["id"] == copyID && !strings.Contains(fmt.Sprint(n["tags"]), "冲突副本") {
			t.Fatalf("copy is tagged: %v", n)
		}
	}

	// Ideas: the phone's newer text wins, the server's older text becomes the copy.
	push(c, map[string]any{"entity": "idea", "id": "i-1", "op": "upsert", "updatedAt": 1000, "idea": map[string]any{"body": "v1"}})
	c.do("POST", "/api/ideas", map[string]any{"id": "i-1", "body": "server v2", "updatedAt": 2000}, 200)
	res = push(c, map[string]any{"entity": "idea", "id": "i-1", "op": "upsert", "updatedAt": 3000, "base": 1000,
		"idea": map[string]any{"body": "phone v2"}})
	if res[0]["status"] != "conflict" {
		t.Fatalf("idea conflict: %v", res[0])
	}
	ideas := list(c.do("GET", "/api/ideas", nil, 200), "ideas")
	got := map[string]bool{}
	for _, i := range ideas {
		got[i["body"].(string)] = true
	}
	if !got["phone v2"] || !got["【冲突副本】server v2"] {
		t.Fatalf("ideas %v", got)
	}
}

func TestSyncTombstones(t *testing.T) {
	e, c, _, novel := syncSetup(t)
	ann := map[string]any{"bookId": novel, "locator": "epubcfi(/6/4!/4,/1:0,/1:2)", "body": "x"}
	push(c, map[string]any{"entity": "annotation", "id": "d-1", "op": "upsert", "updatedAt": 1000, "annotation": ann})
	cur, _, _ := pull(c, 0)

	// A delete older than an edit loses: the edit survives.
	c.do("POST", "/api/books/"+novel+"/annotations", map[string]any{"id": "d-1", "locator": "epubcfi(/6/4!/4,/1:0,/1:2)",
		"body": "edited", "updatedAt": 3000}, 200)
	if r := push(c, map[string]any{"entity": "annotation", "id": "d-1", "op": "delete", "updatedAt": 2000}); r[0]["status"] != "stale" {
		t.Fatalf("delete before the edit: %v", r[0])
	}
	// A newer delete wins and is pulled as a tombstone.
	if r := push(c, map[string]any{"entity": "annotation", "id": "d-1", "op": "delete", "updatedAt": 4000}); r[0]["status"] != "applied" {
		t.Fatalf("delete: %v", r[0])
	}
	_, changes, _ := pull(c, cur)
	if ch := find(changes, "annotation", "d-1"); ch == nil || ch["deleted"] != true || ch["updatedAt"] != float64(4000) {
		t.Fatalf("tombstone: %v", changes)
	}
	// An edit older than the delete stays deleted; a newer one revives it.
	if r := push(c, map[string]any{"entity": "annotation", "id": "d-1", "op": "upsert", "updatedAt": 3500, "annotation": ann}); r[0]["status"] != "stale" {
		t.Fatalf("edit before delete: %v", r[0])
	}
	if r := push(c, map[string]any{"entity": "annotation", "id": "d-1", "op": "upsert", "updatedAt": 5000, "annotation": ann}); r[0]["status"] != "applied" {
		t.Fatalf("edit after delete: %v", r[0])
	}
	push(c, map[string]any{"entity": "annotation", "id": "d-1", "op": "delete", "updatedAt": 6000})

	// Purge after 90 days: the tombstone and its change are gone, and a cursor
	// from before the purge gets a reset (full pull) instead of missing the delete.
	ctx := context.Background()
	if err := e.store.PurgeTombstones(ctx, 6000+1); err != nil {
		t.Fatal(err)
	}
	if _, err := e.store.AnnotationForSync(ctx, mustUserID(t, e), "d-1"); err == nil {
		t.Fatal("tombstone not purged")
	}
	_, changes, out := pull(c, cur)
	if out["reset"] != true || find(changes, "annotation", "d-1") != nil {
		t.Fatalf("pull from before the purge: reset=%v", out["reset"])
	}
	// A full pull in pages of one ends (later pages say full=true) and its
	// last cursor is current.
	var latest int64
	for page, since := 0, int64(0); ; page++ {
		out := c.do("GET", fmt.Sprintf("/api/sync/pull?since=%d&limit=1&full=%v", since, since > 0), nil, 200)
		if out["reset"] == true {
			t.Fatal("a page of a full pull was reset")
		}
		since = int64(out["cursor"].(float64))
		if out["more"] != true {
			latest = since
			break
		}
		if page > 50 {
			t.Fatal("full pull does not end")
		}
	}
	if _, _, out := pull(c, latest); out["reset"] == true {
		t.Fatal("a current cursor is not reset")
	}
	if store.TombstoneTTL != 90*24*3600*1000 {
		t.Fatal("tombstones live 90 days")
	}
}

func mustUserID(t *testing.T, e *Engine) string {
	t.Helper()
	u, err := e.store.UserByName(context.Background(), "admin")
	if err != nil {
		t.Fatal(err)
	}
	return u.ID
}

// stream opens the event stream and returns its events on a channel.
type sseEvent struct{ id, event, data string }

func openStream(t *testing.T, base, token string, header map[string]string) (int, http.Header, <-chan sseEvent, func()) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, "GET", base+"/api/sync/events", nil)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	for k, v := range header {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req) //nolint:bodyclose // the returned func closes it
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	ch := make(chan sseEvent, 16)
	go func() {
		defer close(ch)
		sc := bufio.NewScanner(res.Body)
		var ev sseEvent
		for sc.Scan() {
			line := sc.Text()
			switch {
			case line == "":
				if ev.event != "" || ev.data != "" {
					ch <- ev
				}
				ev = sseEvent{}
			case strings.HasPrefix(line, ":"):
				ch <- sseEvent{event: "comment", data: line}
			case strings.HasPrefix(line, "id: "):
				ev.id = line[4:]
			case strings.HasPrefix(line, "event: "):
				ev.event = line[7:]
			case strings.HasPrefix(line, "data: "):
				ev.data = line[6:]
			}
		}
	}()
	return res.StatusCode, res.Header, ch, func() { cancel(); _ = res.Body.Close() }
}

func next(t *testing.T, ch <-chan sseEvent, skipComments bool) sseEvent {
	t.Helper()
	for {
		select {
		case ev, ok := <-ch:
			if !ok {
				t.Fatal("stream closed")
			}
			if skipComments && ev.event == "comment" {
				continue
			}
			return ev
		case <-time.After(3 * time.Second):
			t.Fatal("no event within 3s")
		}
	}
}

func TestSyncEvents(t *testing.T) {
	sseHeartbeat = 150 * time.Millisecond
	defer func() { sseHeartbeat = 0 }()
	e, c, token, novel := syncSetup(t)

	// Not signed in: 401, no stream.
	code, _, _, closeAnon := openStream(t, c.base, "", nil)
	if code != http.StatusUnauthorized {
		t.Fatalf("anonymous stream: %d", code)
	}
	closeAnon()

	// Two connections of one user (phone and browser), both with proxy-friendly headers.
	code, hdr, a, closeA := openStream(t, c.base, token, nil)
	defer closeA()
	if code != 200 || !strings.HasPrefix(hdr.Get("Content-Type"), "text/event-stream") ||
		hdr.Get("X-Accel-Buffering") != "no" || !strings.Contains(hdr.Get("Cache-Control"), "no-cache") {
		t.Fatalf("stream headers: %d %v", code, hdr)
	}
	_, _, b, closeB := openStream(t, c.base, token, nil)
	defer closeB()
	hello := next(t, a, true)
	if hello.event != "hello" || hello.id == "" {
		t.Fatalf("hello: %+v", hello)
	}
	next(t, b, true)
	for i := 0; i < 100 && e.hubCount(mustUserID(t, e)) < 2; i++ {
		time.Sleep(10 * time.Millisecond)
	}

	c.do("PUT", "/api/books/"+novel+"/progress", map[string]any{"locator": "epubcfi(/6/2)", "percent": 0.4}, 200)
	ea, eb := next(t, a, true), next(t, b, true)
	if ea.event != "changed" || eb.event != "changed" || ea.id == hello.id || !strings.Contains(ea.data, `"cursor":`+ea.id) {
		t.Fatalf("changed: %+v %+v", ea, eb)
	}

	// Heartbeat comments keep idle proxies from closing the stream.
	if ev := next(t, a, false); ev.event != "comment" || ev.data != ": ping" {
		t.Fatalf("heartbeat: %+v", ev)
	}

	// Reconnect with Last-Event-ID after missing a change: told at once.
	closeB()
	c.do("POST", "/api/ideas", map[string]any{"body": "断线时写的"}, 200)
	_, _, b2, closeB2 := openStream(t, c.base, token, map[string]string{"Last-Event-ID": ea.id})
	defer closeB2()
	if ev := next(t, b2, true); ev.event != "changed" || ev.id <= ea.id {
		t.Fatalf("reconnect: %+v", ev)
	}
	// Up to date: just hello.
	cur, _, _ := pull(c, 0)
	_, _, b3, closeB3 := openStream(t, c.base, token, map[string]string{"Last-Event-ID": fmt.Sprint(cur)})
	defer closeB3()
	if ev := next(t, b3, true); ev.event != "hello" {
		t.Fatalf("up to date reconnect: %+v", ev)
	}

	// Signing out ends the stream at the next heartbeat.
	c.do("POST", "/api/auth/logout", nil, 204)
	deadline := time.After(3 * time.Second)
	for {
		select {
		case _, ok := <-a:
			if !ok {
				return
			}
		case <-deadline:
			t.Fatal("stream outlived the session")
		}
	}
}
