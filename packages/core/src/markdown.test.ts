import type { Annotation, Idea } from '@qingjian/api'
import { describe, expect, it } from 'vitest'
import { annotationsMarkdown, ideasMarkdown } from './markdown'

const T = Date.UTC(2026, 11, 8, 6, 30) // 14:30 in UTC+8
const note = (p: Partial<Annotation>): Annotation => ({
  id: 'a',
  bookId: 'b1',
  bookTitle: '呐喊',
  kind: 'highlight',
  locator: 'epubcfi(/6/2!/4/2)',
  chapter: '狂人日记',
  quote: '凡事须得研究，\n才会明白。',
  body: '',
  color: 'teal',
  tags: [],
  position: 0.1,
  createdAt: T,
  updatedAt: T,
  textAt: T,
  colorAt: T,
  ...p,
})

describe('Markdown export (same document as the server)', () => {
  it('groups one book by chapter in reading order', () => {
    const md = annotationsMarkdown(
      [note({ id: '2', position: 0.5, kind: 'note', body: '想法', tags: ['#重要'] }), note({ id: '1' })],
      { bookTitle: '呐喊', now: new Date(T), tzOffset: 480 },
    )
    expect(md).toBe(
      '# 青简笔记 · 《呐喊》\n\n导出于 2026-12-08 14:30 · 共 2 条\n\n## 狂人日记\n\n' +
        '> 凡事须得研究，\n> 才会明白。\n\n<sub>划线 · 2026-12-08 14:30</sub>\n\n' +
        '> 凡事须得研究，\n> 才会明白。\n\n想法\n\n<sub>想法 · 2026-12-08 14:30 · ##重要</sub>\n',
    )
  })
  it('lists ideas newest first with their source, in English', () => {
    const ideas: Idea[] = [
      { id: '1', kind: 'text', body: 'old', createdAt: T, updatedAt: T },
      {
        id: '2',
        kind: 'text',
        body: 'new',
        bookId: 'b',
        bookTitle: 'Book',
        chapter: 'One',
        quote: 'q',
        createdAt: T + 60_000,
        updatedAt: T,
      },
    ]
    const md = ideasMarkdown(ideas, { lang: 'en', now: new Date(T), tzOffset: 0 })
    expect(md).toBe(
      '# Qingjian ideas\n\nExported 2026-12-08 06:30 · 2 entries\n\n## 2026-12-08 06:31\n\nnew\n\n> q\n>\n> — From *Book* · One\n\n## 2026-12-08 06:30\n\nold\n',
    )
  })
})
