-- +goose Up
-- Sync change log (技术方案 §8). One row per changed record and user: a write
-- moves the record's row to a new, higher seq (delete + insert, so seq only
-- grows). A client keeps the highest seq it has pulled as its cursor and
-- asks for what came after it; the record itself (with its tombstone, when
-- deleted) is read from its own table at pull time. user_id '' marks a
-- change every user sees (a book added to or removed from a library).
CREATE TABLE sync_changes (
    seq        INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL,
    entity     TEXT NOT NULL CHECK (entity IN ('progress', 'bookmark', 'annotation', 'idea', 'book')),
    entity_id  TEXT NOT NULL,
    changed_at INTEGER NOT NULL,
    UNIQUE (user_id, entity, entity_id)
);
CREATE INDEX sync_changes_user ON sync_changes(user_id, seq);

-- Bookmarks carry what the phone shows for them.
ALTER TABLE bookmarks ADD COLUMN chapter TEXT NOT NULL DEFAULT '';
ALTER TABLE bookmarks ADD COLUMN percent REAL NOT NULL DEFAULT 0;
ALTER TABLE bookmarks ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
UPDATE bookmarks SET created_at = updated_at;

-- Everything written before this migration is one change each, oldest first.
INSERT INTO sync_changes (user_id, entity, entity_id, changed_at)
SELECT user_id, entity, entity_id, changed_at FROM (
    SELECT user_id, 'progress' AS entity, book_id AS entity_id, updated_at AS changed_at FROM progress
    UNION ALL SELECT user_id, 'bookmark', id, updated_at FROM bookmarks
    UNION ALL SELECT user_id, 'annotation', id, updated_at FROM annotations
    UNION ALL SELECT user_id, 'idea', id, updated_at FROM ideas
) ORDER BY changed_at;

-- +goose Down
DROP TABLE sync_changes;
ALTER TABLE bookmarks DROP COLUMN created_at;
ALTER TABLE bookmarks DROP COLUMN percent;
ALTER TABLE bookmarks DROP COLUMN chapter;
