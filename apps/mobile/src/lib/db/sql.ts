/**
 * The few synchronous SQLite calls the repository needs. On the phone they
 * map to expo-sqlite (expo.ts); the unit tests run the same repository on
 * Node's built-in node:sqlite.
 */
export type SqlValue = string | number | null

export interface SqlDb {
  exec(sql: string): void
  run(sql: string, ...params: SqlValue[]): { changes: number }
  all<T>(sql: string, ...params: SqlValue[]): T[]
  get<T>(sql: string, ...params: SqlValue[]): T | undefined
  /** Runs `fn` in a transaction (rolled back when it throws). */
  transaction(fn: () => void): void
}

/** Schema migrations, in order; PRAGMA user_version counts the ones applied. */
export const MIGRATIONS: string[] = [
  `
CREATE TABLE books (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  format TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  authors TEXT NOT NULL DEFAULT '[]',
  lang TEXT NOT NULL DEFAULT '',
  series TEXT NOT NULL DEFAULT '',
  series_index TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  publisher TEXT NOT NULL DEFAULT '',
  subjects TEXT NOT NULL DEFAULT '[]',
  direction TEXT NOT NULL DEFAULT 'ltr',
  page_count INTEGER NOT NULL DEFAULT 0,
  size INTEGER NOT NULL DEFAULT 0,
  file_name TEXT NOT NULL,
  file TEXT NOT NULL,
  cover TEXT NOT NULL DEFAULT '',
  added_at INTEGER NOT NULL,
  opened_at INTEGER NOT NULL DEFAULT 0,
  server_id TEXT,
  server_url TEXT
);
CREATE TABLE comic_pages (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  file TEXT NOT NULL,
  width INTEGER NOT NULL DEFAULT 0,
  height INTEGER NOT NULL DEFAULT 0,
  chapter INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, idx)
);
CREATE TABLE comic_chapters (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  title TEXT NOT NULL,
  start INTEGER NOT NULL,
  page_count INTEGER NOT NULL,
  PRIMARY KEY (book_id, idx)
);
CREATE TABLE progress (
  book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  locator TEXT NOT NULL,
  percent REAL NOT NULL,
  chapter TEXT NOT NULL DEFAULT '',
  finished INTEGER NOT NULL DEFAULT 0,
  device_id TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  synced_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE bookmarks (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  locator TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  chapter TEXT NOT NULL DEFAULT '',
  percent REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);
CREATE TABLE annotations (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  locator TEXT NOT NULL,
  chapter TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT 'teal',
  tags TEXT NOT NULL DEFAULT '[]',
  position REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  synced_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX annotations_book ON annotations(book_id);
CREATE TABLE ideas (
  id TEXT PRIMARY KEY,
  book_id TEXT REFERENCES books(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'text',
  body TEXT NOT NULL,
  locator TEXT NOT NULL DEFAULT '',
  chapter TEXT NOT NULL DEFAULT '',
  quote TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  synced_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE reading_time (
  day TEXT NOT NULL,
  book_id TEXT NOT NULL,
  seconds INTEGER NOT NULL,
  PRIMARY KEY (day, book_id)
);
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  // 2: bookmarks sync too (M4).
  `
ALTER TABLE bookmarks ADD COLUMN synced_at INTEGER NOT NULL DEFAULT 0;
`,
  // 3: AI 教学 (lib/teach): the book's text, 备课 notes and outline, lessons and answers.
  `
CREATE TABLE teach_courses (
  book_id TEXT PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  prompt_version INTEGER NOT NULL DEFAULT 1,
  model TEXT NOT NULL DEFAULT '',
  chars INTEGER NOT NULL DEFAULT 0,
  sections INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ready_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE teach_sections (
  book_id TEXT NOT NULL REFERENCES teach_courses(book_id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  chapter TEXT NOT NULL DEFAULT '',
  cfi TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  PRIMARY KEY (book_id, idx)
);
CREATE TABLE teach_chunks (
  book_id TEXT NOT NULL REFERENCES teach_courses(book_id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  parts TEXT NOT NULL,
  chapter TEXT NOT NULL DEFAULT '',
  chars INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  digest TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, idx)
);
CREATE TABLE teach_plans (
  book_id TEXT NOT NULL REFERENCES teach_courses(book_id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  chunks TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  result TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (book_id, idx)
);
CREATE TABLE teach_lessons (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES teach_courses(book_id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  unit_idx INTEGER NOT NULL,
  unit_title TEXT NOT NULL,
  title TEXT NOT NULL,
  goals TEXT NOT NULL DEFAULT '[]',
  points TEXT NOT NULL DEFAULT '[]',
  chunks TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'todo',
  script TEXT NOT NULL DEFAULT '',
  cursor TEXT NOT NULL DEFAULT '',
  attempt INTEGER NOT NULL DEFAULT 0,
  score REAL NOT NULL DEFAULT -1,
  started_at INTEGER NOT NULL DEFAULT 0,
  finished_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX teach_lessons_book ON teach_lessons(book_id, idx);
CREATE TABLE teach_answers (
  id TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL REFERENCES teach_lessons(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  segment INTEGER NOT NULL,
  question TEXT NOT NULL,
  response TEXT NOT NULL,
  correct INTEGER NOT NULL,
  score REAL NOT NULL,
  feedback TEXT NOT NULL DEFAULT '',
  answer TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  reviewed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX teach_answers_book ON teach_answers(book_id);
`,
  // 4: sync, part 2 (M4): shelf groups and their books, synced reader preferences,
  // reading time pushed per device (and other devices' pulled), per-field stamps on
  // annotations. A member's book_id is the local book id, or 'srv:' + the server's
  // id for a book not (yet) on the phone.
  `
CREATE TABLE shelf_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  position REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  synced_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE shelf_members (
  group_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  synced_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, book_id)
);
CREATE TABLE prefs (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  synced_at INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE reading_time ADD COLUMN synced_seconds INTEGER NOT NULL DEFAULT 0;
CREATE TABLE reading_remote (
  device_id TEXT NOT NULL,
  book_ref TEXT NOT NULL,
  day TEXT NOT NULL,
  seconds INTEGER NOT NULL,
  PRIMARY KEY (device_id, book_ref, day)
);
ALTER TABLE annotations ADD COLUMN text_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE annotations ADD COLUMN color_at INTEGER NOT NULL DEFAULT 0;
UPDATE annotations SET text_at = updated_at, color_at = updated_at;
`,
  // 5: shelf groups merge field by field (M4): the name and the position each carry
  // their own stamp, so a rename here and a reorder on another device both survive.
  `
ALTER TABLE shelf_groups ADD COLUMN name_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shelf_groups ADD COLUMN position_at INTEGER NOT NULL DEFAULT 0;
UPDATE shelf_groups SET name_at = updated_at, position_at = updated_at;
`,
  // 6: 系列 — a book filed in a series at import (in_series), under the middle
  // level the user named (volume: a 卷, a 季, a character).
  `
ALTER TABLE books ADD COLUMN volume TEXT NOT NULL DEFAULT '';
ALTER TABLE books ADD COLUMN in_series INTEGER NOT NULL DEFAULT 0;
`,
]

/** Brings a database to the latest schema. */
export function migrate(db: SqlDb): void {
  db.exec('PRAGMA foreign_keys = ON')
  const version = db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!)
      db.exec(`PRAGMA user_version = ${v + 1}`)
    })
  }
}
