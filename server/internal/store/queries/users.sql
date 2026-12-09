-- name: CountUsers :one
SELECT count(*) FROM users;

-- name: CreateUser :exec
INSERT INTO users (id, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?);

-- name: UserByName :one
SELECT id, name, password_hash, role, created_at FROM users WHERE name = ?;

-- name: UserByID :one
SELECT id, name, password_hash, role, created_at FROM users WHERE id = ?;

-- name: CreateSession :exec
INSERT INTO sessions (token_hash, user_id, user_agent, created_at, last_seen_at, expires_at)
VALUES (?, ?, ?, ?, ?, ?);

-- name: SessionUser :one
SELECT u.id, u.name, u.password_hash, u.role, u.created_at
FROM sessions s JOIN users u ON u.id = s.user_id
WHERE s.token_hash = ? AND s.expires_at > ?;

-- name: DeleteSession :exec
DELETE FROM sessions WHERE token_hash = ?;

-- name: PurgeExpiredSessions :exec
DELETE FROM sessions WHERE expires_at <= ?;

-- name: Setting :one
SELECT value FROM settings WHERE key = ?;

-- name: SetSetting :exec
INSERT INTO settings (key, value) VALUES (?, ?)
ON CONFLICT(key) DO UPDATE SET value = excluded.value;
