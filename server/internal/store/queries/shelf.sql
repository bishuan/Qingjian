-- Shelf groups and the books in them, and the preferences that follow a
-- follow a user across devices. Every query is scoped to one user.

-- The id may come from the client. Last writer wins on updated_at (the
-- caller merges the fields first, see api.mergeGroup); an id owned by
-- another user updates nothing; a newer save revives a tombstone.
-- name: SaveGroup :execrows
INSERT INTO shelf_groups (id, user_id, name, position, created_at, updated_at, name_at, position_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET name = excluded.name, position = excluded.position,
    updated_at = excluded.updated_at, name_at = excluded.name_at, position_at = excluded.position_at,
    deleted_at = NULL
WHERE shelf_groups.user_id = excluded.user_id AND excluded.updated_at >= shelf_groups.updated_at;

-- name: GroupByID :one
SELECT id, user_id, name, position, created_at, updated_at, deleted_at, name_at, position_at FROM shelf_groups WHERE id = ?;

-- name: ListGroups :many
SELECT id, name, position, created_at, updated_at, name_at, position_at FROM shelf_groups
WHERE user_id = ? AND deleted_at IS NULL
ORDER BY position, created_at, id;

-- name: DeleteGroup :execrows
UPDATE shelf_groups SET deleted_at = sqlc.arg(now), updated_at = sqlc.arg(now)
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id) AND deleted_at IS NULL;

-- name: MaxGroupPosition :one
SELECT CAST(coalesce(max(position), 0) AS REAL) AS position FROM shelf_groups
WHERE user_id = ? AND deleted_at IS NULL;

-- Adding (deleted = NULL) or removing (deleted = the time) a book: last
-- writer wins per (group, book).
-- name: SetMember :execrows
INSERT INTO shelf_members (user_id, group_id, book_id, updated_at, deleted_at)
VALUES (?, ?, ?, ?, ?)
ON CONFLICT(user_id, group_id, book_id) DO UPDATE SET updated_at = excluded.updated_at,
    deleted_at = excluded.deleted_at
WHERE excluded.updated_at > shelf_members.updated_at;

-- name: MemberRow :one
SELECT updated_at, deleted_at FROM shelf_members WHERE user_id = ? AND group_id = ? AND book_id = ?;

-- The books in the user's live groups.
-- name: ListMembers :many
SELECT m.group_id, m.book_id FROM shelf_members m
JOIN shelf_groups g ON g.id = m.group_id AND g.user_id = m.user_id AND g.deleted_at IS NULL
WHERE m.user_id = ? AND m.deleted_at IS NULL
ORDER BY m.updated_at;

-- name: PurgeGroupTombstones :exec
DELETE FROM shelf_groups WHERE deleted_at < ?;

-- name: PurgeMemberTombstones :exec
DELETE FROM shelf_members WHERE deleted_at < ?;

-- Last writer wins per key; on a tie what is stored stays.
-- name: SavePref :execrows
INSERT INTO user_prefs (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
WHERE excluded.updated_at > user_prefs.updated_at;

-- name: PrefRow :one
SELECT value, updated_at FROM user_prefs WHERE user_id = ? AND key = ?;

-- name: ListPrefs :many
SELECT key, value, updated_at FROM user_prefs WHERE user_id = ? ORDER BY key;
