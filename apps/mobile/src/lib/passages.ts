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

/** Space kept between the selection toolbar and the screen's edges. */
export const TOOLBAR_MARGIN = 12

/**
 * How wide the selection toolbar may be and how wide its buttons are, so
 * that every action and every colour fits on the screen: one row of actions,
 * one row of colours, buttons narrowed down to 44 dp before the actions wrap
 * to a second row.
 */
export function toolbarMetrics(
  tools: number,
  colors: number,
  screenWidth: number,
): { maxWidth: number; tool: number; swatch: number } {
  const maxWidth = Math.max(0, screenWidth - 2 * TOOLBAR_MARGIN)
  const inner = maxWidth - 14 // horizontal padding and border
  const tool = Math.max(44, Math.min(56, Math.floor(inner / Math.max(1, tools))))
  const swatch = Math.max(32, Math.min(44, Math.floor(inner / Math.max(1, colors))))
  return { maxWidth, tool, swatch }
}

/**
 * Where the native selection toolbar goes, in screen dp: centred on the
 * passage and above it (the selection handles hang below the passage), or
 * below the handles when there is no room above; always fully on screen,
 * TOOLBAR_MARGIN from every edge.
 */
export function toolbarPosition(
  rect: Rect,
  /** The WebView's top on screen. */
  offsetTop: number,
  screen: { width: number; height: number },
  bar: { width: number; height: number },
  margin = { top: 0, bottom: 0 },
): { left: number; top: number; below: boolean } {
  const m = TOOLBAR_MARGIN
  const gap = 12
  const handles = 30 // Android's selection handles under the last line
  const width = Math.min(bar.width, screen.width - 2 * m)
  const left = Math.round(
    Math.max(m, Math.min(rect.x + rect.width / 2 - width / 2, screen.width - width - m)),
  )
  const minTop = margin.top + m
  const maxTop = screen.height - margin.bottom - m - bar.height
  const aboveTop = offsetTop + rect.y - gap - bar.height
  if (aboveTop >= minTop) return { left, top: aboveTop, below: false }
  const belowTop = offsetTop + rect.y + rect.height + handles
  if (belowTop <= maxTop) return { left, top: belowTop, below: true }
  // A passage taller than the screen: keep the toolbar on screen, at the bottom.
  return { left, top: Math.max(minTop, maxTop), below: true }
}
