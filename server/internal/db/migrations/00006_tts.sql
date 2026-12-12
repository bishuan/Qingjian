-- +goose Up
-- 听书 cloud voices (PRD §4.5, 技术方案 §10): one OpenAI-compatible speech
-- endpoint per user (POST {base_url}/audio/speech). The API key is sealed
-- like the AI key (internal/secret, bound to the user id) and never returned:
-- clients see only key_last4. Synthesized audio is cached in files under
-- <cache dir>/tts, not in the database.
CREATE TABLE tts_providers (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    base_url    TEXT NOT NULL,
    model       TEXT NOT NULL,
    voice       TEXT NOT NULL,
    api_key_enc TEXT NOT NULL,
    key_last4   TEXT NOT NULL DEFAULT '',
    updated_at  INTEGER NOT NULL
);

-- +goose Down
DROP TABLE tts_providers;
