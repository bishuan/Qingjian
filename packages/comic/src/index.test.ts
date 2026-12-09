import { describe, expect, it } from 'vitest'
import {
  buildSpreads,
  defaultMode,
  episodeOf,
  isWebtoon,
  keyAction,
  pageLabel,
  pageToSlider,
  pageWidthFor,
  percentOf,
  preloadPages,
  sliderToPage,
  spreadIndexOf,
  stepPage,
  tapAction,
  visualOrder,
} from './index'

const portrait = { width: 760, height: 1133 }
const tall = { width: 760, height: 2266 }

describe('webtoon detection', () => {
  it('uses the median ratio and skips a cover', () => {
    expect(isWebtoon([portrait, tall, tall, tall])).toBe(true)
    expect(isWebtoon([tall, portrait, portrait])).toBe(false)
    expect(isWebtoon([])).toBe(false)
    expect(isWebtoon([{ width: 100, height: 250 }])).toBe(true) // exactly 2.5
  })
})

describe('defaultMode', () => {
  it('prefers webtoon, then Japanese/RTL, then LTR', () => {
    expect(defaultMode({ direction: 'ttb' })).toBe('scroll')
    expect(defaultMode({ direction: 'ltr', pages: [portrait, tall, tall] })).toBe('scroll')
    expect(defaultMode({ direction: 'rtl' })).toBe('rtl')
    expect(defaultMode({ lang: 'ja-JP' })).toBe('rtl')
    expect(defaultMode({ lang: 'jav' })).toBe('ltr')
    expect(defaultMode({ direction: 'ltr', lang: 'zh' })).toBe('ltr')
  })
})

describe('tap zones 30/40/30', () => {
  const w = 1000
  it('maps LTR sides', () => {
    expect(tapAction(0, w, 'ltr')).toBe('prev')
    expect(tapAction(299, w, 'ltr')).toBe('prev')
    expect(tapAction(300, w, 'ltr')).toBe('menu')
    expect(tapAction(699, w, 'ltr')).toBe('menu')
    expect(tapAction(700, w, 'ltr')).toBe('next')
  })
  it('swaps sides in 日漫 mode: left is next', () => {
    expect(tapAction(100, w, 'rtl')).toBe('next')
    expect(tapAction(900, w, 'rtl')).toBe('prev')
    expect(tapAction(500, w, 'rtl')).toBe('menu')
  })
  it('has no paging zones in 条漫 mode', () => {
    expect(tapAction(10, w, 'scroll')).toBe('menu')
    expect(tapAction(990, w, 'scroll')).toBe('menu')
  })
  it('maps arrow keys with the direction', () => {
    expect(keyAction('ArrowLeft', 'ltr')).toBe('prev')
    expect(keyAction('ArrowLeft', 'rtl')).toBe('next')
    expect(keyAction('ArrowRight', 'rtl')).toBe('prev')
    expect(keyAction('PageDown', 'scroll')).toBe('next')
    expect(keyAction('a', 'ltr')).toBeNull()
  })
})

describe('spreads', () => {
  it('single page mode', () => {
    expect(buildSpreads(3, { double: false })).toEqual([[0], [1], [2]])
  })
  it('keeps the cover alone and pairs the rest', () => {
    expect(buildSpreads(6, { double: true })).toEqual([[0], [1, 2], [3, 4], [5]])
    expect(buildSpreads(4, { double: true, coverAlone: false })).toEqual([
      [0, 1],
      [2, 3],
    ])
  })
  it('never pairs a landscape page', () => {
    const pages = [portrait, portrait, { width: 2000, height: 1400 }, portrait, portrait]
    expect(buildSpreads(5, { double: true, coverAlone: false, pages })).toEqual([[0, 1], [2], [3, 4]])
  })
  it('does not cross episode boundaries', () => {
    expect(buildSpreads(5, { double: true, chapters: [0, 0, 0, 1, 1] })).toEqual([[0], [1, 2], [3], [4]])
  })
  it('shows the first page on the right in 日漫', () => {
    expect(visualOrder([3, 4], 'rtl')).toEqual([4, 3])
    expect(visualOrder([3, 4], 'ltr')).toEqual([3, 4])
  })
  it('steps by spread and clamps', () => {
    const s = buildSpreads(6, { double: true })
    expect(spreadIndexOf(s, 4)).toBe(2)
    expect(stepPage(s, 1, 1)).toBe(3)
    expect(stepPage(s, 2, -1)).toBe(0)
    expect(stepPage(s, 5, 1)).toBe(5)
    expect(stepPage(s, 0, -1)).toBe(0)
  })
})

describe('slider', () => {
  it('is reversed in 日漫 mode', () => {
    expect(sliderToPage(0, 24, 'rtl')).toBe(23)
    expect(sliderToPage(23, 24, 'rtl')).toBe(0)
    expect(pageToSlider(0, 24, 'rtl')).toBe(23)
    expect(sliderToPage(5, 24, 'ltr')).toBe(5)
    expect(sliderToPage(99, 24, 'ltr')).toBe(23)
  })
})

describe('helpers', () => {
  it('preloads the next 5 pages', () => {
    expect(preloadPages(2, 10)).toEqual([3, 4, 5, 6, 7])
    expect(preloadPages(8, 10)).toEqual([9])
  })
  it('picks server width buckets', () => {
    expect(pageWidthFor(470, 2)).toBe(1080)
    expect(pageWidthFor(300, 1)).toBe(360)
    expect(pageWidthFor(3000, 3)).toBe(2160)
  })
  it('finds episodes and labels', () => {
    const eps = [
      { title: '第 1 话', start: 0, pageCount: 3 },
      { title: '第 2 话', start: 3, pageCount: 2 },
    ]
    expect(episodeOf(eps, 4)).toBe(1)
    expect(pageLabel(eps, 4)).toEqual({ episode: 1, page: 2, total: 2 })
  })
  it('computes percent', () => {
    expect(percentOf(0, 1)).toBe(1)
    expect(percentOf(4, 9)).toBe(0.5)
  })
})
