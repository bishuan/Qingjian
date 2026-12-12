// Package ai is the AI 助读 proxy (技术方案 §9): it streams answers from the
// user's OpenAI-compatible endpoint, by chat completions or the Responses API, and explains failures with the
// same reasons the clients show (packages/core/src/ai/stream.ts). Prompts are
// built by the clients from packages/core, so the Web and the standalone
// Android app send the same ones; the server holds the key, limits the rate
// and caches answers.
package ai

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
)

// Error kinds, the same strings as AiErrorKind in packages/core.
const (
	KindNotConfigured = "not_configured"
	KindKey           = "key"
	KindQuota         = "quota"
	KindRate          = "rate"
	KindNetwork       = "network"
	KindTimeout       = "timeout"
	KindModel         = "model"
	KindServer        = "server"
	KindBadResponse   = "bad_response"
	KindUnknown       = "unknown"
)

// Error is a failed request with the reason the user sees.
type Error struct {
	Kind    string
	Status  int    // upstream HTTP status, 0 when there was no response
	Message string // detail from the upstream body, for the log and the details line
}

func (e *Error) Error() string {
	if e.Message == "" {
		return "ai: " + e.Kind
	}
	return "ai: " + e.Kind + ": " + e.Message
}

// Message is one chat message.
type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// Protocols (AiApi in packages/core): APIAuto asks chat completions first
// and switches to the Responses API when the endpoint says chat completions
// is gone.
const (
	APIAuto      = "auto"
	APIChat      = "chat"
	APIResponses = "responses"
)

// NormalizeAPI returns a known protocol, APIAuto for anything else.
func NormalizeAPI(s string) string {
	switch s {
	case APIChat, APIResponses:
		return s
	}
	return APIAuto
}

// Provider is where and as whom to ask.
type Provider struct {
	BaseURL string
	Model   string
	APIKey  string
	API     string // APIAuto (or ""), APIChat or APIResponses
}

// Client calls OpenAI-compatible endpoints.
type Client struct {
	HTTP *http.Client
	// FirstByte bounds the wait for the response headers; Idle bounds the
	// gap between two stream chunks (a stalled stream is a timeout).
	FirstByte time.Duration
	Idle      time.Duration
}

// NewClient returns a client with sensible timeouts.
func NewClient() *Client {
	return &Client{
		HTTP: &http.Client{Transport: &http.Transport{
			Proxy:                 http.ProxyFromEnvironment,
			DialContext:           (&net.Dialer{Timeout: 10 * time.Second}).DialContext,
			TLSHandshakeTimeout:   10 * time.Second,
			ResponseHeaderTimeout: 60 * time.Second,
			MaxIdleConnsPerHost:   4,
		}},
		FirstByte: 60 * time.Second,
		Idle:      60 * time.Second,
	}
}

// foldFullWidth turns the full-width forms Chinese IMEs type
// (１０。０。０。１：８０８０) into ASCII, like NFKC plus 。 → . in packages/core.
func foldFullWidth(s string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r >= 0xFF01 && r <= 0xFF5E:
			return r - 0xFEE0
		case r == 0x3000:
			return ' '
		case r == '。' || r == '｡':
			return '.'
		}
		return r
	}, s)
}

// NormalizeBaseURL mirrors normalizeBaseUrl in packages/core: a scheme is
// added when missing (http for localhost and IPs, https otherwise) and a
// trailing slash, "/chat/completions" or "/responses" is dropped. "" when unusable.
func NormalizeBaseURL(s string) string {
	s = strings.TrimSpace(foldFullWidth(s))
	if s == "" {
		return ""
	}
	if !schemeRe.MatchString(s) {
		host := strings.SplitN(s, "/", 2)[0]
		if isLocal(host) {
			s = "http://" + s
		} else {
			s = "https://" + s
		}
	}
	u, err := url.Parse(s)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		return ""
	}
	u.RawQuery, u.Fragment = "", ""
	p := strings.TrimRight(u.Path, "/")
	p = strings.TrimSuffix(strings.TrimSuffix(p, "/chat/completions"), "/responses")
	u.Path = strings.TrimRight(p, "/")
	u.RawPath = ""
	return u.String()
}

var schemeRe = regexp.MustCompile(`(?i)^[a-z][a-z0-9+.-]*://`)

func isLocal(host string) bool {
	h := host
	if hh, _, err := net.SplitHostPort(host); err == nil {
		h = hh
	}
	h = strings.Trim(h, "[]")
	return h == "localhost" || net.ParseIP(h) != nil || strings.HasSuffix(h, ".local") || strings.HasSuffix(h, ".lan")
}

var quotaRe = regexp.MustCompile(`(?i)insufficient_quota|quota|billing|balance|credit|余额|额度|欠费`)
var modelRe = regexp.MustCompile(`(?i)model`)
var responsesRe = regexp.MustCompile(`(?i)responses`)
var chatPathRe = regexp.MustCompile(`(?i)chat/completions`)
var disabledRe = regexp.MustCompile(`(?i)停用|禁用|弃用|不支持|不再支持|已关闭|disabled|deprecated|unsupported|not supported|not allowed|not available|no longer`)
var modelMissingRe = regexp.MustCompile(`(?i)model_not_found|model.*(not exist|not found|does not)`)

// WantsResponses tells whether a failed chat-completions request means "use
// the Responses API" (wantsResponsesApi in packages/core): the endpoint is
// not there (404/405/410), or the error mentions the Responses API or says
// chat completions was switched off.
func WantsResponses(status int, msg string) bool {
	switch status {
	case http.StatusNotFound, http.StatusMethodNotAllowed, http.StatusGone:
		return true
	}
	return responsesRe.MatchString(msg) || (chatPathRe.MatchString(msg) && disabledRe.MatchString(msg))
}

func endpointMissing(err error) bool {
	var e *Error
	if !errors.As(err, &e) {
		return false
	}
	return e.Status == http.StatusNotFound || e.Status == http.StatusMethodNotAllowed || e.Status == http.StatusGone
}

// Classify maps an upstream HTTP error to a reason (same rules as
// classifyHttpError in packages/core).
func Classify(status int, body string) string {
	switch {
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return KindKey
	case status == http.StatusPaymentRequired:
		return KindQuota
	case status == http.StatusTooManyRequests:
		if quotaRe.MatchString(body) {
			return KindQuota
		}
		return KindRate
	case status == http.StatusNotFound:
		return KindModel
	case status == http.StatusRequestTimeout || status == http.StatusGatewayTimeout:
		return KindTimeout
	case status >= 500:
		return KindServer
	case status == http.StatusBadRequest && quotaRe.MatchString(body):
		return KindQuota
	case status == http.StatusBadRequest && modelRe.MatchString(body):
		return KindModel
	}
	return KindUnknown
}

// detail is the message inside an OpenAI-style error body.
func detail(body []byte) string {
	var j struct {
		Error   json.RawMessage `json:"error"`
		Message string          `json:"message"`
	}
	if json.Unmarshal(body, &j) == nil {
		var s string
		var o struct {
			Message string `json:"message"`
		}
		switch {
		case json.Unmarshal(j.Error, &s) == nil && s != "":
			return clip(s)
		case json.Unmarshal(j.Error, &o) == nil && o.Message != "":
			return clip(o.Message)
		case j.Message != "":
			return clip(j.Message)
		}
	}
	return clip(strings.TrimSpace(string(body)))
}

func clip(s string) string {
	if r := []rune(s); len(r) > 300 {
		return string(r[:300])
	}
	return s
}

// netError turns a transport error into a reason.
func netError(err error) *Error {
	var ne net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &ne) && ne.Timeout()) {
		return &Error{Kind: KindTimeout, Message: err.Error()}
	}
	return &Error{Kind: KindNetwork, Message: err.Error()}
}

type chunk struct {
	Choices []struct {
		Delta   struct{ Content string } `json:"delta"`
		Message struct{ Content string } `json:"message"`
	} `json:"choices"`
	Error json.RawMessage `json:"error"`
}

// streamError is an error object sent inside a stream.
func streamError(raw json.RawMessage) *Error {
	msg := detail(append(append([]byte(`{"error":`), raw...), '}'))
	kind := KindServer
	switch {
	case quotaRe.Match(raw):
		kind = KindQuota
	case strings.Contains(strings.ToLower(string(raw)), "rate"):
		kind = KindRate
	case modelMissingRe.Match(raw):
		kind = KindModel
	}
	return &Error{Kind: kind, Message: msg}
}

// parseChunk returns the text of one stream chunk or whole response.
func parseChunk(data []byte) (string, *Error) {
	var c chunk
	if err := json.Unmarshal(data, &c); err != nil {
		return "", &Error{Kind: KindBadResponse, Message: clip(string(data))}
	}
	if len(c.Error) > 0 && string(c.Error) != "null" {
		return "", streamError(c.Error)
	}
	if len(c.Choices) == 0 {
		return "", nil
	}
	if c.Choices[0].Delta.Content != "" {
		return c.Choices[0].Delta.Content, nil
	}
	return c.Choices[0].Message.Content, nil
}

type responsesEvent struct {
	Type     string          `json:"type"`
	Delta    json.RawMessage `json:"delta"`
	Message  string          `json:"message"`
	Code     string          `json:"code"`
	Error    json.RawMessage `json:"error"`
	Response struct {
		Error json.RawMessage `json:"error"`
	} `json:"response"`
	// A whole (non-streamed) response.
	OutputText *string `json:"output_text"`
	Output     []struct {
		Content []struct {
			Type string `json:"type"`
			Text string `json:"text"`
		} `json:"content"`
	} `json:"output"`
}

func present(raw json.RawMessage) bool { return len(raw) > 0 && string(raw) != "null" }

// parseResponsesEvent returns the text of one Responses API stream event, and
// done for response.completed / incomplete (responsesDelta in packages/core).
// event is the SSE event name, used when the data has no type.
func parseResponsesEvent(event string, data []byte) (text string, done bool, perr *Error) {
	var e responsesEvent
	if err := json.Unmarshal(data, &e); err != nil {
		return "", false, &Error{Kind: KindBadResponse, Message: clip(string(data))}
	}
	typ := e.Type
	if typ == "" {
		typ = event
	}
	switch typ {
	case "response.output_text.delta":
		var s string
		_ = json.Unmarshal(e.Delta, &s)
		return s, false, nil
	case "response.completed", "response.incomplete", "response.done":
		return "", true, nil
	case "response.failed":
		if present(e.Response.Error) {
			return "", false, streamError(e.Response.Error)
		}
		if present(e.Error) {
			return "", false, streamError(e.Error)
		}
		return "", false, &Error{Kind: KindServer, Message: "response.failed"}
	case "error":
		if present(e.Error) {
			return "", false, streamError(e.Error)
		}
		raw, _ := json.Marshal(map[string]string{"message": e.Message, "code": e.Code})
		return "", false, streamError(raw)
	}
	if present(e.Error) {
		return "", false, streamError(e.Error)
	}
	return "", false, nil
}

// parseResponsesWhole returns the answer in a non-streamed Responses API response.
func parseResponsesWhole(data []byte) (string, *Error) {
	var e responsesEvent
	if err := json.Unmarshal(data, &e); err != nil {
		return "", &Error{Kind: KindBadResponse, Message: clip(string(data))}
	}
	if present(e.Error) {
		return "", streamError(e.Error)
	}
	if e.OutputText != nil {
		return *e.OutputText, nil
	}
	var b strings.Builder
	for _, o := range e.Output {
		for _, c := range o.Content {
			if c.Type == "output_text" {
				b.WriteString(c.Text)
			}
		}
	}
	return b.String(), nil
}

// responsesBody is the request for POST /responses: system messages become
// instructions, the rest goes in input; max_output_tokens is at least 16
// (the API refuses less).
func responsesBody(model string, msgs []Message, maxTokens int) map[string]any {
	var system []string
	input := make([]Message, 0, len(msgs))
	for _, m := range msgs {
		if m.Role == "system" {
			system = append(system, m.Content)
			continue
		}
		input = append(input, m)
	}
	body := map[string]any{"model": model, "input": input, "stream": true}
	if len(system) > 0 {
		body["instructions"] = strings.Join(system, "\n\n")
	}
	if maxTokens > 0 {
		body["max_output_tokens"] = max(16, maxTokens)
	}
	return body
}

// errEmpty is the "no text at all" answer; 测试连接 accepts it (a reasoning
// model may spend a tiny token budget before writing anything).
var errEmpty = &Error{Kind: KindBadResponse, Message: "empty answer"}

// Stream asks for an answer and calls onDelta with each piece of text as it
// arrives. It returns the whole answer, or an *Error. A cancelled ctx (the
// browser went away) returns ctx.Err(). See StreamAPI for the protocol.
func (c *Client) Stream(ctx context.Context, p Provider, msgs []Message, maxTokens int, onDelta func(string) error) (string, error) {
	answer, _, err := c.StreamAPI(ctx, p, msgs, maxTokens, onDelta)
	return answer, err
}

// StreamAPI is Stream that also returns the protocol that answered (APIChat
// or APIResponses). With p.API auto it asks chat completions first and, when
// the endpoint says chat completions is not there (WantsResponses) and no
// text came yet, asks the Responses API.
func (c *Client) StreamAPI(ctx context.Context, p Provider, msgs []Message, maxTokens int, onDelta func(string) error) (string, string, error) {
	base := NormalizeBaseURL(p.BaseURL)
	if base == "" || strings.TrimSpace(p.APIKey) == "" || strings.TrimSpace(p.Model) == "" {
		return "", "", &Error{Kind: KindNotConfigured}
	}
	emitted := false
	emit := func(s string) error {
		emitted = true
		if onDelta != nil {
			return onDelta(s)
		}
		return nil
	}
	api := NormalizeAPI(p.API)
	if api != APIAuto {
		answer, err := c.streamOnce(ctx, api, base, p, msgs, maxTokens, emit)
		return answer, api, err
	}
	answer, err := c.streamOnce(ctx, APIChat, base, p, msgs, maxTokens, emit)
	var e *Error
	if err == nil || emitted || !errors.As(err, &e) || !WantsResponses(e.Status, e.Message) {
		return answer, APIChat, err
	}
	answer, err2 := c.streamOnce(ctx, APIResponses, base, p, msgs, maxTokens, emit)
	if err2 != nil && endpointMissing(err2) {
		return "", APIChat, err // no /responses either: the first answer explains it better
	}
	return answer, APIResponses, err2
}

// streamOnce makes one request with one protocol.
func (c *Client) streamOnce(ctx context.Context, api, base string, p Provider, msgs []Message, maxTokens int, onDelta func(string) error) (string, error) {
	model := strings.TrimSpace(p.Model)
	path := "/chat/completions"
	var body map[string]any
	if api == APIResponses {
		path = "/responses"
		body = responsesBody(model, msgs, maxTokens)
	} else {
		body = map[string]any{"model": model, "messages": msgs, "stream": true}
		if maxTokens > 0 {
			body["max_tokens"] = maxTokens
		}
	}
	return c.do(ctx, api, base+path, body, p.APIKey, onDelta)
}

// do posts one request and reads its stream.
func (c *Client) do(ctx context.Context, api, endpoint string, body map[string]any, apiKey string, onDelta func(string) error) (string, error) {
	b, _ := json.Marshal(body)
	parent := ctx
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(b))
	if err != nil {
		return "", &Error{Kind: KindNotConfigured, Message: err.Error()}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(apiKey))

	// Watchdog: no headers within FirstByte, or no chunk for Idle, cancels.
	alive := make(chan struct{}, 1)
	timedOut := make(chan struct{})
	go func() {
		wait := c.FirstByte
		for {
			t := time.NewTimer(wait)
			select {
			case <-ctx.Done():
				t.Stop()
				return
			case <-alive:
				t.Stop()
				wait = c.Idle
			case <-t.C:
				close(timedOut)
				cancel()
				return
			}
		}
	}()
	ping := func() {
		select {
		case alive <- struct{}{}:
		default:
		}
	}
	fail := func(err error) error {
		select {
		case <-timedOut:
			return &Error{Kind: KindTimeout, Message: "no data from the AI service"}
		default:
		}
		var ae *Error
		if errors.As(err, &ae) {
			return ae
		}
		if parent.Err() != nil {
			return parent.Err()
		}
		return netError(err)
	}

	res, err := c.HTTP.Do(req)
	if err != nil {
		return "", fail(err)
	}
	defer func() { _ = res.Body.Close() }()
	ping()
	if res.StatusCode < 200 || res.StatusCode > 299 {
		raw, _ := io.ReadAll(io.LimitReader(res.Body, 64<<10))
		return "", &Error{Kind: Classify(res.StatusCode, string(raw)), Status: res.StatusCode, Message: detail(raw)}
	}

	var answer strings.Builder
	emit := func(s string) error {
		if s == "" {
			return nil
		}
		answer.WriteString(s)
		if onDelta != nil {
			return onDelta(s)
		}
		return nil
	}
	if !strings.Contains(res.Header.Get("Content-Type"), "text/event-stream") {
		raw, err := io.ReadAll(io.LimitReader(res.Body, 4<<20))
		if err != nil {
			return "", fail(err)
		}
		parse := parseChunk
		if api == APIResponses {
			parse = parseResponsesWhole
		}
		text, perr := parse(raw)
		if perr != nil {
			return "", perr
		}
		if err := emit(text); err != nil {
			return "", fail(err)
		}
		return answer.String(), nil
	}

	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	var data []string
	event := ""
	flush := func() (bool, error) {
		ev := event
		event = ""
		if len(data) == 0 {
			return false, nil
		}
		d := strings.Join(data, "\n")
		data = data[:0]
		if strings.TrimSpace(d) == "[DONE]" {
			return true, nil
		}
		if api == APIResponses {
			text, done, perr := parseResponsesEvent(ev, []byte(d))
			if perr != nil {
				return false, perr
			}
			return done, emit(text)
		}
		text, perr := parseChunk([]byte(d))
		if perr != nil {
			return false, perr
		}
		return false, emit(text)
	}
	for sc.Scan() {
		ping()
		line := strings.TrimRight(sc.Text(), "\r")
		switch {
		case line == "":
			done, err := flush()
			if err != nil {
				return "", fail(err)
			}
			if done {
				return answer.String(), nil
			}
		case strings.HasPrefix(line, "data:"):
			data = append(data, strings.TrimPrefix(strings.TrimPrefix(line, "data:"), " "))
		case strings.HasPrefix(line, "event:"):
			event = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		}
	}
	if err := sc.Err(); err != nil {
		return "", fail(err)
	}
	if _, err := flush(); err != nil {
		return "", fail(err)
	}
	if answer.Len() == 0 {
		return "", errEmpty
	}
	return answer.String(), nil
}

// Test checks that the provider answers (测试连接): a one-word request. It
// returns the protocol that answered (see StreamAPI).
func (c *Client) Test(ctx context.Context, p Provider) (time.Duration, string, error) {
	start := time.Now()
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_, api, err := c.StreamAPI(ctx, p, []Message{{Role: "user", Content: "Reply with: ok"}}, 5, nil)
	if errors.Is(err, errEmpty) {
		err = nil
	}
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		err = &Error{Kind: KindTimeout, Message: fmt.Sprint(err)}
	}
	return time.Since(start), api, err
}

// Detail is the message inside an OpenAI-style error body (for other
// OpenAI-compatible endpoints the server proxies, such as 听书's /audio/speech).
func Detail(body []byte) string { return detail(body) }

// NetError turns a transport error into a reason (timeout or network).
func NetError(err error) *Error { return netError(err) }
