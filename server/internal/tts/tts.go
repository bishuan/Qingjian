// Package tts is the 听书 cloud-voice proxy (技术方案 §10): it asks the
// user's OpenAI-compatible endpoint (POST {base}/audio/speech) to read one
// sentence aloud and keeps the audio in a size-capped cache on disk, so a
// sentence heard again (a replay, another device, the same book read by
// someone else on the server) costs nothing. Failures use the same reasons as
// AI 助读 (internal/ai), which the clients already explain.
package tts

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/bishuan/Qingjian/server/internal/ai"
)

// Defaults for a new provider (OpenAI's own names).
const (
	DefaultModel  = "gpt-4o-mini-tts"
	DefaultVoice  = "alloy"
	DefaultFormat = "mp3"
)

// MaxAudio caps one upstream answer (a sentence is well under 1 MB).
const MaxAudio = 16 << 20

// Provider is where and as whom to ask.
type Provider struct {
	BaseURL string
	Model   string
	APIKey  string
}

// Request is one piece of text to read.
type Request struct {
	Text  string
	Voice string
	// Speed is OpenAI's 0.25–4 (1 normal); 0 means 1.
	Speed float64
	// Format is the response_format asked for (mp3, opus, aac, flac, wav, pcm); "" is mp3.
	Format string
}

// Audio is what came back.
type Audio struct {
	Data        []byte
	ContentType string
}

// Client calls OpenAI-compatible speech endpoints.
type Client struct {
	HTTP    *http.Client
	Timeout time.Duration
}

// NewClient returns a client with sensible timeouts.
func NewClient() *Client {
	return &Client{
		HTTP: &http.Client{Transport: &http.Transport{
			Proxy:                 http.ProxyFromEnvironment,
			DialContext:           (&net.Dialer{Timeout: 10 * time.Second}).DialContext,
			TLSHandshakeTimeout:   10 * time.Second,
			ResponseHeaderTimeout: 45 * time.Second,
			MaxIdleConnsPerHost:   4,
		}},
		Timeout: 60 * time.Second,
	}
}

// NormalizeBaseURL is ai.NormalizeBaseURL that also drops a pasted
// "/audio/speech" (full-width characters folded, scheme added).
func NormalizeBaseURL(s string) string {
	u := ai.NormalizeBaseURL(s)
	if u == "" {
		return ""
	}
	return strings.TrimRight(strings.TrimSuffix(u, "/audio/speech"), "/")
}

// NormalizeSpeed clamps a speed to OpenAI's range; 0 (unset) is 1.
func NormalizeSpeed(v float64) float64 {
	switch {
	case v == 0:
		return 1
	case v < 0.25:
		return 0.25
	case v > 4:
		return 4
	}
	return v
}

// NormalizeFormat returns a known response_format, DefaultFormat for anything else.
func NormalizeFormat(f string) string {
	switch f = strings.ToLower(strings.TrimSpace(f)); f {
	case "mp3", "opus", "aac", "flac", "wav", "pcm":
		return f
	}
	return DefaultFormat
}

// formatType is the Content-Type of a response_format.
func formatType(f string) string {
	switch f {
	case "opus":
		return "audio/ogg"
	case "aac":
		return "audio/aac"
	case "flac":
		return "audio/flac"
	case "wav":
		return "audio/wav"
	case "pcm":
		return "audio/L16"
	}
	return "audio/mpeg"
}

// Speak reads r.Text aloud. Errors are *ai.Error with the reason.
func (c *Client) Speak(ctx context.Context, p Provider, r Request) (*Audio, error) {
	base := NormalizeBaseURL(p.BaseURL)
	if base == "" || strings.TrimSpace(p.Model) == "" || strings.TrimSpace(p.APIKey) == "" {
		return nil, &ai.Error{Kind: ai.KindNotConfigured}
	}
	if c.Timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, c.Timeout)
		defer cancel()
	}
	format := NormalizeFormat(r.Format)
	body, _ := json.Marshal(map[string]any{
		"model":           strings.TrimSpace(p.Model),
		"input":           r.Text,
		"voice":           strings.TrimSpace(r.Voice),
		"speed":           NormalizeSpeed(r.Speed),
		"response_format": format,
	})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/audio/speech", bytes.NewReader(body))
	if err != nil {
		return nil, &ai.Error{Kind: ai.KindNetwork, Message: err.Error()}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "audio/*")
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(p.APIKey))
	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, ai.NetError(err)
	}
	defer func() { _ = res.Body.Close() }()
	data, err := io.ReadAll(io.LimitReader(res.Body, MaxAudio+1))
	if err != nil {
		return nil, ai.NetError(err)
	}
	if res.StatusCode/100 != 2 {
		msg := ai.Detail(data)
		return nil, &ai.Error{Kind: ai.Classify(res.StatusCode, msg), Status: res.StatusCode, Message: msg}
	}
	if len(data) > MaxAudio {
		return nil, &ai.Error{Kind: ai.KindBadResponse, Status: res.StatusCode, Message: "audio too large"}
	}
	ct, _, _ := mime.ParseMediaType(res.Header.Get("Content-Type"))
	switch {
	case strings.HasPrefix(ct, "audio/"):
	case ct == "application/json" || strings.HasPrefix(ct, "text/") || len(data) == 0:
		// A gateway that answers 200 with an error (or nothing) instead of audio.
		return nil, &ai.Error{Kind: ai.KindBadResponse, Status: res.StatusCode, Message: ai.Detail(data)}
	default: // application/octet-stream or no type: trust the format asked for
		ct = formatType(format)
	}
	return &Audio{Data: data, ContentType: ct}, nil
}

// Test reads a short phrase with p and the voice, for 测试连接.
func (c *Client) Test(ctx context.Context, p Provider, voice string) (time.Duration, int, error) {
	start := time.Now()
	a, err := c.Speak(ctx, p, Request{Text: "你好，这是青简听书。", Voice: voice, Speed: 1})
	if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		err = &ai.Error{Kind: ai.KindTimeout, Message: fmt.Sprint(err)}
	}
	n := 0
	if a != nil {
		n = len(a.Data)
	}
	return time.Since(start), n, err
}
