-- name: GetProgress :one
SELECT locator, percent, chapter, device_id, finished, updated_at
FROM progress WHERE user_id = ? AND book_id = ?;

-- Last writer wins on updated_at: an older update leaves the row alone.
-- name: SaveProgress :execrows
INSERT INTO progress (user_id, book_id, locator, percent, chapter, device_id, finished, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id, book_id) DO UPDATE SET locator = excluded.locator, percent = excluded.percent,
    chapter = excluded.chapter, device_id = excluded.device_id, finished = excluded.finished,
    updated_at = excluded.updated_at
WHERE excluded.updated_at >= progress.updated_at;

-- REST saves add to the device's row (a progress save carries the seconds
-- read since the last one).
-- name: AddReadingTime :exec
INSERT INTO reading_time (user_id, device_id, book_id, day, seconds, updated_at) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id, device_id, book_id, day) DO UPDATE SET seconds = seconds + excluded.seconds,
    updated_at = excluded.updated_at;

-- A device's own total for a book and day (sync push): the larger total
-- wins, so a retried or repeated push never counts twice.
-- name: SetReadingTime :execrows
INSERT INTO reading_time (user_id, device_id, book_id, day, seconds, updated_at) VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT(user_id, device_id, book_id, day) DO UPDATE SET seconds = excluded.seconds,
    updated_at = excluded.updated_at
WHERE excluded.seconds > reading_time.seconds;

-- name: ReadingTimeRow :one
SELECT seconds, updated_at FROM reading_time WHERE user_id = ? AND device_id = ? AND book_id = ? AND day = ?;

-- name: ReadingDays :many
SELECT day, CAST(sum(seconds) AS INTEGER) AS seconds FROM reading_time WHERE user_id = ? GROUP BY day;

-- name: Bookmarks :many
SELECT id, book_id, locator, label, chapter, percent, created_at, updated_at FROM bookmarks
WHERE user_id = ? AND book_id = ? AND deleted_at IS NULL
ORDER BY updated_at;

-- The id may come from the client; an id owned by another user (or another
-- book) updates nothing. Last writer wins on updated_at; a newer save revives
-- a tombstone.
-- name: SaveBookmark :execrows
INSERT INTO bookmarks (id, user_id, book_id, locator, label, chapter, percent, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET locator = excluded.locator, label = excluded.label, chapter = excluded.chapter,
    percent = excluded.percent, updated_at = excluded.updated_at, deleted_at = NULL
WHERE bookmarks.user_id = excluded.user_id AND bookmarks.book_id = excluded.book_id
  AND excluded.updated_at >= bookmarks.updated_at;

-- name: DeleteBookmark :execrows
UPDATE bookmarks SET deleted_at = sqlc.arg(now), updated_at = sqlc.arg(now)
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id) AND deleted_at IS NULL;
