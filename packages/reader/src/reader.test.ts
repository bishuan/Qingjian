import { describe, expect, it } from 'vitest'
import {
  BOOK_CSP,
  DEFAULT_THEME,
  clampFontSize,
  injectCSP,
  isHTMLType,
  markerRects,
  normalizeQuote,
  pageFraction,
  plainText,
  startFraction,
  themeCSS,
} from './index'

describe('themeCSS', () => {
  it('applies DRD reading theme colours, size and spacing', () => {
    const css = themeCSS({ name: 'sepia', fontSize: 22, font: 'kai', spacing: 'loose' })
    expect(css).toContain('color: #3B2F1E !important')
    expect(css).toContain('font-size: 22px !important')
    expect(css).toContain('line-height: 2.1 !important')
    expect(css).toContain('KaiTi')
    expect(css).toContain('text-indent: 2em')
  })
  it('uses a dark colour scheme for night', () => {
    expect(themeCSS({ ...DEFAULT_THEME, name: 'night' })).toContain('color-scheme: dark')
    expect(themeCSS(DEFAULT_THEME)).toContain('color-scheme: light')
  })
  it('clamps font sizes to 14–26', () => {
    expect(clampFontSize(8)).toBe(14)
    expect(clampFontSize(40)).toBe(26)
    expect(clampFontSize(Number.NaN)).toBe(19)
  })
})

describe('book CSP', () => {
  it('forbids scripts', () => {
    expect(BOOK_CSP).toContain("script-src 'none'")
  })
  it('injects a meta tag and strips scripts and inline handlers', () => {
    const html =
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title><script src="a.js"/>' +
      '<script>alert(1)</script></head><body onload="evil()"><p onclick=\'x()\'>hi</p></body></html>'
    const out = injectCSP(html)
    expect(out).toContain('<head><meta http-equiv="Content-Security-Policy"')
    expect(out).not.toMatch(/<script/i)
    expect(out).not.toContain('onload')
    expect(out).not.toContain('onclick')
    expect(out).toContain('<p>hi</p>')
  })
  it('adds a head when missing and ignores non-HTML', () => {
    expect(injectCSP('<html><body/></html>')).toMatch(/^<html><head><meta/)
    expect(injectCSP('body{}', 'text/css')).toBe('body{}')
    expect(isHTMLType('application/xhtml+xml; charset=utf-8')).toBe(true)
    expect(isHTMLType('image/png')).toBe(false)
  })
})

describe('pageFraction (fixed layout)', () => {
  it('reports the start of the visible page, and the last page as finished', () => {
    expect(pageFraction(0, 214)).toBe(0)
    expect(pageFraction(33, 214)).toBeCloseTo(33 / 214)
    expect(pageFraction(213, 214)).toBe(1)
    expect(pageFraction(0, 1)).toBe(1)
  })
})

describe('startFraction (reflowable)', () => {
  // Three sections of 1000, 3000 and 1000 characters.
  const sizes = [1000, 3000, 1000]
  it('reports where the visible page starts, not where it ends', () => {
    expect(startFraction(sizes, 0, 0, 0.25)).toBe(0)
    // 2nd page of the long section: 1000 + 0.25 × 3000 of 5000.
    expect(startFraction(sizes, 1, 0.25, 0.25)).toBeCloseTo(0.35)
    // foliate's own value for the same page would be the end: 0.5.
    expect(startFraction(sizes, 1, 0.25, 0.25)).toBeLessThan(0.5)
  })
  it('counts only the end of the last section as finished', () => {
    expect(startFraction(sizes, 1, 0.75, 0.25)).toBeCloseTo(0.65)
    expect(startFraction(sizes, 2, 0.5, 0.5)).toBe(1)
    expect(startFraction(sizes, 2, 0, 0.5)).toBeCloseTo(0.8)
  })
  it('skips non-linear sections and tolerates bad input', () => {
    expect(startFraction([0, 1000, 1000], 1, 0)).toBe(0)
    expect(startFraction([0, 1000, 1000], 2, 0)).toBe(0.5)
    expect(startFraction([], 0, 0)).toBe(0)
    expect(startFraction(sizes, 9, 0)).toBe(0)
  })
})

describe('highlights', () => {
  it('fills the lower 45% of each line box (marker)', () => {
    const rects = [
      { left: 10, top: 100, width: 200, height: 20 },
      { left: 10, top: 130, width: 0, height: 20 },
    ] as DOMRectReadOnly[]
    expect(markerRects(rects)).toEqual([{ left: 10, top: 111, width: 200, height: 9 }])
  })
  it('normalizes selected text into a quote', () => {
    expect(normalizeQuote('  其实地上\n  本没有路，\n\n\n走的人多了  ')).toBe(
      '其实地上 本没有路，\n走的人多了',
    )
    expect(normalizeQuote('x'.repeat(9000))).toHaveLength(8000)
    expect(normalizeQuote(' \n ')).toBe('')
  })
})

describe('plainText (AI 教学 reads the book)', () => {
  // A tiny stand-in for DOM nodes: tests run without a browser.
  type N = {
    nodeType: number
    nodeValue?: string
    localName?: string
    firstChild: N | null
    nextSibling: N | null
  }
  const el = (tag: string, ...kids: (N | string)[]): N => {
    const nodes: N[] = kids.map((k) =>
      typeof k === 'string' ? { nodeType: 3, nodeValue: k, firstChild: null, nextSibling: null } : k,
    )
    nodes.forEach((n, i) => (n.nextSibling = nodes[i + 1] ?? null))
    return { nodeType: 1, localName: tag, firstChild: nodes[0] ?? null, nextSibling: null }
  }
  it('puts each block on its own line and skips scripts and ruby text', () => {
    const body = el(
      'body',
      el('h1', '草原'),
      el('p', '这次，我  看到了', el('span', '草原'), '。'),
      el('script', 'var x'),
      el('p', el('ruby', '渲', el('rt', 'xuàn')), '染'),
      el('div', el('p', '  '), el('p', '一碧千里')),
    )
    expect(plainText(body as unknown as Node)).toBe('草原\n这次，我 看到了草原。\n渲染\n一碧千里')
  })
})
