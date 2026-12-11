-- AI reading help: the per-user provider (encrypted key) and the answer cache.

-- name: AIProvider :one
SELECT id, base_url, model, api_key_enc, key_last4, vision_model, api, updated_at
FROM ai_providers WHERE user_id = ?;

-- name: SaveAIProvider :exec
INSERT INTO ai_providers (id, user_id, base_url, model, api_key_enc, key_last4, api, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id) DO UPDATE SET base_url = excluded.base_url, model = excluded.model,
    api_key_enc = excluded.api_key_enc, key_last4 = excluded.key_last4, api = excluded.api,
    updated_at = excluded.updated_at;

-- name: SetAIProviderAPI :execrows
-- Remembers the protocol an auto-mode request found, unless the settings
-- changed since (base URL and model still the ones asked).
UPDATE ai_providers SET api = ? WHERE user_id = ? AND base_url = ? AND model = ? AND api = 'auto';

-- name: DeleteAIProvider :execrows
DELETE FROM ai_providers WHERE user_id = ?;

-- name: AICache :one
SELECT result FROM ai_cache WHERE key = ? AND created_at >= ?;

-- name: PutAICache :exec
INSERT INTO ai_cache (key, result, created_at) VALUES (?, ?, ?)
ON CONFLICT(key) DO UPDATE SET result = excluded.result, created_at = excluded.created_at;

-- name: PruneAICache :execrows
DELETE FROM ai_cache WHERE created_at < ?;
