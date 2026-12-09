import { describe, expect, it } from 'vitest'
import {
  BOOK_CSP,
  DEFAULT_THEME,
  clampFontSize,
  injectCSP,
  isHTMLType,
  pageFraction,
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
