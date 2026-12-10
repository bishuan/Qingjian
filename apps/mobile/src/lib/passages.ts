/**
 * Pure helpers for notes on the App (no React Native imports, so they are
 * unit-tested with Vitest).
 */
import type { Rect } from '../reader/protocol'

/** Where the reader opens to jump back to a passage (F-NT-04). */
export const passageHref = (bookId: string, locator: string): string =>
  `/read/${encodeURIComponent(bookId)}?at=${encodeURIComponent(locator)}`

/** The `at` route param: a CFI to open at, or null. */
export const passageParam = (at: string | string[] | undefined): string | null => {
  const v = Array.isArray(at) ? at[0] : at
  return v && v.startsWith('epubcfi(') ? v : null
}

/**
 * Where the native selection toolbar goes, in screen dp: below the passage
 * (Android's own text-selection menu, if any, opens above it), or above when
 * there is no room below; always inside the screen.
 */
export function toolbarPosition(
  rect: Rect,
  /** The WebView's top on screen. */
  offsetTop: number,
  screen: { width: number; height: number },
  bar: { width: number; height: number },
  margin = { top: 0, bottom: 0 },
): { left: number; top: number; below: boolean } {
  const gap = 12
  const left = Math.max(8, Math.min(rect.x + rect.width / 2 - bar.width / 2, screen.width - bar.width - 8))
  const belowTop = offsetTop + rect.y + rect.height + gap
  if (belowTop + bar.height <= screen.height - margin.bottom - 8) return { left, top: belowTop, below: true }
  const aboveTop = offsetTop + rect.y - gap - bar.height
  return { left, top: Math.max(margin.top + 8, aboveTop), below: false }
}
