/**
 * Geometry of a bottom sheet (DRD §6), as numbers in dp worked out from the
 * window, the safe-area insets and the keyboard, so the first frame is
 * already right.
 *
 * The sheet used to take `maxHeight: '78%'` of the Modal's root view while
 * AI 助读's content had a fixed `0.74 × window` height: the content did not
 * shrink with the sheet, so the column overflowed and its last row (the
 * question field and the send button) was pushed off the bottom of the
 * screen. How far depended on the Modal root's height, which on Android is
 * still short on the first frame (it is only corrected by the next render),
 * so the field showed up after a tap. Nothing here depends on that root.
 */

/** A sheet never covers more than this share of the window (DRD §6: ≤ 78%). */
export const SHEET_MAX_FRACTION = 0.78
/** Room kept free above the sheet, under the status bar, to tap the scrim. */
export const SHEET_TOP_GAP = 24
/** Space between the sheet's last row and the gesture bar / keyboard. */
export const SHEET_BOTTOM_GAP = 12

export interface SheetMetrics {
  /** useWindowDimensions().height */
  windowHeight: number
  /** Safe-area insets: status bar on top, navigation / gesture bar below. */
  insets: { top: number; bottom: number }
  /**
   * Keyboard height as React Native reports it on Android (the IME above the
   * navigation bar, `endCoordinates.height`); 0 when it is hidden.
   */
  keyboard: number
}

export interface SheetLayout {
  /** Fixed height of the sheet (only for sheets that fill, like AI 助读). */
  height?: number
  /** Upper bound of the sheet's height: content-sized sheets scroll inside it. */
  maxHeight: number
  /** Inside the sheet, under its last row: clears the gesture bar. */
  paddingBottom: number
  /** Under the sheet: the keyboard's place, so the sheet sits on top of it. */
  keyboardSpacer: number
}

const clean = (n: number): number => (Number.isFinite(n) && n > 0 ? n : 0)

/**
 * `fill` (a share of the window) makes the sheet that tall, within the bound;
 * without it the sheet is as tall as its content up to `maxHeight`.
 */
export function sheetLayout(m: SheetMetrics, opts: { fill?: number } = {}): SheetLayout {
  const window = clean(m.windowHeight)
  const top = clean(m.insets.top)
  const bottom = clean(m.insets.bottom)
  const keyboard = clean(m.keyboard)
  // The keyboard covers the navigation bar, and the sheet's padding keeps
  // the last row a gap above whichever of the two is higher.
  const paddingBottom = bottom + SHEET_BOTTOM_GAP
  const room = window - top - SHEET_TOP_GAP - keyboard
  const maxHeight = Math.max(0, Math.round(Math.min(window * SHEET_MAX_FRACTION, room)))
  const layout: SheetLayout = { maxHeight, paddingBottom, keyboardSpacer: keyboard }
  if (opts.fill) layout.height = Math.min(Math.round(window * opts.fill), maxHeight)
  return layout
}

/** True for a colour with no transparency (#RGB, #RRGGBB, #RRGGBBFF, rgb(), rgba(…, 1)). */
export function isOpaque(colour: string): boolean {
  const c = colour.trim().toLowerCase()
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(c)) return true
  if (/^#[0-9a-f]{8}$/.test(c)) return c.endsWith('ff')
  if (/^#[0-9a-f]{4}$/.test(c)) return c.endsWith('f')
  if (/^rgb\(/.test(c)) return true
  const a = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/.exec(c)
  return !!a && Number(a[1]) >= 1
}
