import type { SyncChange, SyncPull, SyncPush, SyncPushItem, SyncPushResult } from '@qingjian/api'
import { CONFLICT_PREFIX, CONFLICT_TAG, Hlc } from '@qingjian/core'
import { describe, expect, it } from 'vitest'
import { nodeDb } from '../db/node'
import { Library, type NewBook } from '../db/repo'
import { runSyncV2, type SyncApi } from './engine'

const URL = 'http://nas:8080'

interface Rec {
  updatedAt: number
  deleted: boolean
  data: Record<string, unknown>
}

/**
 * The server's sync API in memory, with its rules: a change log with seq
 * cursors, last writer wins on updatedAt, a conflict copy of the older text
 * when both sides edited it since `base`, tombstones.
 */
class FakeSyncServer implements SyncApi {
  seq = 0
  log = new Map<string, number>() // entity:id -> seq
  recs = new Map<string, Rec>()
  books = new Set(['s1'])
  floor = 0
  clock = 100_000

  private touch(key: string) {
    this.log.set(key, ++this.seq)
  }

  write(entity: string, id: string, rec: Rec) {
    this.recs.set(`${entity}:${id}`, rec)
    this.touch(`${entity}:${id}`)
  }

  async matchBooks() {
    return new Map<string, string>()
  }

  async pull(since: number, full: boolean): Promise<SyncPull> {
    let reset = false
    if (since > 0 && since < this.floor && !full) {
      since = 0
      reset = true
    }
    const changes: SyncChange[] = [...this.log.entries()]
      .filter(([, s]) => s > since)
      .sort((a, b) => a[1] - b[1])
      .map(([key, seq]) => {
        const [entity, id] = key.split(':') as [SyncChange['entity'], string]
        const r = this.recs.get(key)!
        return {
          seq,
          entity,
          id,
          deleted: r.deleted,
          updatedAt: r.updatedAt,
          ...(r.deleted && entity !== 'bookmark'
            ? {}
            : { [entity]: { ...r.data, id, updatedAt: r.updatedAt } }),
        } as SyncChange
      })
    const cursor = Math.max(changes.length ? changes[changes.length - 1]!.seq : this.seq, since, this.floor)
    return { cursor, more: false, reset, changes }
  }

  async push(_device: string, items: SyncPushItem[]): Promise<SyncPush> {
    const results: SyncPushResult[] = items.map((it) => {
      const key = `${it.entity}:${it.id}`
      const cur = this.recs.get(key)
      const del = it.op === 'delete'
      const res: SyncPushResult = { entity: it.entity, id: it.id, status: 'applied', updatedAt: it.updatedAt }
      const data = (it.progress ?? it.bookmark ?? it.annotation ?? it.idea ?? {}) as Record<string, unknown>
      if (it.entity !== 'idea' && !del && 'bookId' in data && !this.books.has(String(data.bookId))) {
        return { ...res, status: 'missing' }
      }
      if (it.entity === 'progress' && !this.books.has(it.id)) return { ...res, status: 'missing' }
      if (!cur) {
        if (!del) this.write(it.entity, it.id, { updatedAt: it.updatedAt, deleted: false, data })
        return res
      }
      const body = (data as { body?: string }).body ?? ''
      const curBody = (cur.data as { body?: string }).body ?? ''
      let apply: boolean
      let copy: string | null = null
      if (del) apply = !cur.deleted && it.updatedAt >= cur.updatedAt
      else if (cur.deleted) apply = it.updatedAt > cur.updatedAt
      else {
        apply = it.updatedAt > cur.updatedAt
        const both =
          (it.base ?? 0) > 0 && cur.updatedAt > (it.base ?? 0) && body && curBody && body !== curBody
        if (both) copy = apply ? curBody : body
      }
      if (copy !== null) {
        const cid = `copy-${it.id}`
        const copyData =
          it.entity === 'idea'
            ? { ...cur.data, body: CONFLICT_PREFIX + copy }
            : { ...cur.data, body: copy, kind: 'note', tags: [CONFLICT_TAG] }
        this.write(it.entity, cid, { updatedAt: ++this.clock, deleted: false, data: copyData })
        res.conflictId = cid
      }
      if (apply) {
        this.write(it.entity, it.id, { updatedAt: it.updatedAt, deleted: del, data: del ? cur.data : data })
      } else {
        res.updatedAt = cur.updatedAt
        res.status = del && cur.deleted ? 'applied' : 'stale'
      }
      if (copy !== null) res.status = 'conflict'
      return res
    })
    return { results, cursor: this.seq }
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

/** A phone with its own clock and a book linked to the server's s1. */
function device(start: number) {
  let now = start
  const clock = new Hlc(() => now)
  const lib = new Library(nodeDb(), () => clock.now())
  const book = lib.addBook(newBook({ hash: 'a', serverId: 's1', serverUrl: URL }))
  return { lib, clock, book, at: (t: number) => (now = t) }
}

const sync = (d: ReturnType<typeof device>, s: FakeSyncServer) => runSyncV2(d.lib, s, URL, 'dev', d.clock)

describe('runSyncV2', () => {
  it('a change on one device reaches the other through push and pull', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    a.lib.saveProgress(a.book.id, {
      locator: 'cfi-a',
      percent: 0.4,
      chapter: '二',
      deviceId: 'a',
      readSeconds: 0,
      day: '',
      updatedAt: 0,
    })
    a.lib.saveAnnotation(a.book.id, { id: 'n1', kind: 'note', color: 'teal', locator: 'c1', body: '想法' })
    a.lib.addBookmark(a.book.id, { locator: 'bm', label: '书签', chapter: '二', percent: 0.4 })
    a.lib.saveIdea({ id: 'i1', body: '灵感', bookId: a.book.id })

    const up = await sync(a, s)
    expect(up).toMatchObject({ up: 4 })
    // Pushed rows are clean now: a second sync sends nothing.
    expect(await sync(a, s)).toMatchObject({ up: 0 })

    b.at(2000)
    const down = await sync(b, s)
    expect(down?.down).toBe(4)
    expect(b.lib.progress(b.book.id)?.locator).toBe('cfi-a')
    expect(b.lib.annotations({ bookId: b.book.id })[0]?.body).toBe('想法')
    expect(b.lib.bookmarks(b.book.id)[0]?.label).toBe('书签')
    expect(b.lib.ideas()[0]).toMatchObject({ body: '灵感', bookId: b.book.id })
    // B's clock moved past what it saw: its next edit orders after A's.
    expect(b.clock.now()).toBeGreaterThan(a.lib.progress(a.book.id)!.updatedAt)

    // Incremental: B edits, A pulls just that.
    b.lib.patchAnnotation('n1', { body: '改过的想法' })
    await sync(b, s)
    const again = await sync(a, s)
    expect(again?.down).toBe(1)
    expect(a.lib.annotation('n1')?.body).toBe('改过的想法')
  })

  it('a note edited on both devices keeps both texts (newer wins, older is a conflict copy)', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    a.lib.saveAnnotation(a.book.id, { id: 'n1', kind: 'note', color: 'teal', locator: 'c1', body: '原文' })
    await sync(a, s)
    await sync(b, s)

    // Both offline: A edits first, B later.
    a.at(5000)
    a.lib.patchAnnotation('n1', { body: 'A 的修改' })
    b.at(6000)
    b.lib.patchAnnotation('n1', { body: 'B 的修改' })
    await sync(a, s)
    const rb = await sync(b, s) // B is newer: B's text wins, A's is copied
    expect(rb?.conflicts).toBe(1)
    await sync(a, s)

    for (const d of [a, b]) {
      const notes = d.lib.annotations({ bookId: d.book.id })
      const bodies = notes.map((n) => n.body).sort()
      expect(bodies).toEqual(['A 的修改', 'B 的修改'])
      expect(d.lib.annotation('n1')?.body).toBe('B 的修改')
      expect(notes.find((n) => n.body === 'A 的修改')?.tags).toContain(CONFLICT_TAG)
    }
  })

  it('an idea edited on both devices, the older one pushing last, keeps both', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    a.lib.saveIdea({ id: 'i1', body: 'v1' })
    await sync(a, s)
    await sync(b, s)
    a.at(5000)
    a.lib.patchIdea('i1', { body: 'A 新' })
    b.at(6000)
    b.lib.patchIdea('i1', { body: 'B 新' })
    await sync(b, s)
    const ra = await sync(a, s) // A is older: stale with a conflict copy, then pulls B's
    expect(ra?.conflicts).toBe(1)
    expect(a.lib.idea('i1')?.body).toBe('B 新')
    expect(a.lib.ideas().map((i) => i.body)).toContain(CONFLICT_PREFIX + 'A 新')
  })

  it('delete against edit follows the tombstone time', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    a.lib.saveAnnotation(a.book.id, { id: 'n1', kind: 'note', color: 'teal', locator: 'c1', body: 'x' })
    a.lib.saveAnnotation(a.book.id, { id: 'n2', kind: 'note', color: 'teal', locator: 'c2', body: 'y' })
    await sync(a, s)
    await sync(b, s)

    // n1: A deletes, then B edits later → the edit survives on both.
    a.at(5000)
    a.lib.deleteAnnotation('n1')
    b.at(6000)
    b.lib.patchAnnotation('n1', { body: 'x 改' })
    // n2: B edits, then A deletes later → deleted on both.
    b.lib.patchAnnotation('n2', { body: 'y 改' })
    a.at(7000)
    a.lib.deleteAnnotation('n2')

    await sync(a, s)
    await sync(b, s)
    await sync(a, s)
    for (const d of [a, b]) {
      expect(d.lib.annotation('n1')?.body).toBe('x 改')
      expect(d.lib.annotation('n2')).toBeNull()
    }
  })

  it('after a tombstone purge a stale cursor resets and drops what the server forgot', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    a.lib.saveAnnotation(a.book.id, { id: 'n1', kind: 'note', color: 'teal', locator: 'c1', body: 'x' })
    a.lib.saveIdea({ id: 'i1', body: 'keep' })
    await sync(a, s)
    // Deleted elsewhere and purged after 90 days: the change is gone from the log.
    s.recs.delete('annotation:n1')
    s.log.delete('annotation:n1')
    s.floor = s.seq + 1
    s.seq++
    const r = await sync(a, s)
    expect(a.lib.annotation('n1')).toBeNull()
    expect(a.lib.idea('i1')?.body).toBe('keep')
    expect(r?.cursor).toBe(s.floor)
  })

  it('answers null on a server without the sync API', async () => {
    const a = device(1000)
    const old: SyncApi = {
      matchBooks: async () => new Map(),
      pull: async () => null,
      push: async () => ({ results: [], cursor: 0 }),
    }
    expect(await runSyncV2(a.lib, old, URL, 'dev', a.clock)).toBeNull()
  })

  it('tells listeners about local writes but not about changes a sync applies', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    const seen: string[] = []
    b.lib.onLocalChange((c) => seen.push(c))
    a.lib.saveIdea({ id: 'i1', body: 'x' })
    await sync(a, s)
    await sync(b, s)
    expect(seen).toEqual([])
    b.lib.saveIdea({ id: 'i2', body: 'y' })
    expect(seen).toEqual(['idea'])
  })
})
