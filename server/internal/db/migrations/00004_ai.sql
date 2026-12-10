-- +goose Up
-- AI 助读 (PRD §4.4, 技术方案 §7.3 / §9). One OpenAI-compatible provider per
-- user; the API key is AES-256-GCM encrypted with the server's master key
-- (internal/secret), bound to the user id, and never returned to clients:
-- they see only key_last4.
CREATE TABLE ai_providers (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    base_url     TEXT NOT NULL,
    model        TEXT NOT NULL,
    api_key_enc  TEXT NOT NULL,
    key_last4    TEXT NOT NULL DEFAULT '',
    vision_model TEXT NOT NULL DEFAULT '',     -- for comic translation (M3)
    updated_at   INTEGER NOT NULL
);

-- Answers already paid for: key = sha256(user, base URL, model, messages).
-- The same question on the same passage is served from here.
CREATE TABLE ai_cache (
    key        TEXT PRIMARY KEY,
    result     TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE INDEX ai_cache_created ON ai_cache(created_at);

-- +goose Down
DROP TABLE ai_cache;
DROP TABLE ai_providers;
