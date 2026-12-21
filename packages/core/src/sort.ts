/**
 * Shelf order (自然排序): titles compared the way a reader counts, so
 * 第2话 comes before 第10话 and 篇二 before 篇十. Runs of digits (half or
 * full width) and of Chinese numerals (一二三…十百千, 两, 零) are compared
 * as numbers; everything else letter by letter, ignoring case.
 */

const CN_DIGITS: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}
const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
const isCN = (c: string) => c in CN_DIGITS || c in CN_UNITS
const isDigit = (c: string) => (c >= '0' && c <= '9') || (c >= '０' && c <= '９')

/** The value of a run of Chinese numerals such as 十二, 二十, 一百零五 (NaN when it is not one). */
export function chineseNumber(run: string): number {
  let total = 0
  let digit = -1
  for (const c of run) {
    if (c in CN_DIGITS) {
      digit = CN_DIGITS[c]!
    } else {
      const unit = CN_UNITS[c]
      if (unit === undefined) return NaN
      total += (digit < 0 ? 1 : digit) * unit
      digit = -1
    }
  }
  return total + Math.max(digit, 0)
}

type Part = string | number

/** A title cut into text and numbers. */
export function titleKey(title: string): Part[] {
  const out: Part[] = []
  const chars = [...title.toLowerCase()]
  let i = 0
  while (i < chars.length) {
    const c = chars[i]!
    if (isDigit(c)) {
      let n = ''
      while (i < chars.length && isDigit(chars[i]!)) {
        const d = chars[i]!
        n += d >= '０' ? String(d.charCodeAt(0) - 0xff10) : d
        i++
      }
      out.push(Number(n))
    } else if (isCN(c)) {
      let run = ''
      while (i < chars.length && isCN(chars[i]!)) run += chars[i++]!
      const n = chineseNumber(run)
      out.push(Number.isNaN(n) ? run : n)
    } else {
      let s = ''
      while (i < chars.length && !isDigit(chars[i]!) && !isCN(chars[i]!)) s += chars[i++]!
      out.push(s)
    }
  }
  return out
}

const collator =
  typeof Intl !== 'undefined' ? new Intl.Collator(['zh-Hans-CN', 'en'], { sensitivity: 'base' }) : null

/** Compares two titles in shelf order (<0, 0, >0). */
export function compareTitles(a: string, b: string): number {
  const x = titleKey(a)
  const y = titleKey(b)
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const p = x[i]!
    const q = y[i]!
    if (typeof p === 'number' && typeof q === 'number') {
      if (p !== q) return p - q
      continue
    }
    // A number sorts before text at the same place ("3 体" before "三体" text).
    if (typeof p === 'number') return -1
    if (typeof q === 'number') return 1
    if (p !== q) return collator ? collator.compare(p, q) || (p < q ? -1 : 1) : p < q ? -1 : 1
  }
  return x.length - y.length || (a < b ? -1 : a > b ? 1 : 0)
}

/** How the shelf grid is ordered. */
export type ShelfSort = 'title' | 'recent' | 'added'

export interface ShelfSortable {
  title: string
  series?: string
  addedAt?: number
  /** Last opened or progress time (0 when never read). */
  readAt?: number
}

/**
 * Sorts a copy of `books`: by title (books of one series together, then 自然排序),
 * by the most recently read, or by the newest import.
 */
export function sortShelf<T extends ShelfSortable>(books: T[], by: ShelfSort): T[] {
  const out = [...books]
  const byTitle = (a: T, b: T) =>
    compareTitles(a.series || a.title, b.series || b.title) || compareTitles(a.title, b.title)
  if (by === 'title') out.sort(byTitle)
  else if (by === 'recent') out.sort((a, b) => (b.readAt ?? 0) - (a.readAt ?? 0) || byTitle(a, b))
  else out.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0) || byTitle(a, b))
  return out
}
