import type { Book } from '@qingjian/api'

/** 早上好 / 中午好 / 下午好 / 晚上好 by local hour. */
export function greetingKey(hour: number): 'morning' | 'noon' | 'afternoon' | 'evening' {
  if (hour >= 5 && hour < 11) return 'morning'
  if (hour >= 11 && hour < 13) return 'noon'
  if (hour >= 13 && hour < 18) return 'afternoon'
  return 'evening'
}

export type ShelfFilter = 'all' | 'reading' | 'comic' | 'novel' | 'pro' | 'done'
export const FILTERS: ShelfFilter[] = ['all', 'reading', 'comic', 'novel', 'pro', 'done']

/** F-SH-03 filter rules. */
export function matchFilter(b: Book, f: ShelfFilter): boolean {
  const p = b.progress
  switch (f) {
    case 'all':
      return true
    case 'reading':
      return !!p && !p.finished && p.percent > 0
    case 'done':
      return !!p?.finished
    default:
      return b.type === f
  }
}

export const percent = (x: number | undefined): number => Math.round((x ?? 0) * 100)

/**
 * Reader header: "title · chapter", without repeating a chapter that only
 * restates the title (a TXT book is one chapter named after the file).
 */
export function readerTitle(title: string | undefined, chapter: string | undefined): string {
  const t = title?.trim() ?? ''
  const c = chapter?.trim() ?? ''
  return c && c !== t ? [t, c].filter(Boolean).join(' · ') : t
}

/** DRD §11 time format as an i18n key (`time.<key>`) and its values. */
export function relativeTimeParts(
  ms: number,
  now = Date.now(),
): { key: 'justNow' | 'today' | 'yesterday' | 'date'; time: string; month: number; day: number } {
  const d = new Date(ms)
  const n = new Date(now)
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const parts = { time, month: d.getMonth() + 1, day: d.getDate() }
  if (now - ms < 60_000) return { key: 'justNow', ...parts }
  if (d.toDateString() === n.toDateString()) return { key: 'today', ...parts }
  if (d.toDateString() === new Date(now - 86_400_000).toDateString()) return { key: 'yesterday', ...parts }
  return { key: 'date', ...parts }
}

/** DRD §11 time format: 刚刚 / 今天 14:32 / 昨天 / 12月8日. */
export function relativeTime(ms: number, now = Date.now()): string {
  if (!ms) return ''
  const p = relativeTimeParts(ms, now)
  switch (p.key) {
    case 'justNow':
      return '刚刚'
    case 'today':
      return `今天 ${p.time}`
    case 'yesterday':
      return '昨天'
    default:
      return `${p.month}月${p.day}日`
  }
}

/** Local date and time "YYYY-MM-DD HH:mm" (an idea's 创建于 / 修改于). */
export function dateTime(ms: number): string {
  if (!ms) return ''
  const d = new Date(ms)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Local calendar date YYYY-MM-DD (reading stats are per local day). */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Stable colour for generated covers (F-SH-06). */
const COVER_COLORS: [string, string][] = [
  ['#15223F', '#FFFFFF'],
  ['#1D4434', '#E4CD94'],
  ['#C08A3E', '#22170C'],
  ['#6C8098', '#F4F5F7'],
  ['#D9664D', '#FFFFFF'],
  ['#F1EEE6', '#1C1D1F'],
  ['#0D0E10', '#F2F2F0'],
  ['#4A3B5C', '#F1E9F7'],
]
export function coverColors(title: string): [string, string] {
  let h = 0
  for (const ch of title) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return COVER_COLORS[h % COVER_COLORS.length]!
}

/** Corner badge for professional books and comic kinds (DRD §7.2.4). */
export function badgeOf(
  b: Pick<Book, 'type' | 'direction' | 'lang'>,
): { text: string; comic: boolean } | null {
  if (b.type === 'pro') return { text: '专业', comic: false }
  if (b.type !== 'comic') return null
  if (b.direction === 'ttb') return { text: '条漫', comic: true }
  if (b.direction === 'rtl' || /^ja/i.test(b.lang)) return { text: '日漫', comic: true }
  return { text: '彩漫', comic: true }
}

/** 1536 → "1.5 KB", 2147483648 → "2 GB" (binary units, as the server counts). */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  const s = v >= 10 || Number.isInteger(v) ? String(Math.round(v)) : v.toFixed(1)
  return `${s} ${units[i]}`
}
