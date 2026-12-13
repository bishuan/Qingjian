-- Highlights, notes, AI explanations (annotations) and ideas. Every query is scoped to one user.

-- The id may come from the client. Last writer wins on updated_at; an id that
-- belongs to another user (or another book) updates nothing. Saving revives a
-- tombstoned row when the save is newer than the delete.
-- name: SaveAnnotation :execrows
INSERT INTO annotations (id, user_id, book_id, kind, locator, chapter, quote, body, color, tags, position,
    created_at, updated_at, text_at, color_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, locator = excluded.locator, chapter = excluded.chapter,
    quote = excluded.quote, body = excluded.body, color = excluded.color, tags = excluded.tags,
    position = excluded.position, updated_at = excluded.updated_at, text_at = excluded.text_at,
    color_at = excluded.color_at, deleted_at = NULL
WHERE annotations.user_id = excluded.user_id AND annotations.book_id = excluded.book_id
  AND excluded.updated_at >= annotations.updated_at;

-- name: AnnotationByID :one
SELECT a.id, a.book_id, a.kind, a.locator, a.chapter, a.quote, a.body, a.color, a.tags, a.position,
    a.created_at, a.updated_at, a.deleted_at, a.text_at, a.color_at, b.title AS book_title
FROM annotations a JOIN books b ON b.id = a.book_id
WHERE a.id = ? AND a.user_id = ?;

-- Empty filters are ignored. query matches the passage, the thought, the
-- chapter, the tags or the book title (instr: ASCII case-insensitive,
-- % and _ literal).
-- name: ListAnnotations :many
SELECT a.id, a.book_id, a.kind, a.locator, a.chapter, a.quote, a.body, a.color, a.tags, a.position,
    a.created_at, a.updated_at, a.text_at, a.color_at, b.title AS book_title
FROM annotations a JOIN books b ON b.id = a.book_id
WHERE a.user_id = sqlc.arg(user_id) AND a.deleted_at IS NULL
  AND (CAST(sqlc.arg(book_id) AS TEXT) = '' OR a.book_id = sqlc.arg(book_id))
  AND (CAST(sqlc.arg(kind) AS TEXT) = '' OR a.kind = sqlc.arg(kind))
  AND (CAST(sqlc.arg(query) AS TEXT) = ''
       OR instr(lower(a.quote), lower(sqlc.arg(query))) > 0
       OR instr(lower(a.body), lower(sqlc.arg(query))) > 0
       OR instr(lower(a.chapter), lower(sqlc.arg(query))) > 0
       OR instr(lower(a.tags), lower(sqlc.arg(query))) > 0
       OR instr(lower(b.title), lower(sqlc.arg(query))) > 0)
ORDER BY a.created_at DESC, a.id DESC;

-- name: DeleteAnnotation :execrows
UPDATE annotations SET deleted_at = sqlc.arg(now), updated_at = sqlc.arg(now)
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id) AND deleted_at IS NULL;

-- name: SaveIdea :execrows
INSERT INTO ideas (id, user_id, book_id, kind, body, locator, chapter, quote, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET book_id = excluded.book_id, kind = excluded.kind, body = excluded.body,
    locator = excluded.locator, chapter = excluded.chapter, quote = excluded.quote,
    updated_at = excluded.updated_at, deleted_at = NULL
WHERE ideas.user_id = excluded.user_id AND excluded.updated_at >= ideas.updated_at;

-- name: IdeaByID :one
SELECT i.id, i.book_id, i.kind, i.body, i.locator, i.chapter, i.quote, i.created_at, i.updated_at,
    i.deleted_at, coalesce(b.title, '') AS book_title
FROM ideas i LEFT JOIN books b ON b.id = i.book_id
WHERE i.id = ? AND i.user_id = ?;

-- name: ListIdeas :many
SELECT i.id, i.book_id, i.kind, i.body, i.locator, i.chapter, i.quote, i.created_at, i.updated_at,
    coalesce(b.title, '') AS book_title
FROM ideas i LEFT JOIN books b ON b.id = i.book_id
WHERE i.user_id = sqlc.arg(user_id) AND i.deleted_at IS NULL
  AND (CAST(sqlc.arg(book_id) AS TEXT) = '' OR i.book_id = sqlc.arg(book_id))
  AND (CAST(sqlc.arg(query) AS TEXT) = ''
       OR instr(lower(i.body), lower(sqlc.arg(query))) > 0
       OR instr(lower(i.quote), lower(sqlc.arg(query))) > 0
       OR instr(lower(coalesce(b.title, '')), lower(sqlc.arg(query))) > 0)
ORDER BY i.created_at DESC, i.id DESC;

-- name: DeleteIdea :execrows
UPDATE ideas SET deleted_at = sqlc.arg(now), updated_at = sqlc.arg(now)
WHERE id = sqlc.arg(id) AND user_id = sqlc.arg(user_id) AND deleted_at IS NULL;
