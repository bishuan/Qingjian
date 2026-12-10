/**
 * @qingjian/comic — comic paging rules shared by Web, desktop and App
 * (DRD §7.7, PRD F-CM-02/03/04/06/11, 技术方案 §6.2).
 *
 * Pure functions only: no DOM, no React.
 */

/** How a comic is read. `scroll` = 条漫, `ltr` = 翻页, `rtl` = 日漫. */
export type ReadMode = 'scroll' | 'ltr' | 'rtl'

/** Direction stored by the server: `ttb` marks a webtoon. */
export type Direction = 'ltr' | 'rtl' | 'ttb'

export interface PageSize {
  width: number
  height: number
}

/** Height / width ratio at or above which pages are a vertical webtoon. */
export const WEBTOON_RATIO = 2.5

/** Tap zones are left 30% / centre 40% / right 30%. */
export const TAP_ZONES = [0.3, 0.7] as const

/** Pages preloaded after the current one. */
export const PRELOAD_AHEAD = 5

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? (s[Math.floor(s.length / 2)] ?? 0) : 0
}

/** True when the median height/width ratio of the sampled pages reaches WEBTOON_RATIO. */
export function isWebtoon(pages: readonly PageSize[], sample = 8): boolean {
  const ratios = pages
    .slice(pages.length > 1 ? 1 : 0, sample + 1) // skip a leading cover
    .filter((p) => p.width > 0 && p.height > 0)
    .map((p) => p.height / p.width)
  return ratios.length > 0 && median(ratios) >= WEBTOON_RATIO
}

/**
 * Default reading mode (F-CM-03): tall pages → 条漫; Japanese metadata or a
 * right-to-left direction → 日漫; everything else → 翻页.
 */
export function defaultMode(opts: {
  direction?: Direction | string
  lang?: string
  pages?: readonly PageSize[]
}): ReadMode {
  if (opts.direction === 'ttb' || (opts.pages && isWebtoon(opts.pages))) return 'scroll'
  if (opts.direction === 'rtl' || /^ja\b/i.test(opts.lang ?? '')) return 'rtl'
  return 'ltr'
}

export type TapAction = 'prev' | 'next' | 'menu'

/**
 * Maps a tap at x (0..width) to an action. In 日漫 mode the sides swap:
 * tapping the left side goes to the next page (F-CM-04). 条漫 has no paging
 * zones: every tap toggles the menu (DRD §7.7.5).
 */
export function tapAction(x: number, width: number, mode: ReadMode): TapAction {
  if (mode === 'scroll' || width <= 0) return 'menu'
  const f = x / width
  const side: TapAction = f < TAP_ZONES[0] ? 'prev' : f >= TAP_ZONES[1] ? 'next' : 'menu'
  if (mode === 'rtl' && side !== 'menu') return side === 'prev' ? 'next' : 'prev'
  return side
}

/** Maps an arrow key to an action in the given mode (← is "next" in 日漫). */
export function keyAction(key: string, mode: ReadMode): TapAction | null {
  const left = key === 'ArrowLeft'
  const right = key === 'ArrowRight'
  if (key === 'ArrowDown' || key === 'PageDown' || key === ' ') return 'next'
  if (key === 'ArrowUp' || key === 'PageUp') return 'prev'
  if (!left && !right) return null
  if (mode === 'rtl') return left ? 'next' : 'prev'
  return left ? 'prev' : 'next'
}

/** A spread lists page indices in reading order (one or two pages). */
export type Spread = number[]

export interface SpreadOptions {
  /** Show two pages side by side. */
  double: boolean
  /** Keep the first page (cover) on its own. Default true. */
  coverAlone?: boolean
  /** Page sizes; landscape pages (already a spread) are shown alone. */
  pages?: readonly PageSize[]
  /** Episode index per page; a spread never crosses an episode boundary. */
  chapters?: readonly number[]
}

/** Splits pageCount pages into spreads (F-CM-06). */
export function buildSpreads(pageCount: number, o: SpreadOptions): Spread[] {
  const out: Spread[] = []
  if (!o.double) {
    for (let i = 0; i < pageCount; i++) out.push([i])
    return out
  }
  const wide = (i: number) => {
    const p = o.pages?.[i]
    return !!p && p.width > p.height
  }
  const coverAlone = o.coverAlone ?? true
  let i = 0
  while (i < pageCount) {
    const startsEpisode = i === 0 || (o.chapters && o.chapters[i] !== o.chapters[i - 1])
    const alone =
      wide(i) ||
      i + 1 >= pageCount ||
      wide(i + 1) ||
      (coverAlone && startsEpisode) ||
      (o.chapters !== undefined && o.chapters[i] !== o.chapters[i + 1])
    if (alone) {
      out.push([i])
      i += 1
    } else {
      out.push([i, i + 1])
      i += 2
    }
  }
  return out
}

/** Visual left-to-right order of a spread: 日漫 shows the first page on the right. */
export function visualOrder(spread: Spread, mode: ReadMode): Spread {
  return mode === 'rtl' ? [...spread].reverse() : [...spread]
}

/** Index of the spread containing page. */
export function spreadIndexOf(spreads: readonly Spread[], page: number): number {
  const i = spreads.findIndex((s) => s.includes(page))
  return i < 0 ? 0 : i
}

/** First page of the next / previous spread, clamped. */
export function stepPage(spreads: readonly Spread[], page: number, delta: 1 | -1): number {
  const i = Math.min(Math.max(spreadIndexOf(spreads, page) + delta, 0), spreads.length - 1)
  return spreads[i]?.[0] ?? 0
}

/**
 * Converts a slider position (0..count-1, left to right) to a page. In 日漫
 * mode the slider is reversed so the last page is on the left (DRD §7.7.4).
 */
export function sliderToPage(value: number, count: number, mode: ReadMode): number {
  const v = Math.min(Math.max(Math.round(value), 0), Math.max(count - 1, 0))
  return mode === 'rtl' ? count - 1 - v : v
}

/** Inverse of sliderToPage. */
export function pageToSlider(page: number, count: number, mode: ReadMode): number {
  return sliderToPage(page, count, mode)
}

/** Pages to preload after the current spread. */
export function preloadPages(current: number, count: number, ahead = PRELOAD_AHEAD): number[] {
  const out: number[] = []
  for (let i = current + 1; i < count && out.length < ahead; i++) out.push(i)
  return out
}

/** Picks a page image width (server buckets) for a slot of cssWidth at dpr. */
export function pageWidthFor(cssWidth: number, dpr = 1): number {
  const want = Math.ceil(cssWidth * Math.min(Math.max(dpr, 1), 3))
  for (const b of [360, 540, 720, 1080, 1440, 2160]) if (want <= b) return b
  return 2160
}

export interface Episode {
  title: string
  start: number
  pageCount: number
}

/** Episode index for a page. */
export function episodeOf(episodes: readonly Episode[], page: number): number {
  for (let i = episodes.length - 1; i >= 0; i--) if (page >= (episodes[i]?.start ?? 0)) return i
  return 0
}

/** "第 3 话 · 8 / 24" style label parts for the page pill. */
export function pageLabel(
  episodes: readonly Episode[],
  page: number,
): { episode: number; page: number; total: number } {
  const e = episodeOf(episodes, page)
  const ep = episodes[e]
  if (!ep) return { episode: 0, page: page + 1, total: page + 1 }
  return { episode: e, page: page - ep.start + 1, total: ep.pageCount }
}

/** Percent read, from the last visible page. */
export function percentOf(page: number, count: number): number {
  if (count <= 1) return count === 1 ? 1 : 0
  return Math.min(Math.max(page / (count - 1), 0), 1)
}

export * from './layout'
