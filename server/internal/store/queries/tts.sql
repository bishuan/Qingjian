-- Listening (TTS) cloud voice: the per-user OpenAI-compatible speech endpoint (encrypted key).

-- name: TTSProvider :one
SELECT base_url, model, voice, api_key_enc, key_last4, updated_at
FROM tts_providers WHERE user_id = ?;

-- name: SaveTTSProvider :exec
INSERT INTO tts_providers (id, user_id, base_url, model, voice, api_key_enc, key_last4, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id) DO UPDATE SET base_url = excluded.base_url, model = excluded.model,
    voice = excluded.voice, api_key_enc = excluded.api_key_enc, key_last4 = excluded.key_last4,
    updated_at = excluded.updated_at;

-- name: DeleteTTSProvider :execrows
DELETE FROM tts_providers WHERE user_id = ?;
