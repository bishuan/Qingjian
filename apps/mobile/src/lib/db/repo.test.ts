import { describe, expect, it } from 'vitest'
import { nodeDb } from './node'
import { Library, cleanTags, type NewBook } from './repo'

const book = (p: Partial<NewBook> = {}): NewBook => ({
  hash: 'h1',
  format: 'epub',
  type: 'novel',
  title: '呐喊',
  authors: ['鲁迅'],
  lang: 'zh',
  series: '',
  seriesIndex: '',
  description: '',
  publisher: '',
  subjects: [],
  direction: 'ltr',
  pageCount: 3,
  size: 100,
  fileName: '呐喊.epub',
  file: 'books/x.epub',
  cover: 'covers/x.jpg',
  ...p,
})

function setup(start = 1_000_000) {
  let now = start
  const lib = new Library(nodeDb(), () => now)
  return { lib, tick: (ms = 1000) => (now += ms), now: () => now }
}

describe('Library: books', () => {
  it('adds, finds by hash and lists books with their progress', () => {
    const { lib, tick } = setup()
    const b = lib.addBook(book())
    expect(b).toMatchObject({ title: '呐喊', authors: ['鲁迅'], hasCover: true, uploaded: true })
    expect(lib.bookByHash('h1')?.id).toBe(b.id)
    expect(() => lib.addBook(book())).toThrow() // the hash is unique: no duplicates
    tick()
    const c = lib.addBook(book({ hash: 'h2', title: '彷徨', cover: '' }))
    expect(c.hasCover).toBe(false)
    expect(lib.books().map((x) => x.title)).toEqual(['彷徨', '呐喊'])
    tick()
    lib.saveProgress(b.id, {
      locator: 'epubcfi(/6/4!/4)',
      percent: 0.4,
      chapter: '一',
      deviceId: 'd',
      readSeconds: 0,
      day: '',
      updatedAt: Date.now() - 1e12, // an old client clock still saves (first write)
    })
    expect(lib.book(b.id)?.progress).toMatchObject({ percent: 0.4, chapter: '一', finished: false })
  })

  it('keeps the series a book was filed in at import (系列)', () => {
    const { lib } = setup()
    const a = lib.addBook(book({ hash: 's1', series: '青鸾殇', volume: '秦璐', inSeries: true }))
    const b = lib.addBook(book({ hash: 's2', series: 'ComicInfo 系列' }))
    expect(lib.book(a.id)).toMatchObject({ series: '青鸾殇', volume: '秦璐', inSeries: true })
    expect(lib.book(b.id)).toMatchObject({ series: 'ComicInfo 系列', volume: '', inSeries: false })
  })

  it('points a book at its files in a new import location', () => {
    const { lib } = setup()
    const b = lib.addBook(
      book({ format: 'cbz', type: 'comic', file: 'books/c', cover: 'books/c/0000.jpg' }),
      {
        pages: [
          { index: 0, file: 'books/c/0000.jpg', width: 800, height: 1200, chapter: 0 },
          { index: 1, file: 'books/c/0001.jpg', width: 800, height: 1200, chapter: 0 },
        ],
        chapters: [{ title: '第 7 话', start: 0, pageCount: 2 }],
      },
    )
    const dir = 'content://com.android.externalstorage.documents/tree/primary%3A%E9%9D%92%E7%AE%80/document/x'
    lib.relocateBook(b.id, {
      file: dir,
      cover: `${dir}%2F0000.jpg`,
      pages: [
        { index: 0, file: `${dir}%2F0000.jpg` },
        { index: 1, file: `${dir}%2F0001.jpg` },
      ],
    })
    expect(lib.book(b.id)).toMatchObject({ file: dir, cover: `${dir}%2F0000.jpg` })
    expect(lib.comicLayout(b.id).pages.map((p) => p.file)).toEqual([`${dir}%2F0000.jpg`, `${dir}%2F0001.jpg`])
    expect(lib.comicLayout(b.id).pages[1]).toMatchObject({ width: 800, height: 1200 })
  })

  it('keeps comic pages and chapters and removes everything with the book', () => {
    const { lib } = setup()
    const b = lib.addBook(book({ format: 'cbz', type: 'comic' }), {
      pages: [
        { index: 0, file: 'books/c/0000.jpg', width: 800, height: 1200, chapter: 0 },
        { index: 1, file: 'books/c/0001.jpg', width: 800, height: 1200, chapter: 0 },
      ],
      chapters: [{ title: '第 7 话', start: 0, pageCount: 2 }],
    })
    expect(lib.comicLayout(b.id).pages).toHaveLength(2)
    lib.saveIdea({ body: 'idea', bookId: b.id })
    lib.saveAnnotation(b.id, { kind: 'highlight', color: 'teal', locator: 'x' })
    expect(lib.deleteBook(b.id)?.file).toBe('books/x.epub')
    expect(lib.book(b.id)).toBeNull()
    expect(lib.comicLayout(b.id).pages).toHaveLength(0)
    expect(lib.annotations()).toHaveLength(0)
    expect(lib.ideas()[0]).toMatchObject({ body: 'idea' })
    expect(lib.ideas()[0]?.bookId).toBeUndefined()
  })
})

describe('Library: progress', () => {
  it('lets the last writer win and marks a finished book', () => {
    const { lib, now } = setup()
    const b = lib.addBook(book())
    const p = (percent: number, updatedAt: number) => ({
      locator: `l${percent}`,
      percent,
      chapter: '',
      deviceId: 'd',
      readSeconds: 30,
      day: '2026-12-10',
      updatedAt,
    })
    lib.saveProgress(b.id, p(0.5, now()))
    lib.saveProgress(b.id, p(0.2, now() - 10)) // stale
    expect(lib.progress(b.id)?.percent).toBe(0.5)
    lib.saveProgress(b.id, p(1, now() + 10))
    expect(lib.progress(b.id)).toMatchObject({ percent: 1, finished: true })
    // A clock far ahead is taken as now, so it cannot win forever.
    lib.saveProgress(b.id, p(0.9, now() + 3_600_000))
    expect(lib.progress(b.id)).toMatchObject({ percent: 1, updatedAt: now() + 10 })
  })

  it('adds up reading time into today / week / streak', () => {
    const { lib } = setup(new Date(2026, 11, 10, 12).getTime())
    const b = lib.addBook(book())
    lib.addReadingTime(b.id, '2026-12-10', 120)
    lib.addReadingTime(b.id, '2026-12-10', 60)
    lib.addReadingTime(b.id, '2026-12-09', 300)
    lib.addReadingTime(b.id, '2026-12-07', 50)
    expect(lib.readingStats()).toEqual({ todaySeconds: 180, weekSeconds: 530, streakDays: 2 })
  })
})

describe('Library: highlights, notes and ideas (server M2 rules)', () => {
  it('derives the kind, cleans tags and returns the book title', () => {
    const { lib } = setup()
    const b = lib.addBook(book())
    const a = lib.saveAnnotation(b.id, {
      id: 'a1',
      kind: 'highlight',
      color: 'amber',
      locator: 'epubcfi(/6/2!/4/2,/1:0,/1:5)',
      quote: '凡事总须研究',
      body: '  想法 ',
      tags: ['#重要', ' 重要 ', 'a  b'],
      position: 0.3,
    })
    expect(a).toMatchObject({ kind: 'note', bookTitle: '呐喊', tags: ['重要', 'a b'], color: 'amber' })
    expect(lib.patchAnnotation('a1', { body: '' })?.kind).toBe('highlight')
    expect(lib.annotations({ bookId: b.id, kind: 'highlight' })).toHaveLength(1)
  })

  it('last writer wins on updatedAt, and an id of another book is refused', () => {
    const { lib, now } = setup()
    const b = lib.addBook(book())
    const other = lib.addBook(book({ hash: 'h2' }))
    lib.saveAnnotation(b.id, {
      id: 'a',
      kind: 'highlight',
      color: 'teal',
      locator: 'x',
      body: 'new',
      updatedAt: now(),
    })
    const stale = lib.saveAnnotation(b.id, {
      id: 'a',
      kind: 'highlight',
      color: 'teal',
      locator: 'x',
      body: 'old',
      updatedAt: now() - 5,
    })
    expect(stale?.body).toBe('new')
    expect(
      lib.saveAnnotation(other.id, { id: 'a', kind: 'highlight', color: 'teal', locator: 'x' }),
    ).toBeNull()
  })

  it('tombstones deletes and revives with a newer save', () => {
    const { lib, tick, now } = setup()
    const b = lib.addBook(book())
    lib.saveAnnotation(b.id, { id: 'a', kind: 'highlight', color: 'teal', locator: 'x' })
    tick()
    expect(lib.deleteAnnotation('a')).toBe(true)
    expect(lib.annotations()).toHaveLength(0)
    expect(lib.annotation('a', true)?.deletedAt).toBe(now())
    tick()
    lib.saveAnnotation(b.id, { id: 'a', kind: 'highlight', color: 'teal', locator: 'x', updatedAt: now() })
    expect(lib.annotations()).toHaveLength(1)
  })

  it('stores ideas with and without a source and pins them', () => {
    const { lib, tick } = setup()
    const b = lib.addBook(book())
    lib.saveIdea({ body: '  free thought ' })
    tick()
    const i = lib.saveIdea({ body: 'from the book', bookId: b.id, locator: 'cfi', chapter: '一', quote: 'q' })
    expect(i).toMatchObject({ bookTitle: '呐喊', chapter: '一', kind: 'text' })
    expect(lib.ideas().map((x) => x.body)).toEqual(['from the book', 'free thought'])
    expect(lib.patchIdea(i!.id, { kind: 'sticky' })?.kind).toBe('sticky')
    expect(lib.saveIdea({ body: '   ' })).toBeNull()
    lib.deleteIdea(i!.id)
    expect(lib.ideas()).toHaveLength(1)
  })

  it('cleans tags like the server', () => {
    expect(cleanTags(['#a', 'a', '', 'x'.repeat(40)])).toEqual(['a', 'x'.repeat(32)])
  })
})

describe('Library: bookmarks and settings', () => {
  it('adds and removes bookmarks', () => {
    const { lib } = setup()
    const b = lib.addBook(book())
    const m = lib.addBookmark(b.id, { locator: 'cfi', percent: 0.2, chapter: '一' })
    expect(lib.bookmarks(b.id)).toEqual([m])
    lib.deleteBookmark(m.id)
    expect(lib.bookmarks(b.id)).toEqual([])
  })
  it('keeps key/value settings', () => {
    const { lib } = setup()
    lib.setSetting('k', 'v')
    expect(lib.setting('k')).toBe('v')
    lib.setSetting('k', null)
    expect(lib.setting('k')).toBeNull()
  })
})
