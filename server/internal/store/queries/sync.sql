-- Sync change log (architecture section 8): see migration 00007.

-- name: ForgetChange :exec
DELETE FROM sync_changes WHERE user_id = ? AND entity = ? AND entity_id = ?;

-- name: InsertChange :one
INSERT INTO sync_changes (user_id, entity, entity_id, changed_at) VALUES (?, ?, ?, ?) RETURNING seq;

-- Changes a user sees after a cursor: their own and the shared ones ('').
-- name: ChangesSince :many
SELECT seq, user_id, entity, entity_id FROM sync_changes
WHERE (user_id = sqlc.arg(user_id) OR user_id = '') AND seq > sqlc.arg(since)
ORDER BY seq
LIMIT sqlc.arg(lim);

-- name: SyncCursor :one
SELECT CAST(coalesce(max(seq), 0) AS INTEGER) AS cursor FROM sync_changes WHERE user_id = ? OR user_id = '';

-- The highest seq among the changes a tombstone purge removes: a cursor
-- below it may have missed a delete, so that client starts over.
-- name: PurgeableMaxSeq :one
SELECT CAST(coalesce(max(seq), 0) AS INTEGER) AS seq FROM sync_changes c
WHERE (c.entity = 'annotation' AND c.entity_id IN (SELECT xa.id FROM annotations xa WHERE xa.deleted_at < sqlc.arg(before)))
   OR (c.entity = 'idea' AND c.entity_id IN (SELECT xi.id FROM ideas xi WHERE xi.deleted_at < sqlc.arg(before)))
   OR (c.entity = 'bookmark' AND c.entity_id IN (SELECT xb.id FROM bookmarks xb WHERE xb.deleted_at < sqlc.arg(before)))
   OR (c.entity = 'group' AND c.entity_id IN (SELECT xg.id FROM shelf_groups xg WHERE xg.deleted_at < sqlc.arg(before)))
   OR (c.entity = 'member' AND c.entity_id IN (SELECT xm.group_id || '|' || xm.book_id FROM shelf_members xm
                                                 WHERE xm.user_id = c.user_id AND xm.deleted_at < sqlc.arg(before)))
   OR (c.entity = 'book' AND c.changed_at < sqlc.arg(before) AND c.entity_id NOT IN (SELECT xk.id FROM books xk))
   OR (c.entity = 'progress' AND c.changed_at < sqlc.arg(before)
       AND NOT EXISTS (SELECT 1 FROM progress p WHERE p.user_id = c.user_id AND p.book_id = c.entity_id));

-- name: PurgeChanges :exec
DELETE FROM sync_changes
WHERE (entity = 'annotation' AND entity_id IN (SELECT xa.id FROM annotations xa WHERE xa.deleted_at < sqlc.arg(before)))
   OR (entity = 'idea' AND entity_id IN (SELECT xi.id FROM ideas xi WHERE xi.deleted_at < sqlc.arg(before)))
   OR (entity = 'bookmark' AND entity_id IN (SELECT xb.id FROM bookmarks xb WHERE xb.deleted_at < sqlc.arg(before)))
   OR (entity = 'group' AND entity_id IN (SELECT xg.id FROM shelf_groups xg WHERE xg.deleted_at < sqlc.arg(before)))
   OR (entity = 'member' AND entity_id IN (SELECT xm.group_id || '|' || xm.book_id FROM shelf_members xm
                                             WHERE xm.user_id = sync_changes.user_id AND xm.deleted_at < sqlc.arg(before)))
   OR (entity = 'book' AND changed_at < sqlc.arg(before) AND entity_id NOT IN (SELECT xk.id FROM books xk))
   OR (entity = 'progress' AND changed_at < sqlc.arg(before)
       AND NOT EXISTS (SELECT 1 FROM progress p WHERE p.user_id = sync_changes.user_id AND p.book_id = sync_changes.entity_id));

-- name: PurgeAnnotationTombstones :exec
DELETE FROM annotations WHERE deleted_at < ?;

-- name: PurgeIdeaTombstones :exec
DELETE FROM ideas WHERE deleted_at < ?;

-- name: PurgeBookmarkTombstones :exec
DELETE FROM bookmarks WHERE deleted_at < ?;

-- name: BookmarkByID :one
SELECT id, book_id, locator, label, chapter, percent, created_at, updated_at, deleted_at
FROM bookmarks WHERE id = ? AND user_id = ?;

-- name: SyncBook :one
SELECT id, title, file_hash, format, type, missing, updated_at FROM books WHERE id = ?;
