import type { Annotation, HighlightColor, Idea } from '@qingjian/api'

/** 笔记 filters (F-NT-03): 全部 / 划线 / 想法 / AI 讲解. */
export type NoteFilter = 'all' | 'highlight' | 'note' | 'ai'
export const NOTE_FILTERS: NoteFilter[] = ['all', 'highlight', 'note', 'ai']

export const matchNote = (a: Pick<Annotation, 'kind'>, f: NoteFilter): boolean => f === 'all' || a.kind === f

/** Highlight colours in toolbar order; the hex values live in @qingjian/tokens. */
export const HIGHLIGHT_COLORS: HighlightColor[] = ['teal', 'amber', 'blue', 'rose']

export function noteCounts(list: Pick<Annotation, 'kind'>[]): Record<NoteFilter, number> {
  const out: Record<NoteFilter, number> = { all: list.length, highlight: 0, note: 0, ai: 0 }
  for (const a of list) out[a.kind]++
  return out
}

/** Reading order inside a book: position, then creation time. */
export const readingOrder = (a: Annotation, b: Annotation): number =>
  a.position - b.position || a.createdAt - b.createdAt

export interface ChapterGroup {
  chapter: string
  items: Annotation[]
}

export interface BookGroup {
  bookId: string
  title: string
  count: number
  /** Most recent activity, unix ms (books are listed newest first). */
  latest: number
  chapters: ChapterGroup[]
}

/** Consecutive runs of one chapter, in reading order (F-NT-03 按章节归类). */
export function groupByChapter(list: Annotation[]): ChapterGroup[] {
  const out: ChapterGroup[] = []
  for (const a of [...list].sort(readingOrder)) {
    const last = out[out.length - 1]
    if (last && last.chapter === a.chapter) last.items.push(a)
    else out.push({ chapter: a.chapter, items: [a] })
  }
  return out
}

/** Books (most recently annotated first), each with its chapters in reading order. */
export function groupByBook(list: Annotation[]): BookGroup[] {
  const books = new Map<string, Annotation[]>()
  for (const a of list) {
    const xs = books.get(a.bookId)
    if (xs) xs.push(a)
    else books.set(a.bookId, [a])
  }
  return [...books.entries()]
    .map(([bookId, items]) => ({
      bookId,
      title: items[0]?.bookTitle ?? '',
      count: items.length,
      latest: Math.max(...items.map((a) => Math.max(a.createdAt, a.updatedAt))),
      chapters: groupByChapter(items),
    }))
    .sort((a, b) => b.latest - a.latest || a.title.localeCompare(b.title))
}

/**
 * Splits items into `columns` columns for a masonry layout (F-ID-01), each
 * item going to the currently shortest column by its estimated height.
 */
export function masonry<T>(items: T[], columns: number, height: (item: T) => number): T[][] {
  const n = Math.max(1, Math.floor(columns))
  const cols: T[][] = Array.from({ length: n }, () => [])
  const sums = new Array<number>(n).fill(0)
  for (const it of items) {
    let i = 0
    for (let j = 1; j < n; j++) if (sums[j]! < sums[i]!) i = j
    cols[i]!.push(it)
    sums[i]! += height(it)
  }
  return cols
}

/**
 * Rough height of a text card: lines of `perLine` characters (at most
 * `maxLines`, for a card that cuts its text off) plus a fixed part.
 */
export const cardHeight = (text: string, perLine: number, extra = 0, maxLines = Infinity): number =>
  extra +
  Math.min(
    maxLines,
    text.split('\n').reduce((n, line) => n + Math.max(1, Math.ceil(line.length / perLine)), 0),
  )

/** Lines of an idea an idea card shows; the idea's page shows all of it. */
export const IDEA_CARD_LINES = 6

/** The state of an idea being edited: what would be saved, whether it changed, whether it may be saved. */
export interface IdeaDraft {
  /** The text that would be saved (trimmed). */
  body: string
  /** It differs from the saved text, so leaving asks first. */
  dirty: boolean
  /** An empty idea is never saved. */
  canSave: boolean
}

export function ideaDraft(saved: string, draft: string): IdeaDraft {
  const body = draft.trim()
  return { body, dirty: body !== saved.trim(), canSave: body.length > 0 }
}

/**
 * An idea as plain text for 分享 / 复制: the idea, then the passage it came
 * from and its source.
 */
export function ideaText(
  idea: Pick<Idea, 'body' | 'quote' | 'bookTitle' | 'chapter'>,
  lang: 'zh-CN' | 'en' = 'zh-CN',
): string {
  const en = lang === 'en'
  const parts = [idea.body.trim()]
  const quote = idea.quote?.trim()
  if (quote) parts.push(en ? `“${quote}”` : `「${quote}」`)
  const title = idea.bookTitle?.trim()
  if (title) {
    const chapter = idea.chapter?.trim()
    const book = en ? title : `《${title}》`
    parts.push(`${en ? '— ' : '——'}${book}${chapter ? ` · ${chapter}` : ''}`)
  }
  return parts.join('\n\n')
}

/**
 * A client-generated UUIDv7 (time-ordered), so notes and ideas taken offline
 * keep their ids when they reach the server (技术方案 §7.3).
 */
export function newId(now = Date.now(), random: () => number = Math.random): string {
  const hex = (n: number, len: number) => Math.floor(n).toString(16).padStart(len, '0').slice(-len)
  const r = (len: number) => Array.from({ length: len }, () => hex(random() * 16, 1)).join('')
  const ms = hex(now, 12)
  const variant = hex(8 + Math.floor(random() * 4), 1)
  return `${ms.slice(0, 8)}-${ms.slice(8)}-7${r(3)}-${variant}${r(3)}-${r(12)}`
}

/** "title · chapter", or just the title. */
export const sourceLabel = (title: string | undefined, chapter: string | undefined): string =>
  [title?.trim(), chapter?.trim()].filter(Boolean).join(' · ')

/** Highlights to draw in the reader for a book's annotations. */
export function marksOf(
  list: Pick<Annotation, 'locator' | 'color' | 'kind'>[],
  colors: Record<HighlightColor, string>,
): { cfi: string; color: string; note: boolean }[] {
  return (
    list
      // An AI explanation asked without a selection keeps the page's point CFI:
      // there is no passage to draw.
      .filter((a) => a.locator && (!a.locator.startsWith('epubcfi(') || a.locator.includes(',')))
      .map((a) => ({ cfi: a.locator, color: colors[a.color] ?? colors.teal, note: a.kind !== 'highlight' }))
  )
}
