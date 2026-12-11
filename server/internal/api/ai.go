package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/bishuan/Qingjian/server/internal/ai"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
)

// AI 助读 on the Web (PRD §4.4, 技术方案 §9). The browser builds the prompt
// with packages/core (the same one the standalone Android app sends straight
// to the user's endpoint) and this proxy adds the key, which never leaves
// the server.

// aiCacheTTL is how long a cached answer is served again.
const aiCacheTTL = 30 * 24 * time.Hour

// Longest conversation the proxy forwards: the system prompt carries at most
// a 4 000-character passage and a 12 000-character chapter excerpt.
const (
	aiMaxMessages = 41
	aiMaxChars    = 60000
)

// AISettings is the user's AI provider as clients see it: never the key.
type AISettings struct {
	Configured bool   `json:"configured" doc:"A base URL, model and key are saved"`
	BaseURL    string `json:"baseUrl"`
	Model      string `json:"model"`
	KeyLast4   string `json:"keyLast4" doc:"Last four characters of the saved key, for ••••1234"`
	API        string `json:"api" enum:"auto,chat,responses" doc:"Protocol: auto (chat completions, then the Responses API when the endpoint says chat completions is gone), chat or responses"`
	UpdatedAt  int64  `json:"updatedAt,omitempty" doc:"Unix ms"`
}

// AISettingsOutput wraps AISettings.
type AISettingsOutput struct{ Body AISettings }

// AISettingsInput saves the provider.
type AISettingsInput struct {
	Body struct {
		BaseURL string `json:"baseUrl" minLength:"1" maxLength:"512" doc:"OpenAI-compatible base URL, e.g. https://api.openai.com/v1"`
		Model   string `json:"model" minLength:"1" maxLength:"128"`
		APIKey  string `json:"apiKey,omitempty" maxLength:"512" doc:"Empty keeps the saved key"`
		API     string `json:"api,omitempty" enum:"auto,chat,responses" doc:"Protocol (接口类型); empty is auto"`
	}
}

// AITestInput tests a provider; empty fields use the saved settings.
type AITestInput struct {
	Body struct {
		BaseURL string `json:"baseUrl,omitempty" maxLength:"512"`
		Model   string `json:"model,omitempty" maxLength:"128"`
		APIKey  string `json:"apiKey,omitempty" maxLength:"512"`
		API     string `json:"api,omitempty" enum:"auto,chat,responses" doc:"Protocol; empty uses the saved one (auto when none)"`
	}
}

// AITestOutput is the result of 测试连接.
type AITestOutput struct {
	Body struct {
		OK        bool   `json:"ok"`
		Kind      string `json:"kind,omitempty" enum:"not_configured,key,quota,rate,network,timeout,model,server,bad_response,unknown" doc:"Why it failed"`
		Message   string `json:"message,omitempty" doc:"Detail from the AI service"`
		LatencyMs int64  `json:"latencyMs"`
		API       string `json:"api,omitempty" enum:"chat,responses" doc:"The protocol that answered (auto mode tries chat completions, then the Responses API)"`
	}
}

// AIMessage is one chat message.
type AIMessage struct {
	Role    string `json:"role" enum:"system,user,assistant"`
	Content string `json:"content" maxLength:"30000"`
}

// AIChatInput is a conversation to continue.
type AIChatInput struct {
	Body struct {
		Messages []AIMessage `json:"messages" minItems:"1" maxItems:"41" doc:"Built by the client from packages/core/src/ai (system prompt with the passage, earlier turns, the new ask)"`
	}
}

func toAISettings(p *store.AIProvider) AISettings {
	if p == nil {
		return AISettings{}
	}
	return AISettings{Configured: p.BaseURL != "" && p.Model != "" && p.APIKeyEnc != "", BaseURL: p.BaseURL,
		Model: p.Model, KeyLast4: p.KeyLast4, API: ai.NormalizeAPI(p.API), UpdatedAt: p.UpdatedAt}
}

func last4(key string) string {
	r := []rune(strings.TrimSpace(key))
	if len(r) <= 4 {
		return string(r)
	}
	return string(r[len(r)-4:])
}

// provider returns the user's provider with the key decrypted, or nil.
func (h *handlers) provider(ctx context.Context, userID string) (*store.AIProvider, string, error) {
	p, err := h.d.Store.AIProvider(ctx, userID)
	if errors.Is(err, store.ErrNotFound) {
		return nil, "", nil
	}
	if err != nil {
		return nil, "", err
	}
	key, err := h.d.Secrets.Open(p.APIKeyEnc, userID)
	if err != nil {
		// The master key changed (secret.key lost): the user enters the key again.
		h.d.Log.Warn("ai: saved key does not decrypt", "user", userID, "err", err)
		return p, "", nil
	}
	return p, key, nil
}

func (h *handlers) registerAI(a huma.API) {
	tags := []string{"ai"}
	huma.Register(a, huma.Operation{OperationID: "getAISettings", Method: http.MethodGet, Path: "/api/ai/settings",
		Summary: "AI provider (the key is never returned)", Tags: tags, Security: secUser},
		func(ctx context.Context, _ *struct{}) (*AISettingsOutput, error) {
			p, err := h.d.Store.AIProvider(ctx, userFrom(ctx).ID)
			if err != nil && !errors.Is(err, store.ErrNotFound) {
				return nil, internal(h.d, err)
			}
			return &AISettingsOutput{Body: toAISettings(p)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "saveAISettings", Method: http.MethodPut, Path: "/api/ai/settings",
		Summary: "Save the AI provider", Description: "The key is encrypted with AES-256-GCM before it is stored; an empty `apiKey` keeps the saved one.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *AISettingsInput) (*AISettingsOutput, error) {
			u := userFrom(ctx)
			base := ai.NormalizeBaseURL(in.Body.BaseURL)
			if base == "" {
				return nil, huma.Error422UnprocessableEntity("接口地址无效")
			}
			old, oldKey, err := h.provider(ctx, u.ID)
			if err != nil {
				return nil, internal(h.d, err)
			}
			key := strings.TrimSpace(in.Body.APIKey)
			p := &store.AIProvider{BaseURL: base, Model: strings.TrimSpace(in.Body.Model), API: ai.NormalizeAPI(in.Body.API)}
			switch {
			case key != "":
				if p.APIKeyEnc, err = h.d.Secrets.Seal(key, u.ID); err != nil {
					return nil, internal(h.d, err)
				}
				p.KeyLast4 = last4(key)
			case old != nil && oldKey != "":
				p.APIKeyEnc, p.KeyLast4 = old.APIKeyEnc, old.KeyLast4
			default:
				return nil, huma.Error422UnprocessableEntity("请填写 API Key")
			}
			if err := h.d.Store.SaveAIProvider(ctx, u.ID, p); err != nil {
				return nil, internal(h.d, err)
			}
			return &AISettingsOutput{Body: toAISettings(p)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "deleteAISettings", Method: http.MethodDelete, Path: "/api/ai/settings",
		Summary: "Forget the AI provider and its key", Tags: tags, Security: secUser, DefaultStatus: http.StatusNoContent},
		func(ctx context.Context, _ *struct{}) (*struct{}, error) {
			err := h.d.Store.DeleteAIProvider(ctx, userFrom(ctx).ID)
			if err != nil && !errors.Is(err, store.ErrNotFound) {
				return nil, internal(h.d, err)
			}
			return nil, nil
		})

	huma.Register(a, huma.Operation{OperationID: "testAI", Method: http.MethodPost, Path: "/api/ai/test",
		Summary: "Test an AI provider (测试连接)", Description: "Sends a one-word request. Empty fields use the saved settings, so the form can be tested before it is saved. Failures are `ok: false` with the reason.",
		Tags: tags, Security: secUser},
		func(ctx context.Context, in *AITestInput) (*AITestOutput, error) {
			u := userFrom(ctx)
			out := &AITestOutput{}
			if !h.d.AILimit.Allow(u.ID) {
				out.Body.Kind = ai.KindRate
				return out, nil
			}
			saved, key, err := h.provider(ctx, u.ID)
			if err != nil {
				return nil, internal(h.d, err)
			}
			p := ai.Provider{BaseURL: in.Body.BaseURL, Model: in.Body.Model, APIKey: in.Body.APIKey, API: in.Body.API}
			if saved != nil {
				p.BaseURL = defaultString(strings.TrimSpace(p.BaseURL), saved.BaseURL)
				p.Model = defaultString(strings.TrimSpace(p.Model), saved.Model)
				p.APIKey = defaultString(strings.TrimSpace(p.APIKey), key)
				p.API = defaultString(p.API, saved.API)
			}
			took, used, err := h.d.AI.Test(ctx, p)
			out.Body.LatencyMs = took.Milliseconds()
			var e *ai.Error
			switch {
			case err == nil:
				out.Body.OK, out.Body.API = true, used
				// Auto mode found what the saved endpoint speaks: remember it.
				if ai.NormalizeAPI(p.API) == ai.APIAuto && saved != nil {
					h.rememberAPI(ctx, u.ID, ai.NormalizeBaseURL(p.BaseURL), strings.TrimSpace(p.Model), used)
				}
			case errors.As(err, &e):
				out.Body.Kind, out.Body.Message = e.Kind, e.Message
			default:
				out.Body.Kind, out.Body.Message = ai.KindUnknown, err.Error()
			}
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "aiChat", Method: http.MethodPost, Path: "/api/ai/chat",
		Summary: "Stream an AI answer (SSE)",
		Description: "Streams Server-Sent Events: `delta` `{\"text\"}` for each piece of the answer, then `done` `{\"cached\"}`; " +
			"or `error` `{\"kind\",\"message\"}` with kind one of not_configured, key, quota, rate, network, timeout, model, server, bad_response, unknown. " +
			"Rate limited per user; an identical conversation is answered from the cache.",
		Tags: tags, Security: secUser,
		Responses: map[string]*huma.Response{"200": {Description: "Event stream", Content: map[string]*huma.MediaType{
			"text/event-stream": {Schema: &huma.Schema{Type: "string"}},
		}}}},
		func(ctx context.Context, in *AIChatInput) (*huma.StreamResponse, error) {
			u := userFrom(ctx)
			total := 0
			msgs := make([]ai.Message, 0, len(in.Body.Messages))
			for _, m := range in.Body.Messages {
				total += utf8.RuneCountInString(m.Content)
				msgs = append(msgs, ai.Message{Role: m.Role, Content: m.Content})
			}
			if total > aiMaxChars || len(msgs) > aiMaxMessages {
				return nil, huma.Error422UnprocessableEntity("对话太长")
			}
			return &huma.StreamResponse{Body: func(hc huma.Context) {
				h.streamChat(hc, u, msgs)
			}}, nil
		})
}

// sse writes Server-Sent Events and flushes each one.
type sse struct {
	w  http.ResponseWriter
	rc *http.ResponseController
}

func (s *sse) send(event string, v any) error {
	b, _ := json.Marshal(v)
	if _, err := fmt.Fprintf(s.w, "event: %s\ndata: %s\n\n", event, b); err != nil {
		return err
	}
	return s.rc.Flush()
}

func (h *handlers) streamChat(hc huma.Context, u *store.User, msgs []ai.Message) {
	r, w := humachi.Unwrap(hc)
	ctx := r.Context()
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no") // nginx: do not buffer the stream
	w.WriteHeader(http.StatusOK)
	out := &sse{w: w, rc: http.NewResponseController(w)}
	fail := func(kind, msg string) { _ = out.send("error", map[string]string{"kind": kind, "message": msg}) }

	if !h.d.AILimit.Allow(u.ID) {
		fail(ai.KindRate, "")
		return
	}
	p, key, err := h.provider(ctx, u.ID)
	if err != nil {
		h.d.Log.Error("ai", "err", err)
		fail(ai.KindUnknown, "")
		return
	}
	if p == nil || key == "" {
		fail(ai.KindNotConfigured, "")
		return
	}
	cacheKey := aiCacheKey(u.ID, p, msgs)
	if hit, err := h.d.Store.AICache(ctx, cacheKey, time.Now().Add(-aiCacheTTL).UnixMilli()); err == nil {
		_ = out.send("delta", map[string]string{"text": hit})
		_ = out.send("done", map[string]bool{"cached": true})
		return
	}
	answer, used, err := h.d.AI.StreamAPI(ctx, ai.Provider{BaseURL: p.BaseURL, Model: p.Model, APIKey: key, API: p.API},
		msgs, 0, func(s string) error { return out.send("delta", map[string]string{"text": s}) })
	var e *ai.Error
	// Auto mode found that only the Responses API answers: ask it directly next time.
	if ai.NormalizeAPI(p.API) == ai.APIAuto && used == ai.APIResponses {
		h.rememberAPI(context.WithoutCancel(ctx), u.ID, p.BaseURL, p.Model, used)
	}
	switch {
	case err == nil:
		if err := h.d.Store.PutAICache(context.WithoutCancel(ctx), cacheKey, answer); err != nil {
			h.d.Log.Warn("ai cache", "err", err)
		}
		_ = out.send("done", map[string]bool{"cached": false})
	case errors.As(err, &e):
		h.d.Log.Info("ai", "user", u.ID, "kind", e.Kind, "status", e.Status, "detail", e.Message)
		fail(e.Kind, e.Message)
	case ctx.Err() != nil: // the reader closed the panel
	default:
		h.d.Log.Warn("ai", "err", err)
		fail(ai.KindNetwork, "")
	}
}

// rememberAPI saves the protocol auto mode found for the user's saved
// provider (only while it is still that base URL and model, still on auto).
func (h *handlers) rememberAPI(ctx context.Context, userID, baseURL, model, api string) {
	if api != ai.APIChat && api != ai.APIResponses {
		return
	}
	if _, err := h.d.Store.RememberAIProviderAPI(ctx, userID, baseURL, model, api); err != nil {
		h.d.Log.Warn("ai: remember protocol", "err", err)
	}
}

func aiCacheKey(userID string, p *store.AIProvider, msgs []ai.Message) string {
	hash := sha256.New()
	b, _ := json.Marshal(msgs)
	_, _ = fmt.Fprintf(hash, "%s\x00%s\x00%s\x00", userID, p.BaseURL, p.Model)
	hash.Write(b)
	return hex.EncodeToString(hash.Sum(nil))
}
