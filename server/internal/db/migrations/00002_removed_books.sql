-- +goose Up
-- Books the user removed from the shelf while the file stays in a library
-- directory. The scanner skips these paths so a rescan does not bring the
-- book back; uploading the same file again clears the entry.
CREATE TABLE removed_books (
    library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    file_path  TEXT NOT NULL,
    file_hash  TEXT NOT NULL,
    removed_at INTEGER NOT NULL,
    PRIMARY KEY (library_id, file_path)
);

-- +goose Down
DROP TABLE removed_books;
