import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { halve, toCSS } from './generate.mjs'

const tokens = JSON.parse(readFileSync(new URL('./tokens.json', import.meta.url), 'utf8'))
const css = toCSS(tokens)

describe('tokens → CSS', () => {
  it('emits DRD colours for light and dark', () => {
    expect(css).toContain('--primary: #3A5BD9;')
    expect(css).toMatch(/\.dark \{[^}]*--primary: #6F8CFF;/)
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
