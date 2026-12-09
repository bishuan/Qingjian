-- name: CreateLibrary :exec
INSERT INTO libraries (id, name, path, kind, shared, created_at) VALUES (?, ?, ?, ?, ?, ?);

-- name: Libraries :many
SELECT l.id, l.name, l.path, l.kind, l.shared, l.created_at,
    CAST(coalesce(l.last_scan_at, 0) AS INTEGER) AS last_scan_at, l.last_error,
    (SELECT count(*) FROM books b WHERE b.library_id = l.id AND b.missing = 0) AS book_count
FROM libraries l
ORDER BY l.created_at;

-- name: LibraryByID :one
SELECT l.id, l.name, l.path, l.kind, l.shared, l.created_at,
    CAST(coalesce(l.last_scan_at, 0) AS INTEGER) AS last_scan_at, l.last_error,
    (SELECT count(*) FROM books b WHERE b.library_id = l.id AND b.missing = 0) AS book_count
FROM libraries l
WHERE l.id = ?;

-- name: LibraryByPath :one
SELECT l.id, l.name, l.path, l.kind, l.shared, l.created_at,
    CAST(coalesce(l.last_scan_at, 0) AS INTEGER) AS last_scan_at, l.last_error,
    (SELECT count(*) FROM books b WHERE b.library_id = l.id AND b.missing = 0) AS book_count
FROM libraries l
WHERE l.path = ?;

-- name: DeleteLibrary :execrows
DELETE FROM libraries WHERE id = ?;

-- name: MarkScanned :exec
UPDATE libraries SET last_scan_at = ?, last_error = ? WHERE id = ?;

-- name: CreateJob :exec
INSERT INTO jobs (id, kind, payload, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?);

-- attempts counts transitions into running.
-- name: UpdateJob :exec
UPDATE jobs SET status = sqlc.arg(status), progress = sqlc.arg(progress), error = sqlc.arg(error),
    result = sqlc.arg(result), updated_at = sqlc.arg(updated_at),
    attempts = attempts + CASE WHEN sqlc.arg(status) = 'running' AND status <> 'running' THEN 1 ELSE 0 END
WHERE id = sqlc.arg(id);

-- name: LatestJob :one
SELECT id, kind, payload, status, progress, error, result, created_at, updated_at
FROM jobs WHERE kind = ? AND payload = ?
ORDER BY created_at DESC
LIMIT 1;

-- name: FailStaleJobs :exec
UPDATE jobs SET status = 'failed', error = 'interrupted by restart', updated_at = ?
WHERE status IN ('queued', 'running');
