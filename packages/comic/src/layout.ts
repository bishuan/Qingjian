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

// The marker may follow letters, digits or "_" ("OnePiece_Ch001_01.jpg",
// "p001_ch2.jpg"), so it is anchored on a non-letter rather than \b.
const EPISODE_RE =
  /(?:第\s*([0-9０-９]+)\s*[话話回集]|(?:^|[^a-z])ch(?:apter|\.)?\s*[_\- ]?([0-9]+)|(?:^|[^a-z])ep(?:isode)?\.?\s*[_\- ]?([0-9]+))/i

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

/** The archive's page images in natural order (what ComicInfo's <Page Image="N"> counts). */
export function sortedImages(names: string[]): string[] {
  return names.filter(isImageName).sort(naturalCompare)
}

/** Whether dir a contains dir b ("." contains everything). */
const isAncestor = (a: string, b: string) => a !== b && (a === '.' || b.startsWith(`${a}/`))

/** The folder every dir sits in ("." when none). */
function commonDir(dirs: string[]): string {
  if (!dirs.length) return '.'
  let parts = dirs[0]!.split('/')
  for (const d of dirs.slice(1)) {
    const q = d.split('/')
    let n = 0
    while (n < parts.length && n < q.length && parts[n] === q[n]) n++
    parts = parts.slice(0, n)
  }
  return parts.length ? parts.join('/') : '.'
}

/** A dir named below prefix, nested folders joined ("Vol 1 · Ch 1"). */
function relDir(prefix: string, dir: string): string {
  let rel = dir
  if (prefix !== '.' && dir !== prefix) rel = dir.slice(prefix.length + 1)
  else if (dir === prefix && prefix !== '.') rel = basename(dir)
  if (rel === '.') return ''
  return rel
    .split('/')
    .map((s) => s.replace(/_/g, ' ').trim())
    .join(' · ')
}

const chapterTitle = (dir: string, n: number): string => (!dir || dir === '.' ? `第 ${n} 话` : dir)

/**
 * Orders the page images of an archive and splits them into episodes: by
 * sub-folder when it has several (pages loose in a parent folder, such as a
 * cover at the root, open the first episode below it), else by "第N话 / Ch.N /
 * Ep.N" markers in the file names (unmarked pages join the episode around
 * them, episodes in number order), else one episode.
 */
export function layoutComic(names: string[]): ComicLayout {
  const imgs = sortedImages(names)
  const chapterOf: number[] = imgs.map(() => 0)
  const lead: boolean[] = imgs.map(() => false)
  const titles: string[] = []
  const dirSet = [...new Set(imgs.map(dirname))]
  const leaves = dirSet.filter((d) => !dirSet.some((o) => isAncestor(d, o))).sort(naturalCompare)
  if (dirSet.length > 1) {
    const prefix = commonDir(leaves)
    const idx = new Map<string, number>()
    leaves.forEach((d, i) => {
      idx.set(d, i)
      titles.push(chapterTitle(relDir(prefix, d), i + 1))
    })
    imgs.forEach((n, i) => {
      const d = dirname(n)
      const ci = idx.get(d)
      if (ci !== undefined) chapterOf[i] = ci
      else {
        lead[i] = true
        chapterOf[i] = Math.max(
          0,
          leaves.findIndex((l) => isAncestor(d, l)),
        )
      }
    })
  } else {
    const eps = imgs.map((n) => episodeNumber(basename(n)))
    const numbers = [...new Set(eps.filter((e): e is number => e !== null))].sort((a, b) => a - b)
    if (!numbers.length) titles.push('')
    else {
      const idx = new Map(numbers.map((ep, i) => [ep, i]))
      for (const ep of numbers) titles.push(`第 ${ep} 话`)
      // Unmarked pages join the episode before them; leading ones the first after.
      let cur = -1
      eps.forEach((ep, i) => {
        if (ep !== null) cur = idx.get(ep)!
        chapterOf[i] = cur
      })
      let next = -1
      for (let i = imgs.length - 1; i >= 0; i--) {
        const ep = eps[i]
        if (ep !== null && ep !== undefined) next = idx.get(ep)!
        if (chapterOf[i]! < 0) chapterOf[i] = next
      }
    }
  }
  const order = imgs
    .map((_, i) => i)
    .sort((a, b) => chapterOf[a]! - chapterOf[b]! || Number(lead[b]) - Number(lead[a]) || a - b)
  const pages: ComicPageEntry[] = order.map((i) => ({ name: imgs[i]!, chapter: chapterOf[i]! }))
  const out: ComicChapter[] = titles.map((title) => ({ title, start: 0, pageCount: 0 }))
  pages.forEach((p, i) => {
    const c = out[p.chapter]!
    if (c.pageCount === 0) c.start = i
    c.pageCount++
  })
  return { pages, chapters: out }
}
