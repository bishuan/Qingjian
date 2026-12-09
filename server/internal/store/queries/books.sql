-- name: BookIDByPath :one
SELECT id FROM books WHERE library_id = ? AND file_path = ?;

-- name: UpsertBook :exec
INSERT INTO books (id, library_id, type, format, title, authors, series, lang, direction, file_path, file_hash,
    size, mod_time, page_count, cover_id, meta_json, missing, added_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
ON CONFLICT(id) DO UPDATE SET library_id = excluded.library_id, type = excluded.type, format = excluded.format,
    title = excluded.title, authors = excluded.authors, series = excluded.series, lang = excluded.lang,
    direction = excluded.direction, file_path = excluded.file_path, file_hash = excluded.file_hash,
    size = excluded.size, mod_time = excluded.mod_time, page_count = excluded.page_count,
    cover_id = excluded.cover_id, meta_json = excluded.meta_json, missing = 0, updated_at = excluded.updated_at;

-- name: DeleteChapters :exec
DELETE FROM chapters WHERE book_id = ?;

-- name: InsertChapter :exec
INSERT INTO chapters (book_id, idx, title, href, page_count) VALUES (?, ?, ?, ?, ?);

-- name: LibraryFiles :many
SELECT id, file_path, size, mod_time, file_hash, missing FROM books WHERE library_id = ?;

-- name: BookByHash :one
SELECT b.id, b.library_id, b.type, b.format, b.title, b.authors, b.series, b.lang, b.direction,
    b.file_path, b.file_hash, b.size, b.mod_time, b.page_count, b.cover_id, b.meta_json, b.missing,
    b.added_at, b.updated_at, l.path AS library_dir
FROM books b JOIN libraries l ON l.id = b.library_id
WHERE b.file_hash = ?
ORDER BY b.missing, b.added_at
LIMIT 1;

-- name: BookByID :one
SELECT b.id, b.library_id, b.type, b.format, b.title, b.authors, b.series, b.lang, b.direction,
    b.file_path, b.file_hash, b.size, b.mod_time, b.page_count, b.cover_id, b.meta_json, b.missing,
    b.added_at, b.updated_at, l.path AS library_dir
FROM books b JOIN libraries l ON l.id = b.library_id
WHERE b.id = ?;

-- name: Chapters :many
SELECT idx, title, href, page_count FROM chapters WHERE book_id = ? ORDER BY idx;

-- name: MoveBook :exec
UPDATE books SET library_id = ?, file_path = ?, size = ?, mod_time = ?, missing = 0, updated_at = ? WHERE id = ?;

-- SetCoverIfMissing only fills an empty cover; RowsAffected says whether it did.
-- name: SetCoverIfMissing :execrows
UPDATE books SET cover_id = ?, updated_at = ? WHERE id = ? AND cover_id = '';

-- name: TouchBook :exec
UPDATE books SET size = ?, mod_time = ?, missing = 0 WHERE id = ?;

-- name: SetMissing :exec
UPDATE books SET missing = 1, updated_at = ? WHERE id = ?;

-- An empty type or query disables that filter. query matches a substring of
-- title, authors or series, ASCII case-insensitively (instr, so % and _ in
-- the query are literal).
-- name: ListBooks :many
SELECT b.id, b.library_id, b.type, b.format, b.title, b.authors, b.series, b.lang, b.direction,
    b.file_path, b.file_hash, b.size, b.mod_time, b.page_count, b.cover_id, b.meta_json, b.missing,
    b.added_at, b.updated_at, l.path AS library_dir,
    p.locator AS progress_locator, p.percent AS progress_percent, p.chapter AS progress_chapter,
    p.finished AS progress_finished, p.updated_at AS progress_updated_at
FROM books b
JOIN libraries l ON l.id = b.library_id
LEFT JOIN progress p ON p.book_id = b.id AND p.user_id = sqlc.arg(user_id)
WHERE b.missing = 0
  AND (CAST(sqlc.arg(type) AS TEXT) = '' OR b.type = sqlc.arg(type))
  AND (CAST(sqlc.arg(query) AS TEXT) = ''
       OR instr(lower(b.title), lower(sqlc.arg(query))) > 0
       OR instr(lower(b.authors), lower(sqlc.arg(query))) > 0
       OR instr(lower(b.series), lower(sqlc.arg(query))) > 0)
ORDER BY coalesce(p.updated_at, 0) DESC, b.added_at DESC, b.title;

-- name: SetBookType :execrows
UPDATE books SET type = ?, updated_at = ? WHERE id = ?;

-- name: TypeCounts :many
SELECT type, count(*) AS n FROM books WHERE missing = 0 GROUP BY type;

-- name: DeleteBook :execrows
DELETE FROM books WHERE id = ?;

-- name: CoverInUse :one
SELECT count(*) FROM books WHERE cover_id = ?;

-- name: AddRemovedBook :exec
INSERT INTO removed_books (library_id, file_path, file_hash, removed_at) VALUES (?, ?, ?, ?)
ON CONFLICT(library_id, file_path) DO UPDATE SET file_hash = excluded.file_hash, removed_at = excluded.removed_at;

-- name: RemovedPaths :many
SELECT file_path FROM removed_books WHERE library_id = ?;

-- name: ClearRemovedBook :exec
DELETE FROM removed_books WHERE library_id = ? AND file_path = ?;
