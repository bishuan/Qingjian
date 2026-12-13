import type { SyncChange, SyncPull, SyncPush, SyncPushItem, SyncPushResult } from '@qingjian/api'
import { CONFLICT_PREFIX, CONFLICT_TAG, Hlc } from '@qingjian/core'
import { describe, expect, it } from 'vitest'
import { nodeDb } from '../db/node'
import { Library, type NewBook } from '../db/repo'
import { runSyncV2, type SyncApi, type SyncHooks } from './engine'
import { PREF_KEYS, applyReaderPref, readerPrefs } from './prefs'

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
          ...(r.deleted && entity !== 'bookmark' && entity !== 'member'
            ? {}
            : { [entity]: { ...r.data, id, updatedAt: r.updatedAt } }),
        } as SyncChange
      })
    const cursor = Math.max(changes.length ? changes[changes.length - 1]!.seq : this.seq, since, this.floor)
    return { cursor, more: false, reset, changes }
  }

  async push(device: string, items: SyncPushItem[]): Promise<SyncPush> {
    const results: SyncPushResult[] = items.map((it) => {
      const key = `${it.entity}:${it.id}`
      const cur = this.recs.get(key)
      const del = it.op === 'delete'
      const res: SyncPushResult = { entity: it.entity, id: it.id, status: 'applied', updatedAt: it.updatedAt }
      const data = (it.progress ??
        it.bookmark ??
        it.annotation ??
        it.idea ??
        it.group ??
        it.member ??
        it.pref ??
        it.reading ??
        {}) as Record<string, unknown>
      if (it.entity === 'progress') data.deviceId = device
      if (it.entity === 'reading') {
        // Each device's own total per book and day; the larger total wins.
        const r = it.reading!
        const rkey = `reading:${r.bookId}|${r.day}|${device}`
        const prev = this.recs.get(rkey)
        if (!prev || Number(prev.data.seconds) < r.seconds)
          this.write('reading', `${r.bookId}|${r.day}|${device}`, {
            updatedAt: ++this.clock,
            deleted: false,
            data: { ...r, deviceId: device },
          })
        return res
      }
      if (it.entity === 'annotation' && cur && !cur.deleted && !del) return this.mergeAnnotation(it, cur, res)
      if (it.entity === 'group' && cur && !cur.deleted && !del) return this.mergeGroup(it, cur, res)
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

  /** The server's per-field merge of a live group (name and position stamps). */
  private mergeGroup(it: SyncPushItem, cur: Rec, res: SyncPushResult): SyncPushResult {
    type G = { name: string; position: number; nameAt?: number; positionAt?: number; createdAt?: number }
    const st = cur.data as G
    const inn = it.group as G
    const sName = st.nameAt ?? cur.updatedAt
    const sPos = st.positionAt ?? cur.updatedAt
    const iName = inn.nameAt ?? it.updatedAt
    const iPos = inn.positionAt ?? it.updatedAt
    const merged: G = {
      ...st,
      ...(iName > sName ? { name: inn.name, nameAt: iName } : { name: st.name, nameAt: sName }),
      ...(iPos > sPos
        ? { position: inn.position, positionAt: iPos }
        : { position: st.position, positionAt: sPos }),
    }
    const same = (x: G) => x.name === merged.name && x.position === merged.position
    if (same(st)) {
      res.status = 'stale'
      res.updatedAt = cur.updatedAt
    } else if (same(inn) && it.updatedAt > cur.updatedAt) {
      this.write('group', it.id, { updatedAt: it.updatedAt, deleted: false, data: merged })
    } else {
      const at = ++this.clock
      this.write('group', it.id, { updatedAt: at, deleted: false, data: merged })
      res.status = 'merged'
      res.updatedAt = at
    }
    return res
  }

  /** The server's per-field merge of a live annotation (text and colour stamps). */
  private mergeAnnotation(it: SyncPushItem, cur: Rec, res: SyncPushResult): SyncPushResult {
    type A = {
      body?: string
      color?: string
      kind?: string
      tags?: string[]
      textAt?: number
      colorAt?: number
    }
    const st = cur.data as A
    const inn = it.annotation as A
    const sText = st.textAt ?? cur.updatedAt
    const sColor = st.colorAt ?? cur.updatedAt
    const iText = inn.textAt ?? it.updatedAt
    const iColor = inn.colorAt ?? it.updatedAt
    const textIn = iText > sText
    const base = it.base ?? 0
    const merged = {
      ...(it.updatedAt > cur.updatedAt ? inn : st),
      ...(textIn
        ? { body: inn.body, kind: inn.kind, tags: inn.tags, textAt: iText }
        : { body: st.body, kind: st.kind, tags: st.tags, textAt: sText }),
      ...(iColor > sColor ? { color: inn.color, colorAt: iColor } : { color: st.color, colorAt: sColor }),
    }
    if (base > 0 && sText > base && iText > base && inn.body && st.body && inn.body !== st.body) {
      const loser = textIn ? st : inn
      const cid = `copy-${it.id}`
      this.write('annotation', cid, {
        updatedAt: ++this.clock,
        deleted: false,
        data: { ...cur.data, body: loser.body, kind: 'note', tags: [CONFLICT_TAG] },
      })
      res.conflictId = cid
    }
    const same = (x: A) => x.body === merged.body && x.color === merged.color
    if (same(st)) {
      res.status = res.conflictId ? 'conflict' : 'stale'
      res.updatedAt = cur.updatedAt
    } else if (same(inn) && it.updatedAt > cur.updatedAt) {
      this.write('annotation', it.id, { updatedAt: it.updatedAt, deleted: false, data: merged })
      if (res.conflictId) res.status = 'conflict'
    } else {
      const at = ++this.clock
      this.write('annotation', it.id, { updatedAt: at, deleted: false, data: merged })
      res.status = res.conflictId ? 'conflict' : 'merged'
      res.updatedAt = at
    }
    return res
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

const sync = (d: ReturnType<typeof device>, s: FakeSyncServer, dev = 'dev', hooks: SyncHooks = {}) =>
  runSyncV2(d.lib, s, URL, dev, d.clock, hooks)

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

  it('shelf groups: create, books, rename, order and delete travel between devices', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    const g = a.lib.createGroup('  鲁迅   作品 ')!
    a.lib.createGroup('在读')
    a.lib.setMember(g.id, a.book.id, true)
    // A book only on this phone stays in the group here and is not pushed.
    const local = a.lib.addBook(newBook({ hash: 'only-here', title: '本机书' }))
    a.lib.setMember(g.id, local.id, true)
    await sync(a, s)
    expect([...s.recs.keys()].filter((k) => k.startsWith('member:'))).toEqual([`member:${g.id}|s1`])

    await sync(b, s)
    expect(b.lib.groups().map((x) => [x.name, x.bookIds])).toEqual([
      ['鲁迅 作品', [b.book.id]],
      ['在读', []],
    ])

    // B renames and moves it down, takes the book out; A follows.
    b.at(5000)
    b.lib.renameGroup(g.id, '鲁迅')
    b.lib.moveGroup(g.id, 1)
    b.lib.setMember(g.id, b.book.id, false)
    await sync(b, s)
    await sync(a, s)
    expect(a.lib.groups().map((x) => x.name)).toEqual(['在读', '鲁迅'])
    expect(a.lib.groups()[1]!.bookIds).toEqual([local.id])

    // A deletes the group: gone on B too.
    a.at(9000)
    a.lib.deleteGroup(g.id)
    await sync(a, s)
    await sync(b, s)
    expect(b.lib.groups().map((x) => x.name)).toEqual(['在读'])
  })

  it('a rename on one phone and a reorder on another both survive (field-level merge on push)', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    const g = a.lib.createGroup('在读')!
    a.lib.createGroup('读完')
    await sync(a, s)
    await sync(b, s)
    // A renames at 5000; B, still on the old name, moves it down at 3000 and syncs after A.
    a.at(5000)
    a.lib.renameGroup(g.id, '正在读')
    b.at(3000)
    b.lib.moveGroup(g.id, 1)
    await sync(a, s)
    await sync(b, s)
    await sync(a, s)
    for (const d of [a, b]) expect(d.lib.groups().map((x) => x.name)).toEqual(['读完', '正在读'])
    expect(s.recs.get(`group:${g.id}`)!.data).toMatchObject({ name: '正在读', nameAt: 5000 })
  })

  it('a reorder made here while a pull brings a rename merges on pull and is pushed again', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    const g = a.lib.createGroup('在读')!
    a.lib.createGroup('读完')
    await sync(a, s)
    await sync(b, s)
    a.at(5000)
    a.lib.renameGroup(g.id, '正在读')
    await sync(a, s)
    // B moves the group while its sync runs (after its push, before its pull),
    // stamped before A's rename: the pull brings a newer record over a dirty one.
    let pulls = 0
    const api: SyncApi = {
      matchBooks: () => s.matchBooks(),
      push: (dev, items) => s.push(dev, items),
      pull: (since, full) => {
        if (++pulls === 2) {
          b.at(4000)
          b.lib.moveGroup(g.id, 1)
        }
        return s.pull(since, full)
      },
    }
    b.lib.createGroup('另一个') // something to push, so the pull runs again after it
    const r = await runSyncV2(b.lib, api, URL, 'dev', b.clock)
    expect(r?.again).toBe(true)
    expect(b.lib.groups().map((x) => x.name)).toEqual(['读完', '正在读', '另一个'])
    await sync(b, s)
    await sync(a, s)
    expect(a.lib.groups().map((x) => x.name)).toEqual(['读完', '正在读', '另一个'])
  })

  it('a group member for a book the phone does not have yet links up when the book arrives', async () => {
    const s = new FakeSyncServer()
    s.books.add('s2')
    const a = device(1000)
    const b = new Library(nodeDb(), () => 1000)
    const clock = new Hlc(() => 1000)
    const g = a.lib.createGroup('收藏')!
    const other = a.lib.addBook(newBook({ hash: 'b2', serverId: 's2', serverUrl: URL }))
    a.lib.setMember(g.id, other.id, true)
    await sync(a, s)
    await runSyncV2(b, s, URL, 'b', clock)
    expect(b.groups()[0]!.bookIds).toEqual([]) // not on this phone yet
    const arrived = b.addBook(newBook({ hash: 'b2', serverId: 's2', serverUrl: URL }))
    await runSyncV2(b, s, URL, 'b', clock)
    expect(b.groups()[0]!.bookIds).toEqual([arrived.id])
  })

  it('reading time adds up across devices and is never counted twice', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    const read = (d: ReturnType<typeof device>, secs: number) =>
      d.lib.saveProgress(d.book.id, {
        locator: 'x',
        percent: 0.1,
        chapter: '',
        deviceId: '',
        readSeconds: secs,
        day: '2026-12-13',
        updatedAt: 0,
      })
    read(a, 100)
    read(b, 50)
    for (let i = 0; i < 3; i++) {
      await sync(a, s, 'phone-a')
      await sync(b, s, 'phone-b')
    }
    const today = new Date(2026, 11, 13, 12)
    expect(a.lib.readingStats(today).todaySeconds).toBe(150)
    expect(b.lib.readingStats(today).todaySeconds).toBe(150)
    // A reads on: only the new total goes out, B sees it once.
    read(a, 30)
    await sync(a, s, 'phone-a')
    await sync(b, s, 'phone-b')
    await sync(b, s, 'phone-b')
    expect(b.lib.readingStats(today).todaySeconds).toBe(180)
    expect(a.lib.readingStats(today).todaySeconds).toBe(180)
  })

  it('reader preferences follow the newest change; device-local settings never sync', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    const theme = { name: 'paper', fontSize: 19, font: 'serif', spacing: 'standard' } as const
    // Both phones seed what they had (unstamped), then A changes the size.
    a.lib.setPrefs(readerPrefs(theme), 0)
    b.lib.setPrefs(readerPrefs({ ...theme, name: 'night' }), 0)
    a.at(5000)
    a.lib.setPrefs(readerPrefs({ ...theme, fontSize: 23 }))
    await sync(a, s)
    const got: [string, unknown][] = []
    await sync(b, s, 'dev', { onPref: (k, v) => got.push([k, v]) })
    expect(got).toEqual([['reader.fontSize', 23]])
    // Only the synced keys ever exist; nothing about AI or the server is among them.
    expect([...s.recs.keys()].filter((k) => k.startsWith('pref:'))).toEqual(['pref:reader.fontSize'])
    expect(PREF_KEYS.some((k) => /ai|key|server|url|voice/i.test(k))).toBe(false)
    expect(applyReaderPref(theme, 'reader.fontSize', 23).fontSize).toBe(23)
    expect(applyReaderPref(theme, 'reader.theme', 'pink')).toBe(theme)
  })

  it('a colour changed here and the text changed elsewhere merge without a conflict copy', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    a.lib.saveAnnotation(a.book.id, { id: 'h1', kind: 'note', color: 'teal', locator: 'c1', body: '原文' })
    await sync(a, s)
    await sync(b, s)
    a.at(5000)
    a.lib.patchAnnotation('h1', { color: 'rose' })
    b.at(6000)
    b.lib.patchAnnotation('h1', { body: 'B 改的' })
    await sync(b, s)
    const r = await sync(a, s) // A pushes its older colour change: merged, not a conflict
    expect(r?.conflicts).toBe(0)
    await sync(b, s)
    for (const d of [a, b]) {
      expect(d.lib.annotations({ bookId: d.book.id })).toHaveLength(1)
      expect(d.lib.annotation('h1')).toMatchObject({ body: 'B 改的', color: 'rose' })
    }
  })

  it('a pull that meets an unsent colour change merges it and pushes it again', async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    a.lib.saveAnnotation(a.book.id, { id: 'h1', kind: 'note', color: 'teal', locator: 'c1', body: '原文' })
    await sync(a, s)
    // Another device's text edit is on the server; A changes the colour while its sync runs.
    const cur = s.recs.get('annotation:h1')!
    s.write('annotation', 'h1', {
      updatedAt: 6000,
      deleted: false,
      data: { ...cur.data, body: '网页改的', textAt: 6000, colorAt: cur.updatedAt },
    })
    a.lib.saveIdea({ id: 'i1', body: '有东西要推送' })
    const pull = s.pull.bind(s)
    let calls = 0
    s.pull = async (since, full) => {
      const page = await pull(since, full)
      if (++calls === 2) {
        // after the push, before the pulled page is applied
        a.at(5000)
        a.lib.patchAnnotation('h1', { color: 'rose' })
      }
      return page
    }
    const r = await sync(a, s)
    expect(r?.again).toBe(true)
    expect(a.lib.annotation('h1')).toMatchObject({ body: '网页改的', color: 'rose' })
    s.pull = pull
    await sync(a, s)
    expect(s.recs.get('annotation:h1')!.data).toMatchObject({ body: '网页改的', color: 'rose' })
  })

  it("offers another device's position to the reader, never this phone's own", async () => {
    const s = new FakeSyncServer()
    const a = device(1000)
    const b = device(1000)
    const offers: string[] = []
    const hooks: SyncHooks = { onRemoteProgress: (id, p) => offers.push(`${id}:${p.locator}`) }
    await sync(b, s, 'phone-b', hooks)
    a.at(3000)
    a.lib.saveProgress(a.book.id, {
      locator: 'cfi-far',
      percent: 0.7,
      chapter: '七',
      deviceId: 'phone-a',
      readSeconds: 0,
      day: '',
      updatedAt: 0,
    })
    await sync(a, s, 'phone-a', hooks)
    expect(offers).toEqual([])
    await sync(b, s, 'phone-b', hooks)
    expect(offers).toEqual([`${b.book.id}:cfi-far`])
    // B's own save comes back on its next pull: no offer.
    b.at(9000)
    b.lib.saveProgress(b.book.id, {
      locator: 'cfi-b',
      percent: 0.8,
      chapter: '八',
      deviceId: 'phone-b',
      readSeconds: 0,
      day: '',
      updatedAt: 0,
    })
    await sync(b, s, 'phone-b', hooks)
    await sync(b, s, 'phone-b', hooks)
    expect(offers).toHaveLength(1)
  })
})
