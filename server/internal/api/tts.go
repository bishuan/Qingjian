package api

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/bishuan/Qingjian/server/internal/ai"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/bishuan/Qingjian/server/internal/tts"
	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
)

// 听书 cloud voices (PRD §4.5, 技术方案 §10). The browser reads with the
// system voice (Web Speech) by default; a user who configures an
// OpenAI-compatible speech endpoint gets each sentence read by it through
// this proxy, which holds the key and caches the audio.

// ttsMaxChars is the longest text read in one request (the reader sends one
// sentence, at most packages/reader MAX_SENTENCE characters).
const ttsMaxChars = 1000

// TTSSettings is the user's speech endpoint as clients see it: never the key.
type TTSSettings struct {
	Configured bool   `json:"configured" doc:"A base URL, model, voice and key are saved"`
	BaseURL    string `json:"baseUrl"`
	Model      string `json:"model"`
	Voice      string `json:"voice"`
	KeyLast4   string `json:"keyLast4" doc:"Last four characters of the saved key, for ••••1234"`
	UpdatedAt  int64  `json:"updatedAt,omitempty" doc:"Unix ms"`
}

// TTSSettingsOutput wraps TTSSettings.
type TTSSettingsOutput struct{ Body TTSSettings }

// TTSSettingsInput saves the speech endpoint.
type TTSSettingsInput struct {
	Body struct {
		BaseURL string `json:"baseUrl" minLength:"1" maxLength:"512" doc:"OpenAI-compatible base URL, e.g. https://api.openai.com/v1 (POST {baseUrl}/audio/speech)"`
		Model   string `json:"model" minLength:"1" maxLength:"128" example:"gpt-4o-mini-tts"`
		Voice   string `json:"voice" minLength:"1" maxLength:"128" example:"alloy"`
		APIKey  string `json:"apiKey,omitempty" maxLength:"512" doc:"Empty keeps the saved key, or uses the AI 助读 key when the base URL is the same"`
	}
}

// TTSTestInput tests an endpoint; empty fields use the saved settings.
type TTSTestInput struct {
	Body struct {
		BaseURL string `json:"baseUrl,omitempty" maxLength:"512"`
		Model   string `json:"model,omitempty" maxLength:"128"`
		Voice   string `json:"voice,omitempty" maxLength:"128"`
		APIKey  string `json:"apiKey,omitempty" maxLength:"512"`
	}
}

// TTSTestOutput is the result of 测试.
type TTSTestOutput struct {
	Body struct {
		OK        bool   `json:"ok"`
		Kind      string `json:"kind,omitempty" enum:"not_configured,key,quota,rate,network,timeout,model,server,bad_response,unknown" doc:"Why it failed"`
		Message   string `json:"message,omitempty" doc:"Detail from the speech service"`
		LatencyMs int64  `json:"latencyMs"`
		Bytes     int    `json:"bytes" doc:"Size of the test audio"`
	}
}

// TTSSpeakInput is one sentence to read aloud.
type TTSSpeakInput struct {
	Body struct {
		Text  string  `json:"text" minLength:"1" maxLength:"4000" doc:"The sentence (at most 1000 characters)"`
		Voice string  `json:"voice,omitempty" maxLength:"128" doc:"Empty: the saved voice"`
		Speed float64 `json:"speed,omitempty" minimum:"0" maximum:"4" doc:"0.25–4; empty is 1. The Web player asks for 1 and speeds up playback itself, so one cached clip serves every speed"`
	}
}

func toTTSSettings(p *store.TTSProvider) TTSSettings {
	if p == nil {
		return TTSSettings{}
	}
	return TTSSettings{Configured: p.BaseURL != "" && p.Model != "" && p.Voice != "" && p.APIKeyEnc != "",
		BaseURL: p.BaseURL, Model: p.Model, Voice: p.Voice, KeyLast4: p.KeyLast4, UpdatedAt: p.UpdatedAt}
}

// ttsProvider returns the user's speech endpoint with the key decrypted, or nil.
func (h *handlers) ttsProvider(ctx context.Context, userID string) (*store.TTSProvider, string, error) {
	p, err := h.d.Store.TTSProvider(ctx, userID)
	if errors.Is(err, store.ErrNotFound) {
		return nil, "", nil
	}
	if err != nil {
		return nil, "", err
	}
	key, err := h.d.Secrets.Open(p.APIKeyEnc, userID)
	if err != nil {
		h.d.Log.Warn("tts: saved key does not decrypt", "user", userID, "err", err)
		return p, "", nil
	}
	return p, key, nil
}

// ttsStatus is the HTTP status of a failed speak request.
func ttsStatus(kind string) int {
	switch kind {
	case ai.KindNotConfigured:
		return http.StatusConflict
	case ai.KindRate:
		return http.StatusTooManyRequests
	case ai.KindTimeout:
		return http.StatusGatewayTimeout
	}
	return http.StatusBadGateway
}

// ttsError is a failed speak request: `detail` is the reason (the AI error
// kinds), the first error's message the detail from the speech service.
func ttsError(kind, msg string) error {
	var errs []error
	if msg != "" {
		errs = append(errs, &huma.ErrorDetail{Message: msg})
	}
	return huma.NewError(ttsStatus(kind), kind, errs...)
}

func (h *handlers) registerTTS(a huma.API) {
	tags := []string{"tts"}
	huma.Register(a, huma.Operation{OperationID: "getTTSSettings", Method: http.MethodGet, Path: "/api/tts/settings",
		Summary: "听书 cloud voice (the key is never returned)", Tags: tags, Security: secUser},
		func(ctx context.Context, _ *struct{}) (*TTSSettingsOutput, error) {
			p, err := h.d.Store.TTSProvider(ctx, userFrom(ctx).ID)
			if err != nil && !errors.Is(err, store.ErrNotFound) {
				return nil, internal(h.d, err)
			}
			return &TTSSettingsOutput{Body: toTTSSettings(p)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "saveTTSSettings", Method: http.MethodPut, Path: "/api/tts/settings",
		Summary:     "Save the 听书 cloud voice",
		Description: "The key is encrypted with AES-256-GCM before it is stored. An empty `apiKey` keeps the saved one, or takes the AI 助读 key when that provider has the same base URL.",
		Tags:        tags, Security: secUser},
		func(ctx context.Context, in *TTSSettingsInput) (*TTSSettingsOutput, error) {
			u := userFrom(ctx)
			base := tts.NormalizeBaseURL(in.Body.BaseURL)
			if base == "" {
				return nil, huma.Error422UnprocessableEntity("接口地址无效")
			}
			p := &store.TTSProvider{BaseURL: base, Model: strings.TrimSpace(in.Body.Model),
				Voice: strings.TrimSpace(in.Body.Voice)}
			if p.Model == "" || p.Voice == "" {
				return nil, huma.Error422UnprocessableEntity("请填写模型和音色")
			}
			old, oldKey, err := h.ttsProvider(ctx, u.ID)
			if err != nil {
				return nil, internal(h.d, err)
			}
			key := strings.TrimSpace(in.Body.APIKey)
			switch {
			case key != "":
				if p.APIKeyEnc, err = h.d.Secrets.Seal(key, u.ID); err != nil {
					return nil, internal(h.d, err)
				}
				p.KeyLast4 = last4(key)
			case old != nil && oldKey != "":
				p.APIKeyEnc, p.KeyLast4 = old.APIKeyEnc, old.KeyLast4
			default:
				// The AI 助读 key, when it is for the same service.
				aip, aiKey, err := h.provider(ctx, u.ID)
				if err != nil {
					return nil, internal(h.d, err)
				}
				if aip == nil || aiKey == "" || tts.NormalizeBaseURL(aip.BaseURL) != base {
					return nil, huma.Error422UnprocessableEntity("请填写 API Key")
				}
				p.APIKeyEnc, p.KeyLast4 = aip.APIKeyEnc, aip.KeyLast4
			}
			if err := h.d.Store.SaveTTSProvider(ctx, u.ID, p); err != nil {
				return nil, internal(h.d, err)
			}
			return &TTSSettingsOutput{Body: toTTSSettings(p)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "deleteTTSSettings", Method: http.MethodDelete, Path: "/api/tts/settings",
		Summary: "Forget the 听书 cloud voice and its key", Tags: tags, Security: secUser, DefaultStatus: http.StatusNoContent},
		func(ctx context.Context, _ *struct{}) (*struct{}, error) {
			err := h.d.Store.DeleteTTSProvider(ctx, userFrom(ctx).ID)
			if err != nil && !errors.Is(err, store.ErrNotFound) {
				return nil, internal(h.d, err)
			}
			return nil, nil
		})

	huma.Register(a, huma.Operation{OperationID: "testTTS", Method: http.MethodPost, Path: "/api/tts/test",
		Summary:     "Test a speech endpoint (测试)",
		Description: "Reads a short phrase. Empty fields use the saved settings (and the AI 助读 key for the same base URL), so the form can be tested before it is saved. Failures are `ok: false` with the reason.",
		Tags:        tags, Security: secUser},
		func(ctx context.Context, in *TTSTestInput) (*TTSTestOutput, error) {
			u := userFrom(ctx)
			out := &TTSTestOutput{}
			if !h.d.TTSLimit.Allow(u.ID) {
				out.Body.Kind = ai.KindRate
				return out, nil
			}
			p, voice, err := h.ttsResolve(ctx, u.ID, in.Body.BaseURL, in.Body.Model, in.Body.APIKey, in.Body.Voice)
			if err != nil {
				return nil, internal(h.d, err)
			}
			took, n, err := h.d.TTS.Test(ctx, p, voice)
			out.Body.LatencyMs, out.Body.Bytes = took.Milliseconds(), n
			var e *ai.Error
			switch {
			case err == nil:
				out.Body.OK = true
			case errors.As(err, &e):
				out.Body.Kind, out.Body.Message = e.Kind, e.Message
			default:
				out.Body.Kind, out.Body.Message = ai.KindUnknown, err.Error()
			}
			return out, nil
		})

	huma.Register(a, huma.Operation{OperationID: "ttsSpeak", Method: http.MethodPost, Path: "/api/tts/speak",
		Summary: "Read a sentence aloud with the cloud voice",
		Description: "Returns the audio (audio/mpeg unless the service answers another audio type). " +
			"Identical requests (endpoint, model, voice, speed, text) are served from a size-capped cache on disk; " +
			"`X-TTS-Cache` says hit or miss. Failures are problem details whose `detail` is the reason: " +
			"not_configured (409), rate (429), timeout (504), or key, quota, network, model, server, bad_response, unknown (502).",
		Tags: tags, Security: secUser,
		Responses: map[string]*huma.Response{"200": {Description: "Audio", Content: map[string]*huma.MediaType{
			"audio/mpeg": {Schema: &huma.Schema{Type: "string", Format: "binary"}},
		}}}},
		func(ctx context.Context, in *TTSSpeakInput) (*huma.StreamResponse, error) {
			u := userFrom(ctx)
			text := strings.TrimSpace(in.Body.Text)
			if text == "" || utf8.RuneCountInString(text) > ttsMaxChars {
				return nil, huma.Error422UnprocessableEntity("文字太长")
			}
			saved, key, err := h.ttsProvider(ctx, u.ID)
			if err != nil {
				return nil, internal(h.d, err)
			}
			if saved == nil || key == "" {
				return nil, ttsError(ai.KindNotConfigured, "")
			}
			p := tts.Provider{BaseURL: saved.BaseURL, Model: saved.Model, APIKey: key}
			r := tts.Request{Text: text, Voice: defaultString(strings.TrimSpace(in.Body.Voice), saved.Voice),
				Speed: in.Body.Speed}
			cacheKey := tts.Key(p, r)
			audio, state := h.d.TTSCache.Get(cacheKey), "hit"
			if audio == nil {
				// Only requests that reach the service count against the limit.
				if !h.d.TTSLimit.Allow(u.ID) {
					return nil, ttsError(ai.KindRate, "")
				}
				state = "miss"
				if audio, err = h.d.TTS.Speak(ctx, p, r); err != nil {
					var e *ai.Error
					if errors.As(err, &e) {
						h.d.Log.Info("tts", "user", u.ID, "kind", e.Kind, "status", e.Status, "detail", e.Message)
						return nil, ttsError(e.Kind, e.Message)
					}
					return nil, ttsError(ai.KindUnknown, err.Error())
				}
				if err := h.d.TTSCache.Put(cacheKey, audio); err != nil {
					h.d.Log.Warn("tts cache", "err", err)
				}
			}
			return &huma.StreamResponse{Body: func(hc huma.Context) {
				_, w := humachi.Unwrap(hc)
				w.Header().Set("Content-Type", audio.ContentType)
				w.Header().Set("Content-Length", strconv.Itoa(len(audio.Data)))
				w.Header().Set("Cache-Control", "private, max-age=86400")
				w.Header().Set("X-TTS-Cache", state)
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write(audio.Data)
			}}, nil
		})
}

// ttsResolve fills a test request from the saved settings: empty fields use
// them, and with no key anywhere, the AI 助读 key for the same base URL.
func (h *handlers) ttsResolve(ctx context.Context, userID, baseURL, model, apiKey, voice string) (tts.Provider, string, error) {
	p := tts.Provider{BaseURL: strings.TrimSpace(baseURL), Model: strings.TrimSpace(model), APIKey: strings.TrimSpace(apiKey)}
	voice = strings.TrimSpace(voice)
	saved, key, err := h.ttsProvider(ctx, userID)
	if err != nil {
		return p, voice, err
	}
	if saved != nil {
		p.BaseURL = defaultString(p.BaseURL, saved.BaseURL)
		p.Model = defaultString(p.Model, saved.Model)
		voice = defaultString(voice, saved.Voice)
		if p.APIKey == "" && tts.NormalizeBaseURL(p.BaseURL) == saved.BaseURL {
			p.APIKey = key
		}
	}
	if p.APIKey == "" {
		aip, aiKey, err := h.provider(ctx, userID)
		if err != nil {
			return p, voice, err
		}
		if aip != nil && aiKey != "" && tts.NormalizeBaseURL(aip.BaseURL) == tts.NormalizeBaseURL(p.BaseURL) {
			p.APIKey = aiKey
		}
	}
	return p, voice, nil
}
