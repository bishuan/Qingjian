// Package syncclient is the Go client of the sync protocol (技术方案 §8):
// GET /api/sync/pull, POST /api/sync/push, GET /api/sync/events, plus the
// sign-in and book-matching calls a syncing device needs. The types are the
// server's own (package api), so the client never drifts from the protocol.
//
// The desktop app uses it twice: against a remote Qingjian server, and
// in-process (InProcess) against its own embedded engine, which speaks the
// same protocol over its local library (see Replicate).
package syncclient

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/api"
)

// Protocol types, shared with the server.
type (
	Change     = api.SyncChange
	PushItem   = api.SyncPushItem
	PushResult = api.SyncPushResult
	User       = api.User
)

// Page is one answer of a pull.
type Page struct {
	Cursor  int64    `json:"cursor"`
	More    bool     `json:"more"`
	Reset   bool     `json:"reset"`
	Changes []Change `json:"changes"`
}

// PushReply is the answer of a push, results in input order.
type PushReply struct {
	Results []PushResult `json:"results"`
	Cursor  int64        `json:"cursor"`
}

// PushMax is the most changes one push may carry.
const PushMax = 500

// ErrUnauthorized: the server answered 401 (signed out or session expired).
var ErrUnauthorized = errors.New("syncclient: unauthorized")

// ErrNoSyncAPI: the server is older than the sync API (404 on pull).
var ErrNoSyncAPI = errors.New("syncclient: the server has no sync API")

// HTTPError is any other non-2xx answer.
type HTTPError struct {
	Status int
	Detail string
}

func (e *HTTPError) Error() string {
	if e.Detail != "" {
		return fmt.Sprintf("HTTP %d: %s", e.Status, e.Detail)
	}
	return fmt.Sprintf("HTTP %d", e.Status)
}

// Client talks to one server as one user.
type Client struct {
	// Base is the server's address, e.g. https://reader.example.com (no trailing slash).
	Base string
	// Token is the bearer session token ("" before Login).
	Token string
	// HTTP defaults to http.DefaultClient.
	HTTP      *http.Client
	UserAgent string
}

// NormalizeBase checks and cleans a server address the user typed: http(s)
// only, no query or fragment, no trailing slash; "host:port" gets http://.
func NormalizeBase(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", errors.New("syncclient: empty server address")
	}
	if !strings.Contains(s, "://") {
		s = "http://" + s
	}
	u, err := url.Parse(s)
	if err != nil {
		return "", fmt.Errorf("syncclient: server address: %w", err)
	}
	if (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return "", fmt.Errorf("syncclient: server address must be http(s)://host[:port][/path]: %q", raw)
	}
	u.RawQuery, u.Fragment = "", ""
	return strings.TrimRight(u.String(), "/"), nil
}

func (c *Client) http() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return http.DefaultClient
}

func (c *Client) request(ctx context.Context, method, path string, body any) (*http.Request, error) {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.Base+path, rd)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Accept", "application/json")
	if c.Token != "" {
		req.Header.Set("Authorization", "Bearer "+c.Token)
	}
	if c.UserAgent != "" {
		req.Header.Set("User-Agent", c.UserAgent)
	}
	return req, nil
}

func (c *Client) do(ctx context.Context, method, path string, body, out any) error {
	req, err := c.request(ctx, method, path, body)
	if err != nil {
		return err
	}
	res, err := c.http().Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode == http.StatusUnauthorized {
		return ErrUnauthorized
	}
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return httpError(res)
	}
	if out == nil {
		_, _ = io.Copy(io.Discard, res.Body)
		return nil
	}
	return json.NewDecoder(res.Body).Decode(out)
}

func httpError(res *http.Response) error {
	var p struct {
		Title  string `json:"title"`
		Detail string `json:"detail"`
	}
	b, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
	if json.Unmarshal(b, &p) == nil && (p.Detail != "" || p.Title != "") {
		if p.Detail == "" {
			p.Detail = p.Title
		}
		return &HTTPError{Status: res.StatusCode, Detail: p.Detail}
	}
	return &HTTPError{Status: res.StatusCode, Detail: strings.TrimSpace(string(b))}
}

// ServerInfo answers GET /api/setup.
type ServerInfo struct {
	Version    string `json:"version"`
	NeedsSetup bool   `json:"needsSetup"`
	MultiUser  bool   `json:"multiUser"`
}

// Probe reads the server's version (and whether it is a Qingjian server at all).
func (c *Client) Probe(ctx context.Context) (*ServerInfo, error) {
	var out ServerInfo
	if err := c.do(ctx, http.MethodGet, "/api/setup", nil, &out); err != nil {
		return nil, err
	}
	return &out, nil
}

// Login signs in and keeps the session token in c.Token.
func (c *Client) Login(ctx context.Context, name, password string) (*User, error) {
	var out struct {
		User  User   `json:"user"`
		Token string `json:"token"`
	}
	body := map[string]string{"name": name, "password": password}
	req, err := c.request(ctx, http.MethodPost, "/api/auth/login", body)
	if err != nil {
		return nil, err
	}
	req.Header.Del("Authorization")
	res, err := c.http().Do(req)
	if err != nil {
		return nil, err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return nil, httpError(res) // 401 here is a wrong password, not an expired session
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		return nil, err
	}
	if out.Token == "" {
		return nil, errors.New("syncclient: the server returned no session token")
	}
	c.Token = out.Token
	return &out.User, nil
}

// Me is the signed-in user.
func (c *Client) Me(ctx context.Context) (*User, error) {
	var out struct {
		User User `json:"user"`
	}
	if err := c.do(ctx, http.MethodGet, "/api/auth/me", nil, &out); err != nil {
		return nil, err
	}
	return &out.User, nil
}

// Logout ends the session on the server.
func (c *Client) Logout(ctx context.Context) error {
	return c.do(ctx, http.MethodPost, "/api/auth/logout", nil, nil)
}

// Pull returns the changes after since; full marks a further page of a full pull.
func (c *Client) Pull(ctx context.Context, since int64, full bool) (*Page, error) {
	q := url.Values{"since": {strconv.FormatInt(since, 10)}, "limit": {"500"}}
	if full {
		q.Set("full", "true")
	}
	var out Page
	err := c.do(ctx, http.MethodGet, "/api/sync/pull?"+q.Encode(), nil, &out)
	var he *HTTPError
	if errors.As(err, &he) && (he.Status == http.StatusNotFound || he.Status == http.StatusMethodNotAllowed) {
		return nil, ErrNoSyncAPI
	}
	if err != nil {
		return nil, err
	}
	return &out, nil
}

// Push applies local changes (at most PushMax).
func (c *Client) Push(ctx context.Context, deviceID string, items []PushItem) (*PushReply, error) {
	body := struct {
		DeviceID string     `json:"deviceId,omitempty"`
		Changes  []PushItem `json:"changes"`
	}{deviceID, items}
	var out PushReply
	if err := c.do(ctx, http.MethodPost, "/api/sync/push", body, &out); err != nil {
		return nil, err
	}
	if len(out.Results) != len(items) {
		return nil, fmt.Errorf("syncclient: push answered %d results for %d changes", len(out.Results), len(items))
	}
	return &out, nil
}

// Match finds the server's books by content hash: hash → book id. A server
// without the match endpoint matches nothing.
func (c *Client) Match(ctx context.Context, hashes []string) (map[string]string, error) {
	out := map[string]string{}
	for i := 0; i < len(hashes); i += 500 {
		batch := hashes[i:min(i+500, len(hashes))]
		var res struct {
			Matches []struct {
				Hash   string `json:"hash"`
				BookID string `json:"bookId"`
			} `json:"matches"`
		}
		err := c.do(ctx, http.MethodPost, "/api/books/match", map[string][]string{"hashes": batch}, &res)
		var he *HTTPError
		if errors.As(err, &he) && (he.Status == http.StatusNotFound || he.Status == http.StatusMethodNotAllowed) {
			return out, nil
		}
		if err != nil {
			return nil, err
		}
		for _, m := range res.Matches {
			out[strings.ToLower(m.Hash)] = m.BookID
		}
	}
	return out, nil
}

// Event is one notification of the event stream.
type Event struct {
	// Type is "hello" (on connect) or "changed".
	Type   string
	Cursor int64
}

// Events opens GET /api/sync/events and calls on for every event until the
// stream ends or ctx is done. It returns ErrUnauthorized on 401 and nil when
// the server closed the stream; the caller reconnects.
func (c *Client) Events(ctx context.Context, since int64, on func(Event)) error {
	path := "/api/sync/events"
	if since > 0 {
		path += "?since=" + strconv.FormatInt(since, 10)
	}
	req, err := c.request(ctx, http.MethodGet, path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "text/event-stream")
	res, err := c.http().Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode == http.StatusUnauthorized {
		return ErrUnauthorized
	}
	if res.StatusCode != http.StatusOK {
		return httpError(res)
	}
	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 0, 4096), 1<<20)
	var event, data string
	for sc.Scan() {
		line := sc.Text()
		switch {
		case line == "":
			if event != "" || data != "" {
				ev := Event{Type: event}
				if ev.Type == "" {
					ev.Type = "message"
				}
				var d struct {
					Cursor int64 `json:"cursor"`
				}
				if json.Unmarshal([]byte(data), &d) == nil {
					ev.Cursor = d.Cursor
				}
				on(ev)
			}
			event, data = "", ""
		case strings.HasPrefix(line, ":"):
			// comment (heartbeat)
		case strings.HasPrefix(line, "event:"):
			event = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		case strings.HasPrefix(line, "data:"):
			data += strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		}
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return sc.Err()
}

// InProcess is an http.Client that serves every request with h directly,
// without a network (the desktop app's own engine). Streaming responses are
// not supported.
func InProcess(h http.Handler) *http.Client {
	return &http.Client{Transport: handlerTransport{h}}
}

type handlerTransport struct{ h http.Handler }

func (t handlerTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	rec := httptest.NewRecorder()
	t.h.ServeHTTP(rec, r)
	res := rec.Result()
	res.Request = r
	return res, nil
}
