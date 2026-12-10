import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { halve, toCSS } from './generate.mjs'

const tokens = JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8'))
const css = toCSS(tokens)

describe('tokens → CSS', () => {
  it('emits DRD colours for light and dark', () => {
    expect(css).toContain('--primary: #3A7D77;')
    expect(css).toMatch(/\.dark \{[^}]*--primary: #7CC2B8;/)
  })
  it('emits the celadon brand scale, AI gradient and glass recipe', () => {
    expect(css).toContain('--brand-500: #5A9E96;')
    expect(css).toContain('--brand-600: #3A7D77;')
    expect(css).toContain('--hl-teal: #5A9E96;')
    expect(css).toContain('--sticky: #FFF6D6;')
    expect(css).toMatch(/\.dark \{[^}]*--sticky: #3A3424;/)
    expect(css).toContain('--ai-1: #6FB3A8;')
    expect(css).toContain('--ai-2: #8FA3D6;')
    expect(css).toContain('--glass-bg: rgba(255,255,255,.40);')
    expect(css).toContain('--glass-blur: blur(28px) saturate(1.5);')
    expect(css).toMatch(/\.dark \{[^}]*--glass-bg: rgba\(22,24,27,\.46\);/)
    expect(css).toMatch(/\.light \{[^}]*--glass-bg: rgba\(255,255,255,\.40\);/)
    expect(css).not.toMatch(/3A5BD9|6E5BFF|3A8DFF/i)
  })
  it('emits on-colours for primary and the AI gradient', () => {
    expect(css).toContain('--ai-on: #12302C;')
    expect(css).toContain('--ai-line: #CFDCE8;')
    expect(css).toContain('--on-primary: #FFFFFF;')
    expect(css).toMatch(/\.dark \{[^}]*--ai-line: #33405A;/)
    expect(css).toMatch(/\.dark \{[^}]*--on-primary: #0F2420;/)
  })
  it('emits the four reading themes', () => {
    for (const [name, bg] of [
      ['paper', '#F7F7F5'],
      ['green', '#E3EDDF'],
      ['sepia', '#F3E9D2'],
      ['night', '#141517'],
    ]) {
      expect(css).toMatch(new RegExp(`\\.rd-${name} \\{[^}]*--rd-bg: ${bg};`))
    }
  })
  it('emits type scale, spacing, radius and layout', () => {
    expect(css).toContain('--t-body: 400 15px/22px;')
    expect(css).toContain('--t-reading: 400 19px/1.85;')
    expect(css).toContain('--sp-8: 40px;')
    expect(css).toContain('--radius-full: 999px;')
    expect(css).toContain('--layout-readerColumn: 680px;')
    expect(css).toContain('--cm-bg-black: #0E0F11;')
  })
  it('halves motion durations for reduced motion', () => {
    expect(halve('250ms ease')).toBe('250ms ease'.replace('250', '125'))
    expect(css).toContain('prefers-reduced-motion')
  })
})
