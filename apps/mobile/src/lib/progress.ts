/**
 * Reading progress as the App reports it to PUT /api/books/{id}/progress —
 * the same shape and rules as the Web (locator = EPUB CFI for books, the
 * 0-based page index for comics; percent 0..1; read time capped per flush).
 */
import { percentOf } from '@qingjian/comic'
import { localDay } from '@qingjian/core'

export interface ProgressBody {
  locator: string
  percent: number
  chapter: string
  deviceId: string
  readSeconds: number
  day: string
  updatedAt: number
}

/** Seconds read since the last flush; nothing while the app was in the background; at most 5 minutes. */
export function readSeconds(since: number, now: number, active: boolean): number {
  if (!active || now <= since) return 0
  return Math.min(300, Math.round((now - since) / 1000))
}

/** Progress of a reflowable / PDF book from the reader's location. */
export function bookProgress(
  loc: { cfi: string; fraction: number; chapter: string },
  o: { deviceId: string; seconds: number; now?: Date },
): ProgressBody | null {
  if (!loc.cfi) return null
  const now = o.now ?? new Date()
  return {
    locator: loc.cfi,
    percent: clamp01(loc.fraction),
    chapter: loc.chapter,
    deviceId: o.deviceId,
    readSeconds: o.seconds,
    day: localDay(now),
    updatedAt: now.getTime(),
  }
}

/** Progress of a comic at page `page` (0-based) of `count`. */
export function comicProgress(
  page: number,
  count: number,
  o: { deviceId: string; seconds: number; chapter?: string; now?: Date },
): ProgressBody {
  const now = o.now ?? new Date()
  return {
    locator: String(page),
    percent: percentOf(page, count),
    chapter: o.chapter ?? '',
    deviceId: o.deviceId,
    readSeconds: o.seconds,
    day: localDay(now),
    updatedAt: now.getTime(),
  }
}

/** The page to resume a comic at from its saved locator (0 when absent or out of range). */
export function comicResumePage(locator: string | undefined | null, count: number): number {
  if (locator === undefined || locator === null || locator === '') return 0
  const n = Number(locator)
  return Number.isInteger(n) && n >= 0 && n < count ? n : 0
}

/** "已读 37%" style whole percent, never showing 0% once reading has started. */
export function shownPercent(fraction: number | undefined, started = false): number {
  const p = Math.round(clamp01(fraction ?? 0) * 100)
  return started && p === 0 && (fraction ?? 0) > 0 ? 1 : p
}

const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(Math.max(x, 0), 1) : 0)
