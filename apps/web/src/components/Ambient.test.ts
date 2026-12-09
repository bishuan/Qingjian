import { describe, expect, it } from 'vitest'
import { soften } from './Ambient'

describe('ambient cover tint', () => {
  it('keeps the hue of a dark cover but lifts it to a calm pastel', () => {
    // the deep green 《呐喊》 cover
    const t = soften([29, 68, 52])
    expect(t).toMatch(/^hsla\((15\d), (3\d|4\d|5\d)%, 74%, 0\.5\)$/)
  })
  it('turns greys into a celadon-leaning neutral rather than mud', () => {
    expect(soften([128, 128, 128])).toBe('hsla(170, 35%, 74%, 0.5)')
  })
})
