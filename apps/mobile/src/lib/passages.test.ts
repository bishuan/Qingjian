import { describe, expect, it } from 'vitest'
import { passageHref, passageParam, toolbarPosition } from './passages'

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
  it('places the toolbar below the passage, above when there is no room', () => {
    const screen = { width: 390, height: 844 }
    const bar = { width: 320, height: 96 }
    const below = toolbarPosition({ x: 300, y: 100, width: 80, height: 24 }, 40, screen, bar)
    expect(below).toEqual({ left: 62, top: 176, below: true })
    const above = toolbarPosition({ x: 20, y: 700, width: 40, height: 24 }, 40, screen, bar, {
      top: 30,
      bottom: 34,
    })
    expect(above.below).toBe(false)
    expect(above.top).toBe(40 + 700 - 12 - 96)
    expect(above.left).toBe(8)
  })
})
