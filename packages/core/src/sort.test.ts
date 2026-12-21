import { describe, expect, it } from 'vitest'
import { chineseNumber, compareTitles, sortShelf } from './sort'

const order = (xs: string[]) => [...xs].sort(compareTitles)

describe('自然排序', () => {
  it('reads Chinese numerals', () => {
    expect(chineseNumber('十')).toBe(10)
    expect(chineseNumber('十二')).toBe(12)
    expect(chineseNumber('二十')).toBe(20)
    expect(chineseNumber('一百零五')).toBe(105)
    expect(chineseNumber('两千')).toBe(2000)
  })

  it('orders numbers by value, Arabic, full-width and Chinese', () => {
    expect(order(['第10话', '第2话', '第1话'])).toEqual(['第1话', '第2话', '第10话'])
    expect(order(['青鸾殇 方岚篇十', '青鸾殇 方岚篇二', '青鸾殇 方岚篇一'])).toEqual([
      '青鸾殇 方岚篇一',
      '青鸾殇 方岚篇二',
      '青鸾殇 方岚篇十',
    ])
    expect(order(['Vol.10', 'vol.9', 'Vol.１１'])).toEqual(['vol.9', 'Vol.10', 'Vol.１１'])
    expect(order(['第十一卷', '第二卷', '第一卷'])).toEqual(['第一卷', '第二卷', '第十一卷'])
  })

  it('keeps a series together on the shelf', () => {
    const books = [
      { title: '秦璐 3', series: '青鸾殇', addedAt: 3 },
      { title: '呐喊', addedAt: 2 },
      { title: '秦璐 1', series: '青鸾殇', addedAt: 1 },
    ]
    expect(sortShelf(books, 'title').map((b) => b.title)).toEqual(['呐喊', '秦璐 1', '秦璐 3'])
    expect(sortShelf(books, 'added').map((b) => b.title)).toEqual(['秦璐 3', '呐喊', '秦璐 1'])
  })
})
