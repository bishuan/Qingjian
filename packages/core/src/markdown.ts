/**
 * Highlights, notes and ideas as Markdown (PRD F-NT-05), the same document
 * the server's /api/annotations/export and /api/ideas/export return
 * (server/internal/notes/markdown.go), so the App can export offline.
 */
import type { Annotation, Idea } from '@qingjian/api'

export interface MarkdownOptions {
  /** Headings in English for "en…", otherwise Chinese. */
  lang?: string
  /** Export time shown in the header. */
  now?: Date
  /** Title of the single book exported; empty for all books. */
  bookTitle?: string
  /** Minutes east of UTC for the dates (default: this device's zone). */
  tzOffset?: number
}

const ZH = {
  notes: '青简笔记',
  ideas: '青简灵感',
  exported: '导出于',
  count: (n: number) => `共 ${n} 条`,
  noChapter: '未分章节',
  highlight: '划线',
  note: '想法',
  ai: 'AI 讲解',
  from: (s: string) => `来自${s}`,
  colon: '：',
}
const EN: typeof ZH = {
  notes: 'Qingjian notes',
  ideas: 'Qingjian ideas',
  exported: 'Exported',
  count: (n) => `${n} entries`,
  noChapter: 'Unsorted',
  highlight: 'Highlight',
  note: 'Note',
  ai: 'AI explanation',
  from: (s) => `From ${s}`,
  colon: ': ',
}

const isEn = (o: MarkdownOptions) => (o.lang ?? '').toLowerCase().startsWith('en')
const labels = (o: MarkdownOptions) => (isEn(o) ? EN : ZH)
const bookName = (o: MarkdownOptions, title: string) => (isEn(o) ? `*${title}*` : `《${title}》`)

/** "2006-01-02 15:04" in the zone `tzOffset` minutes east of UTC. */
function stamp(ms: number, o: MarkdownOptions): string {
  const offset = o.tzOffset ?? -new Date(ms).getTimezoneOffset()
  const d = new Date(ms + offset * 60_000)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
}

/** Prefixes every line with "> " (an empty line keeps the block going). */
const quote = (s: string): string =>
  s
    .trim()
    .split('\n')
    .map((l) => {
      const t = l.replace(/[ \t\r]+$/, '')
      return t ? `> ${t}` : '>'
    })
    .join('\n')

/** Keeps a title on one line so it cannot break the document structure. */
const heading = (s: string): string => s.split(/\s+/).filter(Boolean).join(' ')

const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Annotations grouped by book (when several) and chapter, each book in reading order. */
export function annotationsMarkdown(list: Annotation[], o: MarkdownOptions = {}): string {
  const l = labels(o)
  const now = (o.now ?? new Date()).getTime()
  let b = o.bookTitle ? `# ${l.notes} · ${heading(bookName(o, o.bookTitle))}\n\n` : `# ${l.notes}\n\n`
  b += `${l.exported} ${stamp(now, o)} · ${l.count(list.length)}\n`
  const sorted = [...list].sort(
    (a, c) =>
      byCodeUnits(a.bookTitle, c.bookTitle) ||
      byCodeUnits(a.bookId, c.bookId) ||
      a.position - c.position ||
      a.createdAt - c.createdAt,
  )
  let book = '\0'
  let chapter = '\0'
  for (const a of sorted) {
    if (!o.bookTitle && a.bookId !== book) {
      b += `\n## ${heading(bookName(o, a.bookTitle))}\n`
      chapter = '\0'
    }
    book = a.bookId
    if (a.chapter !== chapter) {
      b += `\n${o.bookTitle ? '##' : '###'} ${heading(a.chapter) || l.noChapter}\n`
      chapter = a.chapter
    }
    b += '\n'
    if (a.quote.trim()) b += `${quote(a.quote)}\n\n`
    const body = a.body.trim()
    if (body) b += `${a.kind === 'ai' ? `**${l.ai}**${l.colon}` : ''}${body}\n\n`
    const kind = a.kind === 'note' ? l.note : a.kind === 'ai' ? l.ai : l.highlight
    const meta = [
      kind,
      stamp(a.createdAt, o),
      ...a.tags
        .map(heading)
        .filter(Boolean)
        .map((t) => `#${t}`),
    ]
    b += `<sub>${meta.join(' · ')}</sub>\n`
  }
  return b
}

/** Ideas, newest first, each with its source when it has one. */
export function ideasMarkdown(list: Idea[], o: MarkdownOptions = {}): string {
  const l = labels(o)
  const now = (o.now ?? new Date()).getTime()
  let b = `# ${l.ideas}\n\n${l.exported} ${stamp(now, o)} · ${l.count(list.length)}\n`
  for (const i of [...list].sort((a, c) => c.createdAt - a.createdAt)) {
    b += `\n## ${stamp(i.createdAt, o)}\n\n${i.body.trim()}\n`
    if (i.bookTitle) {
      b += '\n'
      if (i.quote?.trim()) b += `${quote(i.quote)}\n>\n`
      let src = l.from(bookName(o, i.bookTitle))
      const ch = heading(i.chapter ?? '')
      if (ch) src += ` · ${ch}`
      b += `> — ${src}\n`
    }
  }
  return b
}
