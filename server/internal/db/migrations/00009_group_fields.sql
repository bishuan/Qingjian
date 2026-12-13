-- +goose Up
-- Shelf groups merge field by field (技术方案 §8.3): the name and the
-- position each carry their own stamp, so a rename on one device and a
-- reorder on another both survive.
ALTER TABLE shelf_groups ADD COLUMN name_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shelf_groups ADD COLUMN position_at INTEGER NOT NULL DEFAULT 0;
UPDATE shelf_groups SET name_at = updated_at, position_at = updated_at;

-- +goose Down
ALTER TABLE shelf_groups DROP COLUMN position_at;
ALTER TABLE shelf_groups DROP COLUMN name_at;
