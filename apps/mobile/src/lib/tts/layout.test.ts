import { describe, expect, it } from 'vitest'
import {
  CARD_CHROME,
  CARD_MAX,
  CARD_MIN,
  COVER_MAX_WIDTH,
  GAP,
  SENTENCE_SIZES,
  TITLE_HEIGHT,
  lineHeightOf,
  playerLayout,
  sentenceFontSize,
} from './layout'

describe('playerLayout', () => {
  it('gives a tall phone the full cover and a four-line card', () => {
    expect(playerLayout(560)).toEqual({ cover: COVER_MAX_WIDTH, card: CARD_MAX })
  })

  it('shrinks the cover before the card on a shorter screen', () => {
    const l = playerLayout(380)
    expect(l.card).toBeGreaterThanOrEqual(CARD_MIN)
    expect(l.cover).toBeGreaterThan(0)
    expect(l.cover).toBeLessThan(COVER_MAX_WIDTH)
    expect(l.cover * 1.5 + l.card + TITLE_HEIGHT + 2 * GAP).toBeLessThanOrEqual(380)
  })

  it('leaves the cover out on a small screen (360×640)', () => {
    const l = playerLayout(220)
    expect(l.cover).toBe(0)
    expect(l.card).toBe(CARD_MIN)
  })

  it('always fits the space it is given, whatever the height', () => {
    for (let h = 200; h <= 900; h += 7) {
      const l = playerLayout(h)
      const used = (l.cover ? l.cover * 1.5 + GAP : 0) + l.card + TITLE_HEIGHT + GAP
      expect(used).toBeLessThanOrEqual(Math.max(h, CARD_MIN + TITLE_HEIGHT + GAP))
      expect(l.card).toBeGreaterThanOrEqual(CARD_MIN)
      expect(l.card).toBeLessThanOrEqual(CARD_MAX)
    }
  })

  it('does not depend on anything but the height', () => {
    expect(playerLayout(480)).toEqual(playerLayout(480))
    expect(playerLayout(-5).card).toBe(CARD_MIN)
  })
})

describe('sentenceFontSize', () => {
  const width = 411 - 40 - 32
  const height = CARD_MAX - CARD_CHROME

  it('keeps the largest size for a short sentence', () => {
    expect(sentenceFontSize('我家门前有两株树。', width, height)).toBe(SENTENCE_SIZES[0])
  })

  it('steps down for a long sentence so it still fits', () => {
    const text = '一株是枣树，还有一株也是枣树。'.repeat(5)
    const size = sentenceFontSize(text, width, height)
    expect(size).toBeLessThan(SENTENCE_SIZES[0])
    const lines = Math.ceil(text.length / Math.floor(width / size))
    expect(lines * lineHeightOf(size)).toBeLessThanOrEqual(height)
  })

  it('falls back to the smallest size (and scrolling) for a very long one', () => {
    expect(sentenceFontSize('字'.repeat(400), width, height)).toBe(14)
  })

  it('counts Latin letters as narrower than CJK characters', () => {
    const latin = 'a'.repeat(120)
    const cjk = '字'.repeat(120)
    expect(sentenceFontSize(latin, width, 90)).toBeGreaterThan(sentenceFontSize(cjk, width, 90))
  })
})
