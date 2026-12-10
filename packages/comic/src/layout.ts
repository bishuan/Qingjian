/**
 * Comic archive layout (a port of server/internal/metadata/comic.go): which
 * entries are pages, their natural order and the split into episodes — by
 * sub-folder when the archive has several, else by "第N话 / Ch.N / Ep.N"
 * in the file names, else one episode.
 */

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.avif', '.bmp'])

const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1)
const dirname = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.')
const extname = (p: string) => {
  const b = basename(p)
  const i = b.lastIndexOf('.')
  return i > 0 ? b.slice(i).toLowerCase() : ''
}

/** Whether an archive entry looks like a page image (no dot files, no __MACOSX). */
export function isImageName(name: string): boolean {
  if (basename(name).startsWith('.') || name.startsWith('__MACOSX/')) return false
  return IMAGE_EXTS.has(extname(name))
}

const isDigit = (c: string) => (c >= '0' && c <= '9') || (c >= '０' && c <= '９')

/** "p2" < "p10", "第2话" < "第10话" (case-insensitive, digit runs compared as numbers). */
export function naturalCompare(a: string, b: string): number {
  const x = [...a.toLowerCase()]
  const y = [...b.toLowerCase()]
  let i = 0
  let j = 0
  while (i < x.length && j < y.length) {
    if (isDigit(x[i]!) && isDigit(y[j]!)) {
      const si = i
      while (i < x.length && isDigit(x[i]!)) i++
      const sj = j
      while (j < y.length && isDigit(y[j]!)) j++
      const na = x.slice(si, i).join('').replace(/^0+/, '')
      const nb = y.slice(sj, j).join('').replace(/^0+/, '')
      if (na.length !== nb.length) return na.length - nb.length
      if (na !== nb) return na < nb ? -1 : 1
      continue
    }
    if (x[i] !== y[j]) return x[i]!.codePointAt(0)! - y[j]!.codePointAt(0)!
    i++
    j++
  }
  return x.length - i - (y.length - j)
}

const EPISODE_RE =
  /(?:第\s*([0-9０-９]+)\s*[话話回集]|\b[Cc][Hh](?:[Aa][Pp][Tt][Ee][Rr]|\.)?\s*[_\- ]?([0-9]+)|\b[Ee][Pp](?:[Ii][Ss][Oo][Dd][Ee])?\.?\s*([0-9]+))/

/** The episode number a file name carries, if any. */
export function episodeNumber(name: string): number | null {
  const m = EPISODE_RE.exec(name)
  if (!m) return null
  const g = m[1] ?? m[2] ?? m[3]
  if (!g) return null
  const n = Number(g.replace(/[０-９]/g, (d) => String(d.charCodeAt(0) - 0xff10)))
  return Number.isFinite(n) ? n : null
}

export interface ComicPageEntry {
  /** Entry name inside the archive. */
  name: string
  /** Episode index. */
  chapter: number
}

export interface ComicChapter {
  title: string
  /** First page (0-based). */
  start: number
  pageCount: number
}

export interface ComicLayout {
  pages: ComicPageEntry[]
  chapters: ComicChapter[]
}

const chapterTitle = (dir: string, n: number): string => {
  const d = dir.replace(/_/g, ' ').trim()
  return !d || d === '.' ? `第 ${n} 话` : d
}

/** Orders the page images of an archive and splits them into episodes. */
export function layoutComic(names: string[]): ComicLayout {
  const imgs = names.filter(isImageName).sort(naturalCompare)
  const dirs = new Set(imgs.map(dirname))
  const chapters: { title: string }[] = []
  let pages: ComicPageEntry[] = []
  if (dirs.size > 1) {
    const idx = new Map<string, number>()
    for (const n of imgs) {
      const d = dirname(n)
      let ci = idx.get(d)
      if (ci === undefined) {
        chapters.push({ title: chapterTitle(basename(d), chapters.length + 1) })
        ci = chapters.length - 1
        idx.set(d, ci)
      }
      pages.push({ name: n, chapter: ci })
    }
  } else {
    const marked = imgs.some((n) => episodeNumber(basename(n)) !== null)
    let last: number | null = null
    for (const n of imgs) {
      const ep = marked ? (episodeNumber(basename(n)) ?? 0) : 0
      if (!chapters.length || (marked && ep !== last)) {
        chapters.push({ title: marked ? `第 ${ep} 话` : '' })
        last = ep
      }
      pages.push({ name: n, chapter: chapters.length - 1 })
    }
  }
  // Each chapter's pages contiguous (stable), then the counts.
  pages = pages
    .map((p, i) => ({ p, i }))
    .sort((a, b) => a.p.chapter - b.p.chapter || a.i - b.i)
    .map(({ p }) => p)
  const out: ComicChapter[] = chapters.map((c) => ({ title: c.title, start: 0, pageCount: 0 }))
  pages.forEach((p, i) => {
    const c = out[p.chapter]!
    if (c.pageCount === 0) c.start = i
    c.pageCount++
  })
  return { pages, chapters: out }
}
