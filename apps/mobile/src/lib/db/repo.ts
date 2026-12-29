/**
 * The local library: books, reading progress, bookmarks, highlights / notes,
 * ideas, reading time and settings in SQLite on the phone. Everything the
 * App shows comes from here; nothing needs a server.
 *
 * Annotations and ideas follow the server's M2 rules (server/internal/store
 * and api/notes.go) so a later sync can merge them: client UUIDv7 ids, kind
 * derived from the body, cleaned tags, last writer wins on updatedAt, and
 * deletes leave tombstones.
 */
import type {
  Annotation,
  AnnotationInput,
  Book,
  BookFormat,
  BookType,
  HighlightColor,
  Idea,
  IdeaInput,
  ProgressView,
} from '@qingjian/api'
import { localDay, newId } from '@qingjian/core'
import type { SqlDb, SqlValue } from './sql'
import { migrate } from './sql'

/** A book on the phone: the shelf's Book plus where its files are. */
export interface LocalBook extends Book {
  hash: string
  seriesIndex: string
  description: string
  publisher: string
  subjects: string[]
  size: number
  /** Original file name (a TXT book's title and the reader's format hint come from it). */
  fileName: string
  /** Book file, relative to the App's document directory, or its URI in a picked folder. */
  file: string
  /** Cover image, relative to the document directory ('' = generated cover). */
  cover: string
  openedAt: number
  /** The book's id on the sync server, when it came from (or was matched with) one. */
  serverId: string | null
  serverUrl: string | null
}

export interface NewBook {
  id?: string
  hash: string
  format: BookFormat
  type: BookType
  title: string
  authors: string[]
  lang: string
  series: string
  seriesIndex: string
  description: string
  publisher: string
  subjects: string[]
  direction: 'ltr' | 'rtl' | 'ttb'
  pageCount: number
  size: number
  fileName: string
  file: string
  cover: string
  serverId?: string | null
  serverUrl?: string | null
  /** 系列: filed in the series `series` at import, under the middle level `volume`. */
  volume?: string
  inSeries?: boolean
}

export interface ComicPage {
  index: number
  /** Page image, relative to the document directory. */
  file: string
  width: number
  height: number
  chapter: number
}

export interface ComicChapterRow {
  title: string
  start: number
  pageCount: number
}

export interface ProgressInput {
  locator: string
  percent: number
  chapter: string
  deviceId: string
  readSeconds: number
  day: string
  updatedAt: number
}

export interface Bookmark {
  id: string
  bookId: string
  locator: string
  label: string
  chapter: string
  percent: number
  createdAt: number
  updatedAt: number
}

export interface ReadingStats {
  todaySeconds: number
  weekSeconds: number
  streakDays: number
}

/** A 书架分组 with the books of it that are on this phone. */
export interface ShelfGroup {
  id: string
  name: string
  position: number
  bookIds: string[]
}

/** Prefix of a group member whose book is on the server but not on the phone. */
export const SERVER_BOOK = 'srv:'

/** The server's tag rules: no leading #, single spaces, ≤ 32 characters, unique, ≤ 20. */
export function cleanTags(tags: string[] | undefined): string[] {
  const out: string[] = []
  for (const t of tags ?? []) {
    let v = t.trim().replace(/^#/, '').split(/\s+/).filter(Boolean).join(' ')
    if ([...v].length > 32) v = [...v].slice(0, 32).join('')
    if (v && !out.includes(v)) out.push(v)
  }
  return out.slice(0, 20)
}

/** highlight / note from the body; an AI explanation stays one. */
export const normalizeKind = (kind: string | undefined, body: string | undefined): Annotation['kind'] =>
  kind === 'ai' ? 'ai' : body?.trim() ? 'note' : 'highlight'

/** A client clock more than five minutes ahead cannot win forever. */
export const clientTime = (ms: number | undefined, now: number): number =>
  !ms ? now : ms > now + 5 * 60_000 ? now : ms

const COLORS: HighlightColor[] = ['teal', 'amber', 'blue', 'rose']
const json = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

type BookRow = {
  id: string
  hash: string
  format: BookFormat
  type: BookType
  title: string
  authors: string
  lang: string
  series: string
  series_index: string
  volume: string
  in_series: number
  description: string
  publisher: string
  subjects: string
  direction: 'ltr' | 'rtl' | 'ttb'
  page_count: number
  size: number
  file_name: string
  file: string
  cover: string
  added_at: number
  opened_at: number
  server_id: string | null
  server_url: string | null
  p_locator: string | null
  p_percent: number | null
  p_chapter: string | null
  p_finished: number | null
  p_updated_at: number | null
}

const BOOK_SELECT = `SELECT b.*, p.locator AS p_locator, p.percent AS p_percent, p.chapter AS p_chapter,
  p.finished AS p_finished, p.updated_at AS p_updated_at
FROM books b LEFT JOIN progress p ON p.book_id = b.id`

function toBook(r: BookRow): LocalBook {
  const progress: ProgressView | undefined =
    r.p_locator !== null
      ? {
          locator: r.p_locator,
          percent: r.p_percent ?? 0,
          chapter: r.p_chapter ?? '',
          finished: !!r.p_finished,
          updatedAt: r.p_updated_at ?? 0,
        }
      : undefined
  return {
    id: r.id,
    hash: r.hash,
    format: r.format,
    type: r.type,
    title: r.title,
    authors: json<string[]>(r.authors, []),
    lang: r.lang,
    series: r.series,
    volume: r.volume ?? '',
    inSeries: !!r.in_series,
    seriesIndex: r.series_index,
    description: r.description,
    publisher: r.publisher,
    subjects: json<string[]>(r.subjects, []),
    direction: r.direction,
    pageCount: r.page_count,
    size: r.size,
    fileName: r.file_name,
    file: r.file,
    cover: r.cover,
    hasCover: !!r.cover,
    addedAt: r.added_at,
    openedAt: r.opened_at,
    uploaded: true,
    serverId: r.server_id,
    serverUrl: r.server_url,
    ...(progress ? { progress } : {}),
  }
}

type AnnotationRow = {
  id: string
  book_id: string
  book_title: string | null
  kind: Annotation['kind']
  locator: string
  chapter: string
  quote: string
  body: string
  color: HighlightColor
  tags: string
  position: number
  created_at: number
  updated_at: number
  deleted_at: number | null
  synced_at: number
  text_at: number
  color_at: number
}

const toAnnotation = (r: AnnotationRow): Annotation => ({
  id: r.id,
  bookId: r.book_id,
  bookTitle: r.book_title ?? '',
  kind: r.kind,
  locator: r.locator,
  chapter: r.chapter,
  quote: r.quote,
  body: r.body,
  color: r.color,
  tags: json<string[]>(r.tags, []),
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  textAt: r.text_at || r.updated_at,
  colorAt: r.color_at || r.updated_at,
})

type IdeaRow = {
  id: string
  book_id: string | null
  book_title: string | null
  kind: Idea['kind']
  body: string
  locator: string
  chapter: string
  quote: string
  created_at: number
  updated_at: number
  deleted_at: number | null
  synced_at: number
}

const toIdea = (r: IdeaRow): Idea => ({
  id: r.id,
  kind: r.kind,
  body: r.body,
  ...(r.book_id ? { bookId: r.book_id, bookTitle: r.book_title ?? '' } : {}),
  ...(r.locator ? { locator: r.locator } : {}),
  ...(r.chapter ? { chapter: r.chapter } : {}),
  ...(r.quote ? { quote: r.quote } : {}),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
})

const ANNOTATION_SELECT = `SELECT a.*, b.title AS book_title FROM annotations a JOIN books b ON b.id = a.book_id`
const IDEA_SELECT = `SELECT i.*, b.title AS book_title FROM ideas i LEFT JOIN books b ON b.id = i.book_id`

/** Sync bookkeeping kept next to a row. */
export interface SyncState {
  updatedAt: number
  deletedAt: number | null
  syncedAt: number
}

/** What changed locally (a user's write, not a sync applying the server's). */
export type LocalChange = 'progress' | 'bookmark' | 'annotation' | 'idea' | 'group' | 'pref'

/** Tables with sync bookkeeping (progress is keyed by its book id). */
export type SyncTable = 'annotations' | 'ideas' | 'bookmarks' | 'progress' | 'shelf_groups' | 'prefs'

export class Library {
  private listeners: ((c: LocalChange) => void)[] = []

  constructor(
    readonly db: SqlDb,
    private readonly clock: () => number = Date.now,
  ) {
    migrate(db)
  }

  /** Calls fn after every local write that a sync should push; returns unsubscribe. */
  onLocalChange(fn: (c: LocalChange) => void): () => void {
    this.listeners.push(fn)
    return () => {
      this.listeners = this.listeners.filter((f) => f !== fn)
    }
  }

  private changed(c: LocalChange): void {
    for (const f of this.listeners) {
      try {
        f(c)
      } catch (e) {
        console.warn(`[library] change listener: ${String(e)}`)
      }
    }
  }

  // ---- books ----

  books(): LocalBook[] {
    return this.db
      .all<BookRow>(
        `${BOOK_SELECT} ORDER BY max(b.opened_at, coalesce(p.updated_at, 0), b.added_at) DESC, b.title`,
      )
      .map(toBook)
  }

  book(id: string): LocalBook | null {
    const r = this.db.get<BookRow>(`${BOOK_SELECT} WHERE b.id = ?`, id)
    return r ? toBook(r) : null
  }

  bookByHash(hash: string): LocalBook | null {
    const r = this.db.get<BookRow>(`${BOOK_SELECT} WHERE b.hash = ?`, hash)
    return r ? toBook(r) : null
  }

  bookByServerId(serverUrl: string, serverId: string): LocalBook | null {
    const r = this.db.get<BookRow>(
      `${BOOK_SELECT} WHERE b.server_url = ? AND b.server_id = ?`,
      serverUrl,
      serverId,
    )
    return r ? toBook(r) : null
  }

  addBook(b: NewBook, comic?: { pages: ComicPage[]; chapters: ComicChapterRow[] }): LocalBook {
    const id = b.id ?? newId(this.clock())
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO books (id, hash, format, type, title, authors, lang, series, series_index, description,
          publisher, subjects, direction, page_count, size, file_name, file, cover, added_at, server_id, server_url,
          volume, in_series)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        b.hash,
        b.format,
        b.type,
        b.title,
        JSON.stringify(b.authors),
        b.lang,
        b.series,
        b.seriesIndex,
        b.description,
        b.publisher,
        JSON.stringify(b.subjects),
        b.direction,
        b.pageCount,
        b.size,
        b.fileName,
        b.file,
        b.cover,
        this.clock(),
        b.serverId ?? null,
        b.serverUrl ?? null,
        b.inSeries ? (b.volume ?? '') : '',
        b.inSeries ? 1 : 0,
      )
      for (const p of comic?.pages ?? [])
        this.db.run(
          'INSERT INTO comic_pages (book_id, idx, file, width, height, chapter) VALUES (?, ?, ?, ?, ?, ?)',
          id,
          p.index,
          p.file,
          p.width,
          p.height,
          p.chapter,
        )
      comic?.chapters.forEach((c, i) =>
        this.db.run(
          'INSERT INTO comic_chapters (book_id, idx, title, start, page_count) VALUES (?, ?, ?, ?, ?)',
          id,
          i,
          c.title,
          c.start,
          c.pageCount,
        ),
      )
    })
    return this.book(id)!
  }

  /** Updates what a book's reader learns after import (a PDF's cover and page count). */
  updateBook(
    id: string,
    patch: Partial<
      Pick<LocalBook, 'cover' | 'pageCount' | 'title' | 'authors' | 'type' | 'serverId' | 'serverUrl'>
    >,
  ): void {
    const cols: string[] = []
    const vals: SqlValue[] = []
    const set = (col: string, v: SqlValue) => {
      cols.push(`${col} = ?`)
      vals.push(v)
    }
    if (patch.cover !== undefined) set('cover', patch.cover)
    if (patch.pageCount !== undefined) set('page_count', patch.pageCount)
    if (patch.title !== undefined) set('title', patch.title)
    if (patch.authors !== undefined) set('authors', JSON.stringify(patch.authors))
    if (patch.type !== undefined) set('type', patch.type)
    if (patch.serverId !== undefined) set('server_id', patch.serverId)
    if (patch.serverUrl !== undefined) set('server_url', patch.serverUrl)
    if (cols.length) this.db.run(`UPDATE books SET ${cols.join(', ')} WHERE id = ?`, ...vals, id)
  }

  /** Points a book at its files' new place (its import location changed). */
  relocateBook(
    id: string,
    moved: { file: string; cover: string; pages?: { index: number; file: string }[] },
  ): void {
    this.db.transaction(() => {
      this.db.run('UPDATE books SET file = ?, cover = ? WHERE id = ?', moved.file, moved.cover, id)
      for (const p of moved.pages ?? [])
        this.db.run('UPDATE comic_pages SET file = ? WHERE book_id = ? AND idx = ?', p.file, id, p.index)
    })
  }

  markOpened(id: string): void {
    this.db.run('UPDATE books SET opened_at = ? WHERE id = ?', this.clock(), id)
  }

  /** Removes a book with its progress, bookmarks and highlights; its ideas keep their text. */
  deleteBook(id: string): LocalBook | null {
    const b = this.book(id)
    if (!b) return null
    this.db.transaction(() => {
      this.db.run('UPDATE ideas SET book_id = NULL WHERE book_id = ?', id)
      this.db.run('DELETE FROM books WHERE id = ?', id)
    })
    return b
  }

  comicLayout(id: string): { pages: ComicPage[]; chapters: ComicChapterRow[] } {
    const pages = this.db
      .all<{ idx: number; file: string; width: number; height: number; chapter: number }>(
        'SELECT idx, file, width, height, chapter FROM comic_pages WHERE book_id = ? ORDER BY idx',
        id,
      )
      .map((p) => ({ index: p.idx, file: p.file, width: p.width, height: p.height, chapter: p.chapter }))
    const chapters = this.db
      .all<{ title: string; start: number; page_count: number }>(
        'SELECT title, start, page_count FROM comic_chapters WHERE book_id = ? ORDER BY idx',
        id,
      )
      .map((c) => ({ title: c.title, start: c.start, pageCount: c.page_count }))
    return { pages, chapters }
  }

  // ---- progress and reading time ----

  /** Saves a position (last writer wins on updatedAt) and adds the reading time. */
  saveProgress(bookId: string, p: ProgressInput, opts: { syncedAt?: number } = {}): ProgressView | null {
    const now = this.clock()
    const updatedAt = clientTime(p.updatedAt, now)
    const finished = p.percent >= 0.999 ? 1 : 0
    this.db.transaction(() => {
      this.db.run(
        `INSERT INTO progress (book_id, locator, percent, chapter, finished, device_id, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(book_id) DO UPDATE SET locator = excluded.locator, percent = excluded.percent,
           chapter = excluded.chapter, finished = excluded.finished, device_id = excluded.device_id,
           updated_at = excluded.updated_at
         WHERE excluded.updated_at >= progress.updated_at`,
        bookId,
        p.locator,
        Math.min(Math.max(p.percent, 0), 1),
        p.chapter,
        finished,
        p.deviceId,
        updatedAt,
      )
      if (p.readSeconds > 0) this.addReadingTime(bookId, p.day || localDay(new Date(now)), p.readSeconds)
      if (opts.syncedAt)
        this.db.run(
          'UPDATE progress SET synced_at = max(synced_at, ?) WHERE book_id = ?',
          opts.syncedAt,
          bookId,
        )
    })
    if (!opts.syncedAt) this.changed('progress')
    return this.progress(bookId)
  }

  /** A book's position with its sync state (null: none). */
  progressSync(bookId: string): (ProgressView & { syncedAt: number }) | null {
    const r = this.db.get<{ synced_at: number }>('SELECT synced_at FROM progress WHERE book_id = ?', bookId)
    const p = this.progress(bookId)
    return p && r ? { ...p, syncedAt: r.synced_at } : null
  }

  progress(bookId: string): ProgressView | null {
    const r = this.db.get<{
      locator: string
      percent: number
      chapter: string
      finished: number
      updated_at: number
    }>('SELECT locator, percent, chapter, finished, updated_at FROM progress WHERE book_id = ?', bookId)
    return r
      ? {
          locator: r.locator,
          percent: r.percent,
          chapter: r.chapter,
          finished: !!r.finished,
          updatedAt: r.updated_at,
        }
      : null
  }

  addReadingTime(bookId: string, day: string, seconds: number): void {
    if (seconds <= 0) return
    this.db.run(
      `INSERT INTO reading_time (day, book_id, seconds) VALUES (?, ?, ?)
       ON CONFLICT(day, book_id) DO UPDATE SET seconds = seconds + excluded.seconds`,
      day,
      bookId,
      Math.round(seconds),
    )
  }

  /**
   * Today, the last seven days and the streak of days with reading (ending
   * today or yesterday): this phone's time plus what other devices read
   * (pulled per device, so nothing is counted twice).
   */
  readingStats(today = new Date(this.clock())): ReadingStats {
    const days = new Map(
      this.db
        .all<{ day: string; s: number }>(
          `SELECT day, sum(s) AS s FROM (
             SELECT day, seconds AS s FROM reading_time
             UNION ALL SELECT day, seconds AS s FROM reading_remote
           ) GROUP BY day`,
        )
        .map((r) => [r.day, r.s]),
    )
    const dayOf = (offset: number) => {
      const d = new Date(today)
      d.setDate(d.getDate() - offset)
      return localDay(d)
    }
    let week = 0
    for (let i = 0; i < 7; i++) week += days.get(dayOf(i)) ?? 0
    let k = days.get(dayOf(0)) ? 0 : 1
    let streak = 0
    while ((days.get(dayOf(k)) ?? 0) > 0) {
      streak++
      k++
    }
    return { todaySeconds: days.get(dayOf(0)) ?? 0, weekSeconds: week, streakDays: streak }
  }

  // ---- bookmarks ----

  bookmarks(bookId: string): Bookmark[] {
    return this.db
      .all<{
        id: string
        book_id: string
        locator: string
        label: string
        chapter: string
        percent: number
        created_at: number
        updated_at: number
      }>(
        'SELECT * FROM bookmarks WHERE book_id = ? AND deleted_at IS NULL ORDER BY percent, created_at',
        bookId,
      )
      .map((r) => ({
        id: r.id,
        bookId: r.book_id,
        locator: r.locator,
        label: r.label,
        chapter: r.chapter,
        percent: r.percent,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }))
  }

  addBookmark(
    bookId: string,
    b: { locator: string; label?: string; chapter?: string; percent?: number },
  ): Bookmark {
    const now = this.clock()
    const id = newId(now)
    this.db.run(
      'INSERT INTO bookmarks (id, book_id, locator, label, chapter, percent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      bookId,
      b.locator,
      b.label ?? '',
      b.chapter ?? '',
      b.percent ?? 0,
      now,
      now,
    )
    this.changed('bookmark')
    return this.bookmarks(bookId).find((x) => x.id === id)!
  }

  deleteBookmark(id: string): void {
    const now = this.clock()
    const n = this.db.run(
      'UPDATE bookmarks SET deleted_at = ?, updated_at = max(updated_at, ?) WHERE id = ? AND deleted_at IS NULL',
      now,
      now,
      id,
    ).changes
    if (n > 0) this.changed('bookmark')
  }

  /** A book's bookmarks with their sync state, tombstones included. */
  bookmarkSyncRows(bookId: string): (Bookmark & SyncState)[] {
    return this.db
      .all<{
        id: string
        book_id: string
        locator: string
        label: string
        chapter: string
        percent: number
        created_at: number
        updated_at: number
        deleted_at: number | null
        synced_at: number
      }>('SELECT * FROM bookmarks WHERE book_id = ?', bookId)
      .map((r) => ({
        id: r.id,
        bookId: r.book_id,
        locator: r.locator,
        label: r.label,
        chapter: r.chapter,
        percent: r.percent,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deletedAt: r.deleted_at,
        syncedAt: r.synced_at,
      }))
  }

  /** Takes a bookmark from the sync server (last writer wins; it is synced as of updatedAt). */
  saveSyncedBookmark(
    bookId: string,
    b: {
      id: string
      locator: string
      label: string
      chapter: string
      percent: number
      createdAt: number
      updatedAt: number
    },
  ): void {
    this.db.run(
      `INSERT INTO bookmarks (id, book_id, locator, label, chapter, percent, created_at, updated_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET locator = excluded.locator, label = excluded.label, chapter = excluded.chapter,
         percent = excluded.percent, updated_at = excluded.updated_at, deleted_at = NULL, synced_at = excluded.synced_at
       WHERE bookmarks.book_id = excluded.book_id AND excluded.updated_at >= bookmarks.updated_at`,
      b.id,
      bookId,
      b.locator,
      b.label,
      b.chapter,
      Math.min(Math.max(b.percent, 0), 1),
      b.createdAt || b.updatedAt,
      b.updatedAt,
      b.updatedAt,
    )
  }

  // ---- highlights and notes ----

  annotations(f: { bookId?: string; kind?: Annotation['kind'] } = {}): Annotation[] {
    const where = ['a.deleted_at IS NULL']
    const params: SqlValue[] = []
    if (f.bookId) {
      where.push('a.book_id = ?')
      params.push(f.bookId)
    }
    if (f.kind) {
      where.push('a.kind = ?')
      params.push(f.kind)
    }
    return this.db
      .all<AnnotationRow>(
        `${ANNOTATION_SELECT} WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC, a.id DESC`,
        ...params,
      )
      .map(toAnnotation)
  }

  annotation(id: string, withDeleted = false): (Annotation & SyncState) | null {
    const r = this.db.get<AnnotationRow>(`${ANNOTATION_SELECT} WHERE a.id = ?`, id)
    if (!r || (r.deleted_at !== null && !withDeleted)) return null
    return { ...toAnnotation(r), deletedAt: r.deleted_at, syncedAt: r.synced_at }
  }

  /**
   * Creates or updates an annotation of `bookId` (the id may come from the
   * client). Last writer wins: an older update leaves the stored row alone
   * and the stored row is returned. An id that belongs to another book is
   * refused (null), as on the server.
   */
  saveAnnotation(
    bookId: string,
    input: AnnotationInput,
    opts: { syncedAt?: number } = {},
  ): Annotation | null {
    const now = this.clock()
    const id = input.id || newId(now)
    const updatedAt = clientTime(input.updatedAt, now)
    const createdAt = !input.createdAt || input.createdAt > updatedAt ? updatedAt : input.createdAt
    const color = COLORS.includes(input.color) ? input.color : 'teal'
    const kind = normalizeKind(input.kind, input.body)
    const body = input.body ?? ''
    const tags = JSON.stringify(cleanTags(input.tags))
    // Per-field stamps (技术方案 §8.3): given by a sync, else a field the
    // same as stored keeps its stamp and a changed one takes this write's.
    const prev = this.db.get<{
      body: string
      kind: string
      tags: string
      color: string
      text_at: number
      color_at: number
    }>('SELECT body, kind, tags, color, text_at, color_at FROM annotations WHERE id = ?', id)
    const sameText = !!prev && prev.body === body && prev.kind === kind && prev.tags === tags
    const textAt = Math.min(input.textAt || (sameText ? prev.text_at : updatedAt), updatedAt)
    const colorAt = Math.min(
      input.colorAt || (prev && prev.color === color ? prev.color_at : updatedAt),
      updatedAt,
    )
    const n = this.db.run(
      `INSERT INTO annotations (id, book_id, kind, locator, chapter, quote, body, color, tags, position,
         created_at, updated_at, synced_at, text_at, color_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, locator = excluded.locator, chapter = excluded.chapter,
         quote = excluded.quote, body = excluded.body, color = excluded.color, tags = excluded.tags,
         position = excluded.position, updated_at = excluded.updated_at, deleted_at = NULL,
         text_at = excluded.text_at, color_at = excluded.color_at,
         synced_at = CASE WHEN excluded.synced_at > 0 THEN excluded.synced_at ELSE annotations.synced_at END
       WHERE annotations.book_id = excluded.book_id AND excluded.updated_at >= annotations.updated_at`,
      id,
      bookId,
      kind,
      input.locator,
      input.chapter ?? '',
      input.quote ?? '',
      body,
      color,
      tags,
      Math.min(Math.max(input.position ?? 0, 0), 1),
      createdAt,
      updatedAt,
      opts.syncedAt ?? 0,
      textAt || updatedAt,
      colorAt || updatedAt,
    ).changes
    const stored = this.annotation(id, true)
    if (!stored || (n === 0 && stored.bookId !== bookId)) return null
    if (!opts.syncedAt && n > 0) this.changed('annotation')
    return this.annotation(id)
  }

  /** Changes a note's thought, colour or tags (F-NT-02). */
  patchAnnotation(
    id: string,
    p: {
      body?: string
      color?: HighlightColor
      tags?: string[]
      kind?: Annotation['kind']
      updatedAt?: number
    },
  ): Annotation | null {
    const cur = this.annotation(id)
    if (!cur) return null
    const body = p.body ?? cur.body
    return this.saveAnnotation(cur.bookId, {
      id,
      kind: normalizeKind(p.kind ?? cur.kind, body),
      locator: cur.locator,
      chapter: cur.chapter,
      quote: cur.quote,
      body,
      color: p.color ?? cur.color,
      tags: p.tags ?? cur.tags,
      position: cur.position,
      createdAt: cur.createdAt,
      updatedAt: Math.max(p.updatedAt ?? this.clock(), cur.updatedAt),
      // the stamps follow what changed (saveAnnotation)
    })
  }

  /** Tombstones an annotation (kept until a sync has told the server). */
  deleteAnnotation(id: string): boolean {
    const now = this.clock()
    const done =
      this.db.run(
        'UPDATE annotations SET deleted_at = ?, updated_at = max(updated_at, ?) WHERE id = ? AND deleted_at IS NULL',
        now,
        now,
        id,
      ).changes > 0
    if (done) this.changed('annotation')
    return done
  }

  // ---- ideas ----

  ideas(f: { bookId?: string } = {}): Idea[] {
    return this.db
      .all<IdeaRow>(
        `${IDEA_SELECT} WHERE i.deleted_at IS NULL ${f.bookId ? 'AND i.book_id = ?' : ''} ORDER BY i.created_at DESC, i.id DESC`,
        ...(f.bookId ? [f.bookId] : []),
      )
      .map(toIdea)
  }

  idea(id: string, withDeleted = false): (Idea & SyncState) | null {
    const r = this.db.get<IdeaRow>(`${IDEA_SELECT} WHERE i.id = ?`, id)
    if (!r || (r.deleted_at !== null && !withDeleted)) return null
    return { ...toIdea(r), deletedAt: r.deleted_at, syncedAt: r.synced_at }
  }

  saveIdea(
    input: Omit<IdeaInput, 'kind'> & { kind?: IdeaInput['kind'] },
    opts: { syncedAt?: number } = {},
  ): Idea | null {
    const body = input.body.trim()
    if (!body) return null
    const now = this.clock()
    const id = input.id || newId(now)
    const updatedAt = clientTime(input.updatedAt, now)
    const createdAt = !input.createdAt || input.createdAt > updatedAt ? updatedAt : input.createdAt
    const bookId = input.bookId && this.book(input.bookId) ? input.bookId : null
    const n = this.db.run(
      `INSERT INTO ideas (id, book_id, kind, body, locator, chapter, quote, created_at, updated_at, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET book_id = excluded.book_id, kind = excluded.kind, body = excluded.body,
         locator = excluded.locator, chapter = excluded.chapter, quote = excluded.quote,
         updated_at = excluded.updated_at, deleted_at = NULL,
         synced_at = CASE WHEN excluded.synced_at > 0 THEN excluded.synced_at ELSE ideas.synced_at END
       WHERE excluded.updated_at >= ideas.updated_at`,
      id,
      bookId,
      input.kind === 'sticky' ? 'sticky' : 'text',
      body.slice(0, 4000),
      input.locator ?? '',
      input.chapter ?? '',
      input.quote ?? '',
      createdAt,
      updatedAt,
      opts.syncedAt ?? 0,
    ).changes
    if (!opts.syncedAt && n > 0) this.changed('idea')
    return this.idea(id)
  }

  patchIdea(id: string, p: { body?: string; kind?: 'text' | 'sticky'; updatedAt?: number }): Idea | null {
    const cur = this.idea(id)
    if (!cur) return null
    return this.saveIdea({
      id,
      body: p.body ?? cur.body,
      kind: p.kind ?? (cur.kind === 'sticky' ? 'sticky' : 'text'),
      bookId: cur.bookId,
      locator: cur.locator,
      chapter: cur.chapter,
      quote: cur.quote,
      createdAt: cur.createdAt,
      updatedAt: Math.max(p.updatedAt ?? this.clock(), cur.updatedAt),
    })
  }

  deleteIdea(id: string): boolean {
    const now = this.clock()
    const done =
      this.db.run(
        'UPDATE ideas SET deleted_at = ?, updated_at = max(updated_at, ?) WHERE id = ? AND deleted_at IS NULL',
        now,
        now,
        id,
      ).changes > 0
    if (done) this.changed('idea')
    return done
  }

  // ---- sync bookkeeping ----

  /** A book's annotations with their sync state, tombstones included. */
  annotationSyncRows(bookId: string): (Annotation & SyncState)[] {
    return this.db
      .all<AnnotationRow>(`${ANNOTATION_SELECT} WHERE a.book_id = ?`, bookId)
      .map((r) => ({ ...toAnnotation(r), deletedAt: r.deleted_at, syncedAt: r.synced_at }))
  }

  /** All ideas with their sync state, tombstones included. */
  ideaSyncRows(): (Idea & SyncState)[] {
    return this.db
      .all<IdeaRow>(IDEA_SELECT)
      .map((r) => ({ ...toIdea(r), deletedAt: r.deleted_at, syncedAt: r.synced_at }))
  }

  /** Records that a row's state as of `at` (its updatedAt) is on the server. */
  markSynced(table: SyncTable, id: string, at: number): void {
    const key = table === 'progress' ? 'book_id' : table === 'prefs' ? 'key' : 'id'
    this.db.run(`UPDATE ${table} SET synced_at = max(synced_at, ?) WHERE ${key} = ?`, at, id)
  }

  /** Forgets a row for good (a tombstone the server has, or a row deleted on the server). */
  purge(table: 'annotations' | 'ideas' | 'bookmarks' | 'shelf_groups', id: string): void {
    this.db.run(`DELETE FROM ${table} WHERE id = ?`, id)
  }

  // ---- reading time sync ----

  /** This phone's reading rows not yet pushed in full (seconds only grow). */
  readingSyncRows(): { bookId: string; day: string; seconds: number }[] {
    return this.db
      .all<{ book_id: string; day: string; seconds: number }>(
        'SELECT book_id, day, seconds FROM reading_time WHERE seconds > synced_seconds',
      )
      .map((r) => ({ bookId: r.book_id, day: r.day, seconds: r.seconds }))
  }

  markReadingSynced(bookId: string, day: string, seconds: number): void {
    this.db.run(
      'UPDATE reading_time SET synced_seconds = max(synced_seconds, ?) WHERE book_id = ? AND day = ?',
      seconds,
      bookId,
      day,
    )
  }

  /** Another device's total for a book and day (the larger total is kept). */
  saveRemoteReading(deviceId: string, bookRef: string, day: string, seconds: number): boolean {
    return (
      this.db.run(
        `INSERT INTO reading_remote (device_id, book_ref, day, seconds) VALUES (?, ?, ?, ?)
         ON CONFLICT(device_id, book_ref, day) DO UPDATE SET seconds = excluded.seconds
         WHERE excluded.seconds > reading_remote.seconds`,
        deviceId,
        bookRef,
        day,
        Math.max(0, Math.round(seconds)),
      ).changes > 0
    )
  }

  // ---- shelf groups (书架分组) ----

  /** Live groups in order, each with the ids of its books on this phone. */
  groups(): ShelfGroup[] {
    const groups = this.db.all<{ id: string; name: string; position: number }>(
      'SELECT id, name, position FROM shelf_groups WHERE deleted_at IS NULL ORDER BY position, created_at, id',
    )
    const members = this.db.all<{ group_id: string; book_id: string }>(
      `SELECT m.group_id, m.book_id FROM shelf_members m JOIN books b ON b.id = m.book_id
       WHERE m.deleted_at IS NULL ORDER BY m.updated_at`,
    )
    return groups.map((g) => ({
      ...g,
      bookIds: members.filter((m) => m.group_id === g.id).map((m) => m.book_id),
    }))
  }

  createGroup(name: string): ShelfGroup | null {
    const clean = name.trim().split(/\s+/).filter(Boolean).join(' ').slice(0, 64)
    if (!clean) return null
    const now = this.clock()
    const id = newId(now)
    const max =
      this.db.get<{ p: number | null }>(
        'SELECT max(position) AS p FROM shelf_groups WHERE deleted_at IS NULL',
      )?.p ?? 0
    this.db.run(
      `INSERT INTO shelf_groups (id, name, position, created_at, updated_at, name_at, position_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      id,
      clean,
      max + 1,
      now,
      now,
      now,
      now,
    )
    this.changed('group')
    return this.groups().find((g) => g.id === id) ?? null
  }

  renameGroup(id: string, name: string): boolean {
    const clean = name.trim().split(/\s+/).filter(Boolean).join(' ').slice(0, 64)
    if (!clean) return false
    const now = this.clock()
    // Only the name takes the new stamp: a reorder elsewhere survives the rename (§8.3).
    const done =
      this.db.run(
        `UPDATE shelf_groups SET name = ?, updated_at = max(updated_at + 1, ?), name_at = max(updated_at + 1, ?)
         WHERE id = ? AND deleted_at IS NULL`,
        clean,
        now,
        now,
        id,
      ).changes > 0
    if (done) this.changed('group')
    return done
  }

  /** Moves a group one place up (-1) or down (1), swapping positions with its neighbour. */
  moveGroup(id: string, dir: -1 | 1): boolean {
    const list = this.groups()
    const i = list.findIndex((g) => g.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= list.length) return false
    const a = list[i]!
    const b = list[j]!
    // Equal positions (two devices made groups at once) still swap.
    const pa = b.position === a.position ? a.position + dir : b.position
    const now = this.clock()
    this.db.transaction(() => {
      // Only the position takes the new stamp: a rename elsewhere survives the move (§8.3).
      const move = 'UPDATE shelf_groups SET position = ?, updated_at = ?, position_at = ? WHERE id = ?'
      this.db.run(move, pa, now, now, a.id)
      this.db.run(move, a.position, now, now, b.id)
    })
    this.changed('group')
    return true
  }

  deleteGroup(id: string): boolean {
    const now = this.clock()
    const done =
      this.db.run(
        'UPDATE shelf_groups SET deleted_at = ?, updated_at = max(updated_at, ?) WHERE id = ? AND deleted_at IS NULL',
        now,
        now,
        id,
      ).changes > 0
    if (done) this.changed('group')
    return done
  }

  /** Puts a book in a group or takes it out. */
  setMember(groupId: string, bookId: string, inGroup: boolean): void {
    const now = this.clock()
    this.db.run(
      `INSERT INTO shelf_members (group_id, book_id, updated_at, deleted_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(group_id, book_id) DO UPDATE SET updated_at = max(shelf_members.updated_at + 1, excluded.updated_at),
         deleted_at = excluded.deleted_at`,
      groupId,
      bookId,
      now,
      inGroup ? null : now,
    )
    this.changed('group')
  }

  /** Groups with their sync state, tombstones included. */
  groupSyncRows(): {
    id: string
    name: string
    position: number
    createdAt: number
    updatedAt: number
    deletedAt: number | null
    syncedAt: number
    nameAt: number
    positionAt: number
  }[] {
    return this.db
      .all<{
        id: string
        name: string
        position: number
        created_at: number
        updated_at: number
        deleted_at: number | null
        synced_at: number
        name_at: number
        position_at: number
      }>('SELECT * FROM shelf_groups')
      .map((r) => ({
        id: r.id,
        name: r.name,
        position: r.position,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deletedAt: r.deleted_at,
        syncedAt: r.synced_at,
        nameAt: r.name_at || r.updated_at,
        positionAt: r.position_at || r.updated_at,
      }))
  }

  /** A group with its sync state and field stamps, tombstoned or not. */
  group(id: string): {
    name: string
    position: number
    updatedAt: number
    deletedAt: number | null
    syncedAt: number
    nameAt: number
    positionAt: number
  } | null {
    return this.groupSyncRows().find((g) => g.id === id) ?? null
  }

  /**
   * A group as the server has it (a pull), or merged with it field by field:
   * updatedAt is the record's stamp here, syncedAt the server version it
   * builds on (updatedAt > syncedAt: a merge that still has local fields to push).
   */
  saveSyncedGroup(
    g: {
      id: string
      name: string
      position: number
      createdAt: number
      updatedAt: number
      nameAt?: number
      positionAt?: number
    },
    syncedAt: number = g.updatedAt,
  ): void {
    this.db.run(
      `INSERT INTO shelf_groups (id, name, position, created_at, updated_at, synced_at, name_at, position_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, position = excluded.position,
         updated_at = excluded.updated_at, deleted_at = NULL, synced_at = excluded.synced_at,
         name_at = excluded.name_at, position_at = excluded.position_at`,
      g.id,
      g.name,
      g.position,
      g.createdAt || g.updatedAt,
      g.updatedAt,
      syncedAt,
      g.nameAt || g.updatedAt,
      g.positionAt || g.updatedAt,
    )
  }

  /** Members with their sync state (removals included). */
  memberSyncRows(): {
    groupId: string
    bookId: string
    updatedAt: number
    deletedAt: number | null
    syncedAt: number
  }[] {
    return this.db
      .all<{
        group_id: string
        book_id: string
        updated_at: number
        deleted_at: number | null
        synced_at: number
      }>('SELECT * FROM shelf_members')
      .map((r) => ({
        groupId: r.group_id,
        bookId: r.book_id,
        updatedAt: r.updated_at,
        deletedAt: r.deleted_at,
        syncedAt: r.synced_at,
      }))
  }

  member(
    groupId: string,
    bookId: string,
  ): { updatedAt: number; deletedAt: number | null; syncedAt: number } | null {
    const r = this.db.get<{ updated_at: number; deleted_at: number | null; synced_at: number }>(
      'SELECT updated_at, deleted_at, synced_at FROM shelf_members WHERE group_id = ? AND book_id = ?',
      groupId,
      bookId,
    )
    return r ? { updatedAt: r.updated_at, deletedAt: r.deleted_at, syncedAt: r.synced_at } : null
  }

  /** A pair as the server has it (a pull); deleted: the book was taken out. */
  saveSyncedMember(groupId: string, bookId: string, deleted: boolean, updatedAt: number): void {
    this.db.run(
      `INSERT INTO shelf_members (group_id, book_id, updated_at, deleted_at, synced_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(group_id, book_id) DO UPDATE SET updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at, synced_at = excluded.synced_at`,
      groupId,
      bookId,
      updatedAt,
      deleted ? updatedAt : null,
      updatedAt,
    )
  }

  markMemberSynced(groupId: string, bookId: string, at: number): void {
    this.db.run(
      'UPDATE shelf_members SET synced_at = max(synced_at, ?) WHERE group_id = ? AND book_id = ?',
      at,
      groupId,
      bookId,
    )
  }

  /**
   * Members pulled for books that were not on the phone ('srv:' + server id)
   * move to the local book once it is linked (downloaded or matched).
   */
  relinkMembers(toLocal: Map<string, string>): void {
    const rows = this.db.all<{ group_id: string; book_id: string }>(
      "SELECT group_id, book_id FROM shelf_members WHERE book_id LIKE 'srv:%'",
    )
    for (const r of rows) {
      const local = toLocal.get(r.book_id.slice(SERVER_BOOK.length))
      if (!local) continue
      this.db.transaction(() => {
        this.db.run(
          `INSERT INTO shelf_members (group_id, book_id, updated_at, deleted_at, synced_at)
           SELECT group_id, ?, updated_at, deleted_at, synced_at FROM shelf_members WHERE group_id = ? AND book_id = ?
           ON CONFLICT(group_id, book_id) DO UPDATE SET updated_at = excluded.updated_at,
             deleted_at = excluded.deleted_at, synced_at = excluded.synced_at
           WHERE excluded.updated_at > shelf_members.updated_at`,
          local,
          r.group_id,
          r.book_id,
        )
        this.db.run('DELETE FROM shelf_members WHERE group_id = ? AND book_id = ?', r.group_id, r.book_id)
      })
    }
  }

  // ---- synced preferences ----

  /** The synced preferences kept here (JSON values) with their stamps. */
  prefRows(): { key: string; value: unknown; updatedAt: number; syncedAt: number }[] {
    return this.db
      .all<{ key: string; value: string; updated_at: number; synced_at: number }>('SELECT * FROM prefs')
      .map((r) => ({
        key: r.key,
        value: json<unknown>(r.value, null),
        updatedAt: r.updated_at,
        syncedAt: r.synced_at,
      }))
  }

  /**
   * Records preferences changed here (only those whose value changed).
   * at = 0 seeds a value that never was synced: it does not push and any
   * server value wins over it.
   */
  setPrefs(values: Record<string, unknown>, at = this.clock()): string[] {
    const changed: string[] = []
    this.db.transaction(() => {
      for (const [key, v] of Object.entries(values)) {
        const value = JSON.stringify(v)
        const cur = this.db.get<{ value: string }>('SELECT value FROM prefs WHERE key = ?', key)
        if (cur?.value === value) continue
        if (cur && at === 0) continue
        this.db.run(
          `INSERT INTO prefs (key, value, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = max(prefs.updated_at + 1, excluded.updated_at)`,
          key,
          value,
          at,
        )
        changed.push(key)
      }
    })
    if (changed.length && at !== 0) this.changed('pref')
    return changed
  }

  /** A preference as the server has it (a pull). */
  saveSyncedPref(key: string, value: unknown, updatedAt: number): void {
    this.db.run(
      `INSERT INTO prefs (key, value, updated_at, synced_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at,
         synced_at = excluded.synced_at`,
      key,
      JSON.stringify(value),
      updatedAt,
      updatedAt,
    )
  }

  // ---- settings ----

  setting(key: string): string | null {
    return this.db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value ?? null
  }

  setSetting(key: string, value: string | null): void {
    if (value === null) this.db.run('DELETE FROM settings WHERE key = ?', key)
    else
      this.db.run(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        key,
        value,
      )
  }
}
