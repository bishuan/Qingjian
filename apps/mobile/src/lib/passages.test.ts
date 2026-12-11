import { describe, expect, it } from 'vitest'
import { passageHref, passageParam, toolbarMetrics, toolbarPosition } from './passages'

describe('passages', () => {
  it('links back to a passage', () => {
    const cfi = 'epubcfi(/6/4!/4/2,/1:0,/1:4)'
    const href = passageHref('b 1', cfi)
    expect(href).toBe(`/read/b%201?at=${encodeURIComponent(cfi)}`)
    expect(passageParam(cfi)).toBe(cfi)
    expect(passageParam([cfi])).toBe(cfi)
    expect(passageParam('javascript:x')).toBeNull()
    expect(passageParam(undefined)).toBeNull()
  })
  it('places the toolbar above the passage, below its handles when there is no room', () => {
    const screen = { width: 390, height: 844 }
    const bar = { width: 320, height: 96 }
    const above = toolbarPosition({ x: 300, y: 300, width: 80, height: 24 }, 40, screen, bar)
    expect(above).toEqual({ left: 58, top: 40 + 300 - 12 - 96, below: false })
    const below = toolbarPosition({ x: 20, y: 40, width: 40, height: 24 }, 40, screen, bar, {
      top: 30,
      bottom: 34,
    })
    expect(below).toEqual({ left: 12, top: 40 + 40 + 24 + 30, below: true })
  })
  it('keeps the toolbar on screen for a passage at the right and bottom edges', () => {
    const screen = { width: 360, height: 780 }
    const inside = (r: { left: number; top: number }, bar: { width: number; height: number }) => {
      const w = Math.min(bar.width, screen.width - 24)
      expect(r.left).toBeGreaterThanOrEqual(12)
      expect(r.left + w).toBeLessThanOrEqual(screen.width - 12)
      expect(r.top).toBeGreaterThanOrEqual(12)
      expect(r.top + bar.height).toBeLessThanOrEqual(screen.height - 12)
    }
    // the bug report: a passage at the bottom right
    const bar = { width: 348, height: 96 }
    inside(toolbarPosition({ x: 250, y: 690, width: 100, height: 24 }, 0, screen, bar), bar)
    // wider than the screen (before the first layout): clamped to the margins
    const wide = { width: 500, height: 150 }
    const r = toolbarPosition({ x: 330, y: 700, width: 20, height: 20 }, 0, screen, wide)
    expect(r.left).toBe(12)
    inside(r, wide)
    // a selection as tall as the screen
    inside(toolbarPosition({ x: 0, y: 0, width: 360, height: 780 }, 0, screen, bar), bar)
  })
  it('narrows the buttons so every action and colour fits', () => {
    // 6 actions on a 360 dp phone: one row of 54 dp buttons
    expect(toolbarMetrics(6, 4, 360)).toEqual({ maxWidth: 336, tool: 53, swatch: 44 })
    expect(toolbarMetrics(5, 4, 412).tool).toBe(56)
    // far too narrow: 44 dp buttons that wrap to a second row
    expect(toolbarMetrics(6, 4, 280).tool).toBe(44)
    const m = toolbarMetrics(6, 4, 390)
    expect(6 * m.tool + 14).toBeLessThanOrEqual(m.maxWidth)
    expect(4 * m.swatch + 14).toBeLessThanOrEqual(m.maxWidth)
  })
})
