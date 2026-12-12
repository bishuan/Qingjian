import { describe, expect, it } from 'vitest'
import { palette } from '../theme'
import { readerChrome } from './reading'
import { isOpaque, SHEET_BOTTOM_GAP, SHEET_MAX_FRACTION, SHEET_TOP_GAP, sheetLayout } from './sheet'

// The vivo phone from the bug report: 900×2000 px at 2.25 → 400×889 dp,
// status bar 49 dp, gesture bar 21 dp.
const vivo = { windowHeight: 889, insets: { top: 49, bottom: 21 }, keyboard: 0 }
const AI_FILL = 0.74

describe('sheetLayout', () => {
  it('gives AI 助读 a fixed height inside the 78% bound', () => {
    const l = sheetLayout(vivo, { fill: AI_FILL })
    expect(l.height).toBe(Math.round(889 * AI_FILL))
    expect(l.maxHeight).toBe(Math.round(889 * SHEET_MAX_FRACTION))
    expect(l.height).toBeLessThanOrEqual(l.maxHeight)
    expect(l.keyboardSpacer).toBe(0)
  })

  it('keeps the last row above the gesture bar', () => {
    const l = sheetLayout(vivo, { fill: AI_FILL })
    expect(l.paddingBottom).toBe(21 + SHEET_BOTTOM_GAP)
    // The sheet's own height already holds the padding: nothing is pushed below the window.
    const top = vivo.windowHeight - l.keyboardSpacer - (l.height ?? 0)
    expect(top).toBeGreaterThanOrEqual(vivo.insets.top + SHEET_TOP_GAP)
  })

  it('does not depend on the Modal root (the old layout overflowed it on the first frame)', () => {
    // Before: content fixed at 0.74 × window, sheet capped at 78% of the
    // Modal root; on the first frame the root was 1850 px = 822 dp.
    const oldOverflow = (root: number) =>
      8 + 5 + 8 + Math.round(889 * AI_FILL) + 21 + 12 - root * SHEET_MAX_FRACTION
    expect(oldOverflow(822)).toBeGreaterThan(40) // the input row off screen (screenshot 1)
    expect(oldOverflow(889)).toBeGreaterThan(0) // still on the gesture bar after a tap (screenshot 2)
    // Now every number comes from the window and the insets alone, and the
    // handle, content and padding all fit inside the sheet's own height.
    const l = sheetLayout(vivo, { fill: AI_FILL })
    expect((l.height ?? 0) + vivo.insets.top + SHEET_TOP_GAP).toBeLessThanOrEqual(vivo.windowHeight)
  })

  it('moves up and shrinks when the keyboard is up', () => {
    const l = sheetLayout({ ...vivo, keyboard: 300 }, { fill: AI_FILL })
    expect(l.keyboardSpacer).toBe(300)
    expect(l.height).toBe(889 - 49 - SHEET_TOP_GAP - 300)
    // Last row: above the keyboard (which also covers the gesture bar).
    expect(l.paddingBottom).toBeGreaterThanOrEqual(SHEET_BOTTOM_GAP)
    const top = vivo.windowHeight - l.keyboardSpacer - (l.height ?? 0)
    expect(top).toBe(49 + SHEET_TOP_GAP)
  })

  it('caps content-sized sheets without fixing their height', () => {
    const l = sheetLayout(vivo)
    expect(l.height).toBeUndefined()
    expect(l.maxHeight).toBe(Math.round(889 * SHEET_MAX_FRACTION))
  })

  it('fits a small screen with a three-button bar', () => {
    const l = sheetLayout(
      { windowHeight: 640, insets: { top: 24, bottom: 48 }, keyboard: 260 },
      { fill: AI_FILL },
    )
    expect(l.height).toBe(640 - 24 - SHEET_TOP_GAP - 260)
    expect(l.paddingBottom).toBe(48 + SHEET_BOTTOM_GAP)
  })

  it('never goes negative on odd input', () => {
    const l = sheetLayout(
      { windowHeight: Number.NaN, insets: { top: -1, bottom: -1 }, keyboard: 9999 },
      { fill: 1 },
    )
    expect(l.maxHeight).toBe(0)
    expect(l.height).toBe(0)
    expect(l.paddingBottom).toBe(SHEET_BOTTOM_GAP)
  })
})

describe('sheet colours are opaque', () => {
  it('isOpaque', () => {
    expect(isOpaque('#FBFBF9')).toBe(true)
    expect(isOpaque('#fff')).toBe(true)
    expect(isOpaque('#FFFFFFFF')).toBe(true)
    expect(isOpaque('rgb(1,2,3)')).toBe(true)
    expect(isOpaque('rgba(30,31,34,1)')).toBe(true)
    expect(isOpaque('rgba(255,255,255,.94)')).toBe(false)
    expect(isOpaque('#FFFFFFF0')).toBe(false)
    expect(isOpaque('transparent')).toBe(false)
  })

  it('app palette, light and dark', () => {
    for (const dark of [false, true]) {
      const p = palette(dark)
      expect(isOpaque(p.sheet), `${dark ? 'dark' : 'light'} sheet ${p.sheet}`).toBe(true)
      expect(isOpaque(p.glassStrong)).toBe(false) // the reason sheets no longer use it
    }
    expect(palette(false).sheet).not.toBe(palette(true).sheet)
  })

  it('reading page sheets, day (纸白 / 护眼 / 羊皮) and night', () => {
    for (const night of [false, true]) expect(isOpaque(readerChrome(night).sheet)).toBe(true)
  })
})
