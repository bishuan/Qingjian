import type { Annotation, Idea, ProgressView } from '@qingjian/api'
import { describe, expect, it } from 'vitest'
import { nodeDb } from '../db/node'
import { Library, type NewBook } from '../db/repo'
import { runSync, type SyncServer } from './sync'

const URL = 'http://nas:8080'

/** An in-memory server with the real server's last-writer-wins rules. */
class FakeServer implements SyncServer {
  progressBy = new Map<string, ProgressView>()
  notes = new Map<string, Annotation>()
  ideaRows = new Map<string, Idea>()
  books = new Set(['s1'])
  async progress(bookId: string) {
    return this.books.has(bookId) ? this.progressBy.get(bookId) : null
  }
  async saveProgress(
    bookId: string,
    p: { locator: string; percent: number; chapter: string; updatedAt: number },
  ) {
    const cur = this.progressBy.get(bookId)
    if (!cur || p.updatedAt >= cur.updatedAt)
      this.progressBy.set(bookId, { ...p, finished: p.percent >= 0.999 })
  }
  async annotations(bookId: string) {
    return [...this.notes.values()].filter((a) => a.bookId === bookId)
  }
  async saveAnnotation(bookId: string, a: Parameters<SyncServer['saveAnnotation']>[1]) {
    const cur = this.notes.get(a.id)
    if (cur && a.updatedAt! < cur.updatedAt) return
    this.notes.set(a.id, {
      id: a.id,
      bookId,
      bookTitle: '',
      kind: a.kind,
      locator: a.locator,
      chapter: a.chapter ?? '',
      quote: a.quote ?? '',
      body: a.body ?? '',
      color: a.color,
      tags: a.tags ?? [],
      position: a.position ?? 0,
      createdAt: a.createdAt ?? a.updatedAt!,
      updatedAt: a.updatedAt!,
      textAt: a.updatedAt!,
      colorAt: a.updatedAt!,
    })
  }
  async deleteAnnotation(id: string) {
    this.notes.delete(id)
  }
  async ideas() {
    return [...this.ideaRows.values()]
  }
  async saveIdea(i: Parameters<SyncServer['saveIdea']>[0]) {
    const cur = this.ideaRows.get(i.id)
    if (cur && i.updatedAt! < cur.updatedAt) return
    this.ideaRows.set(i.id, { ...i, createdAt: i.createdAt!, updatedAt: i.updatedAt! })
  }
  async deleteIdea(id: string) {
    this.ideaRows.delete(id)
  }
  /** Content hash → book id, as the scanner / upload stored them. */
  hashes = new Map<string, string>()
  matchCalls: string[][] = []
  async matchBooks(hashes: string[]) {
    this.matchCalls.push(hashes)
    return new Map(hashes.filter((h) => this.hashes.has(h)).map((h) => [h, this.hashes.get(h)!]))
  }
}

const newBook = (p: Partial<NewBook>): NewBook => ({
  hash: 'h',
  format: 'epub',
  type: 'novel',
  title: 'T',
  authors: [],
  lang: '',
  series: '',
  seriesIndex: '',
  description: '',
  publisher: '',
  subjects: [],
  direction: 'ltr',
  pageCount: 1,
  size: 1,
  fileName: 't.epub',
  file: 'books/t.epub',
  cover: '',
  ...p,
})

function phone(start: number) {
  let now = start
  const lib = new Library(nodeDb(), () => now)
  return { lib, set: (t: number) => (now = t) }
}

describe('runSync', () => {
  it('merges progress, notes and ideas both ways with last writer wins', async () => {
    const server = new FakeServer()
    const { lib, set } = phone(1000)
    const linked = lib.addBook(newBook({ hash: 'a', serverId: 's1', serverUrl: URL }))
    lib.addBook(newBook({ hash: 'b' })) // imported on the phone: not synced

    // Phone: progress, a highlight and an idea from the linked book.
    lib.saveProgress(linked.id, {
      locator: 'cfi-phone',
      percent: 0.3,
      chapter: '一',
      deviceId: 'p',
      readSeconds: 10,
      day: '2026-12-10',
      updatedAt: 1000,
    })
    lib.saveAnnotation(linked.id, {
      id: 'n1',
      kind: 'highlight',
      color: 'teal',
      locator: 'cfi1',
      updatedAt: 1000,
    })
    lib.saveIdea({ id: 'i1', body: 'from phone', bookId: linked.id, locator: 'cfi1', updatedAt: 1000 })
    // Server: a newer note from the web and a free idea.
    await server.saveAnnotation('s1', {
      id: 'n2',
      kind: 'note',
      color: 'rose',
      locator: 'cfi2',
      body: 'web',
      updatedAt: 900,
    })
    await server.saveIdea({ id: 'i2', kind: 'text', body: 'from web', updatedAt: 950 })

    const first = await runSync(lib, server, URL, 'phone')
    expect(first).toEqual({ up: 3, down: 2, missing: 0, linked: 0 })
    expect(server.progressBy.get('s1')?.locator).toBe('cfi-phone')
    expect(server.ideaRows.get('i1')).toMatchObject({ bookId: 's1', locator: 'cfi1' })
    expect(
      lib
        .annotations({ bookId: linked.id })
        .map((a) => a.id)
        .sort(),
    ).toEqual(['n1', 'n2'])
    expect(
      lib
        .ideas()
        .map((i) => i.body)
        .sort(),
    ).toEqual(['from phone', 'from web'])

    // Nothing changed: nothing moves.
    expect(await runSync(lib, server, URL, 'phone')).toEqual({ up: 0, down: 0, missing: 0, linked: 0 })

    // The web reads further and deletes n1; the phone edits n2 later than anyone.
    server.progressBy.set('s1', {
      locator: 'cfi-web',
      percent: 0.6,
      chapter: '二',
      finished: false,
      updatedAt: 3000,
    })
    await server.deleteAnnotation('n1')
    set(4000)
    lib.patchAnnotation('n2', { body: 'phone wins' })
    lib.deleteIdea('i2')

    const third = await runSync(lib, server, URL, 'phone')
    expect(third).toEqual({ up: 2, down: 2, missing: 0, linked: 0 })
    expect(lib.progress(linked.id)?.locator).toBe('cfi-web')
    expect(lib.annotations({ bookId: linked.id }).map((a) => a.id)).toEqual(['n2'])
    expect(server.notes.get('n2')?.body).toBe('phone wins')
    expect(server.ideaRows.has('i2')).toBe(false)
    expect(lib.idea('i2', true)).toBeNull() // the tombstone is gone once the server has the delete
  })

  it('counts linked books the server no longer has', async () => {
    const server = new FakeServer()
    server.books.clear()
    const { lib } = phone(1000)
    lib.addBook(newBook({ hash: 'a', serverId: 's1', serverUrl: URL }))
    expect(await runSync(lib, server, URL, 'p')).toEqual({ up: 0, down: 0, missing: 1, linked: 0 })
  })

  it('links a book imported on the phone to the same file on the server by content hash', async () => {
    const server = new FakeServer()
    const H = 'ab'.repeat(32)
    server.books.add('s7')
    server.hashes.set(H, 's7')
    const { lib } = phone(1000)
    // Imported on the phone (hash in upper case from an older import), with a highlight and progress.
    const local = lib.addBook(newBook({ hash: H.toUpperCase() }))
    const other = lib.addBook(newBook({ hash: 'cd'.repeat(32) })) // not on the server
    const elsewhere = lib.addBook(
      newBook({ hash: 'ef'.repeat(32), serverId: 'x1', serverUrl: 'http://old:8080' }),
    )
    server.hashes.set('ef'.repeat(32), 's8')
    lib.saveAnnotation(local.id, {
      id: 'h1',
      kind: 'highlight',
      color: 'amber',
      locator: 'cfi9',
      updatedAt: 1000,
    })
    lib.saveProgress(local.id, {
      locator: 'cfi9',
      percent: 0.4,
      chapter: '三',
      deviceId: 'p',
      readSeconds: 5,
      day: '2026-12-12',
      updatedAt: 1000,
    })
    // The web already highlighted something in the same book.
    await server.saveAnnotation('s7', {
      id: 'w1',
      kind: 'note',
      color: 'teal',
      locator: 'cfi2',
      body: 'web',
      updatedAt: 900,
    })

    const res = await runSync(lib, server, URL, 'phone')
    expect(res).toEqual({ up: 2, down: 1, missing: 0, linked: 1 })
    expect(lib.book(local.id)).toMatchObject({ serverId: 's7', serverUrl: URL })
    expect(lib.book(other.id)?.serverId).toBeNull()
    // Linked to another server: its notes carry that link's sync state, so it is not relinked.
    expect(lib.book(elsewhere.id)?.serverId).toBe('x1')
    expect(server.matchCalls.flat().sort()).toEqual([H, 'cd'.repeat(32)].sort())
    expect(server.notes.get('h1')).toMatchObject({ bookId: 's7', locator: 'cfi9' })
    expect(server.progressBy.get('s7')?.locator).toBe('cfi9')
    expect(
      lib
        .annotations({ bookId: local.id })
        .map((a) => a.id)
        .sort(),
    ).toEqual(['h1', 'w1'])

    // Linked once: the next run does not ask again for it.
    server.matchCalls = []
    expect(await runSync(lib, server, URL, 'phone')).toEqual({ up: 0, down: 0, missing: 0, linked: 0 })
    expect(server.matchCalls.flat()).toEqual(['cd'.repeat(32)])
  })

  it('links nothing when the server has no match endpoint', async () => {
    const server = new FakeServer()
    server.matchBooks = async () => new Map()
    const { lib } = phone(1000)
    const b = lib.addBook(newBook({ hash: 'ab'.repeat(32) }))
    expect(await runSync(lib, server, URL, 'p')).toEqual({ up: 0, down: 0, missing: 0, linked: 0 })
    expect(lib.book(b.id)?.serverId).toBeNull()
  })
})
