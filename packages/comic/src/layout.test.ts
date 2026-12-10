import { describe, expect, it } from 'vitest'
import { episodeNumber, isImageName, layoutComic, naturalCompare } from './layout'

describe('comic layout (same rules as the server)', () => {
  it('sorts naturally', () => {
    expect(['p10.jpg', 'p2.jpg', 'P1.jpg'].sort(naturalCompare)).toEqual(['P1.jpg', 'p2.jpg', 'p10.jpg'])
    expect(['第10话', '第2话'].sort(naturalCompare)).toEqual(['第2话', '第10话'])
    expect(naturalCompare('a01', 'a1')).toBe(0)
  })
  it('keeps only page images', () => {
    expect(isImageName('a/001.WEBP')).toBe(true)
    expect(isImageName('__MACOSX/001.jpg')).toBe(false)
    expect(isImageName('a/.hidden.jpg')).toBe(false)
    expect(isImageName('ComicInfo.xml')).toBe(false)
  })
  it('reads episode numbers', () => {
    expect(episodeNumber('第１２话_01.jpg')).toBe(12)
    expect(episodeNumber('Ch.3-01.png')).toBe(3)
    expect(episodeNumber('ep 7.png')).toBe(7)
    expect(episodeNumber('001.jpg')).toBeNull()
  })
  it('splits by folder', () => {
    const l = layoutComic(['第2话/02.jpg', '第2话/01.jpg', '第1话/10.jpg', '第1话/9.jpg', 'ComicInfo.xml'])
    expect(l.pages.map((p) => p.name)).toEqual([
      '第1话/9.jpg',
      '第1话/10.jpg',
      '第2话/01.jpg',
      '第2话/02.jpg',
    ])
    expect(l.chapters).toEqual([
      { title: '第1话', start: 0, pageCount: 2 },
      { title: '第2话', start: 2, pageCount: 2 },
    ])
  })
  it('splits by episode markers in flat archives', () => {
    const l = layoutComic(['ch1_01.jpg', 'ch1_02.jpg', 'ch2_01.jpg'])
    expect(l.chapters.map((c) => [c.title, c.start, c.pageCount])).toEqual([
      ['第 1 话', 0, 2],
      ['第 2 话', 2, 1],
    ])
  })
  it('makes one untitled episode otherwise', () => {
    const l = layoutComic(['000_cover.jpg', '001.jpg'])
    expect(l.chapters).toEqual([{ title: '', start: 0, pageCount: 2 }])
  })
})
