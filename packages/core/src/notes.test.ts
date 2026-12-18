import type { Annotation } from '@qingjian/api'
import { describe, expect, it } from 'vitest'
import {
  cardHeight,
  groupByBook,
  groupByChapter,
  IDEA_CARD_LINES,
  ideaDraft,
  ideaText,
  marksOf,
  masonry,
  matchNote,
  newId,
  noteCounts,
  sourceLabel,
} from './notes'

const a = (p: Partial<Annotation>): Annotation => ({
  id: p.id ?? 'x',
  bookId: 'b1',
  bookTitle: '呐喊',
  kind: 'highlight',
  locator: 'epubcfi(/6/2!/4/2,/1:0,/1:2)',
  chapter: '',
  quote: 'q',
  body: '',
  color: 'teal',
  tags: [],
  position: 0,
  createdAt: 1,
  updatedAt: 1,
  textAt: 1,
  colorAt: 1,
  ...p,
})

describe('notes', () => {
  it('filters and counts by kind', () => {
    const list = [a({ kind: 'highlight' }), a({ kind: 'note' }), a({ kind: 'ai' }), a({ kind: 'note' })]
    expect(noteCounts(list)).toEqual({ all: 4, highlight: 1, note: 2, ai: 1 })
    expect(list.filter((x) => matchNote(x, 'note'))).toHaveLength(2)
    expect(list.filter((x) => matchNote(x, 'all'))).toHaveLength(4)
  })
  it('groups by book (newest first) and chapter (reading order)', () => {
    const list = [
      a({ id: '1', chapter: '故乡', position: 0.8, createdAt: 10 }),
      a({ id: '2', chapter: '序', position: 0.1, createdAt: 20 }),
      a({ id: '3', chapter: '故乡', position: 0.7, createdAt: 30 }),
      a({ id: '4', bookId: 'b2', bookTitle: '深度学习', chapter: '6.5', createdAt: 40 }),
    ]
    const books = groupByBook(list)
    expect(books.map((b) => [b.title, b.count])).toEqual([
      ['深度学习', 1],
      ['呐喊', 3],
    ])
    expect(books[1]!.chapters.map((c) => [c.chapter, c.items.map((x) => x.id)])).toEqual([
      ['序', ['2']],
      ['故乡', ['3', '1']],
    ])
    expect(groupByChapter([])).toEqual([])
  })
  it('balances masonry columns', () => {
    const cols = masonry([5, 1, 1, 1, 1, 1], 2, (n) => n)
    expect(cols).toEqual([[5], [1, 1, 1, 1, 1]])
    expect(masonry([1, 2, 3], 3, () => 1)).toEqual([[1], [2], [3]])
    expect(masonry([1], 0, () => 1)).toEqual([[1]])
    expect(cardHeight('一二三四五六\n七', 3, 2)).toBe(5)
  })
  it('makes time-ordered v7 ids', () => {
    const id = newId(0x18f00000000, () => 0.5)
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(id.startsWith('018f0000-0000')).toBe(true)
    expect(newId(2) > newId(1)).toBe(true)
  })
  it('labels sources and maps highlights to reader marks', () => {
    expect(sourceLabel('呐喊', '故乡')).toBe('呐喊 · 故乡')
    expect(sourceLabel('呐喊', '')).toBe('呐喊')
    const colors = { teal: '#1', amber: '#2', blue: '#3', rose: '#4' }
    expect(
      marksOf(
        [
          a({ color: 'amber', kind: 'note' }),
          a({ locator: '' }),
          a({ kind: 'ai', locator: 'epubcfi(/6/2!/4/2/1:0)' }),
        ],
        colors,
      ),
    ).toEqual([{ cfi: 'epubcfi(/6/2!/4/2,/1:0,/1:2)', color: '#2', note: true }])
  })

  it('caps a card at its visible lines', () => {
    const long = Array.from({ length: 20 }, (_, i) => `第${i}行`).join('\n')
    expect(cardHeight(long, 10, 3, IDEA_CARD_LINES)).toBe(3 + 6)
    expect(cardHeight('短', 10, 3, IDEA_CARD_LINES)).toBe(4)
    expect(cardHeight('一二三四五六七八九十'.repeat(10), 10, 0, 6)).toBe(6)
  })
  it('tells whether an idea draft changed and may be saved', () => {
    expect(ideaDraft('旧的', '旧的')).toEqual({ body: '旧的', dirty: false, canSave: true })
    expect(ideaDraft('旧的', '  旧的\n')).toEqual({ body: '旧的', dirty: false, canSave: true })
    expect(ideaDraft('旧的', '新的\n第二行 ')).toEqual({ body: '新的\n第二行', dirty: true, canSave: true })
    expect(ideaDraft('旧的', '  \n ')).toEqual({ body: '', dirty: true, canSave: false })
    // No full-width conversion: what was typed is kept.
    expect(ideaDraft('', 'a,b 1.5').body).toBe('a,b 1.5')
  })
  it('writes an idea as text to share', () => {
    expect(ideaText({ body: ' 想法 ' })).toBe('想法')
    expect(ideaText({ body: '想法', quote: '原文', bookTitle: '呐喊', chapter: '故乡' })).toBe(
      '想法\n\n「原文」\n\n——《呐喊》 · 故乡',
    )
    expect(ideaText({ body: 'Idea', quote: 'Text', bookTitle: 'Alice' }, 'en')).toBe(
      'Idea\n\n“Text”\n\n— Alice',
    )
    expect(ideaText({ body: '想法', quote: ' ', bookTitle: ' ', chapter: '章' })).toBe('想法')
  })
})
