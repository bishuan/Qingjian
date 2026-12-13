/**
 * Incremental sync with a Qingjian server that has the sync API (M4,
 * 技术方案 §8): push what changed here since it was last synced, then pull
 * what changed on the server after our cursor. The server resolves pushes
 * (last writer wins on the hybrid logical clock, conflict copies for text
 * edited on both sides, tombstones); decidePull handles records edited here
 * while the sync ran. Only books linked to this server (downloaded from it
 * or matched by content hash) carry progress, bookmarks and notes across;
 * ideas all sync, their source book mapped between the two ids.
 *
 * runSync (sync.ts) is kept for servers older than the sync API.
 */
import type { SyncChange, SyncPull, SyncPush, SyncPushItem, SyncPushResult } from '@qingjian/api'
import {
  CONFLICT_PREFIX,
  CONFLICT_TAG,
  conflictCopyId,
  decidePull,
  type Hlc,
  isDirty,
  mergeAnnotationPull,
  mergeGroupPull,
} from '@qingjian/core'
import { type Library, SERVER_BOOK, type SyncTable } from '../db/repo'
import { linkByHash, type SyncResult, type SyncServer } from './sync'

/** The server calls the incremental sync needs. */
export interface SyncApi extends Pick<SyncServer, 'matchBooks'> {
  /** null when the server has no sync API (older than M4). */
  pull(since: number, full: boolean): Promise<SyncPull | null>
  push(deviceId: string, changes: SyncPushItem[]): Promise<SyncPush>
}

export const PUSH_BATCH = 200
const CURSOR = 'sync.cursor'
const CURSOR_SERVER = 'sync.cursorServer'

/** The pull cursor kept for this server (0 when it was another server or never). */
export function savedCursor(lib: Library, serverUrl: string): number {
  if (lib.setting(CURSOR_SERVER) !== serverUrl) return 0
  return Number(lib.setting(CURSOR) ?? 0) || 0
}

function saveCursor(lib: Library, serverUrl: string, cursor: number): void {
  lib.setSetting(CURSOR_SERVER, serverUrl)
  lib.setSetting(CURSOR, String(cursor))
}

export interface SyncV2Result extends SyncResult {
  cursor: number
  /** Conflict copies made (by the server on push, or here on pull). */
  conflicts: number
  /** Records merged here on pull that still carry local changes: push again. */
  again?: boolean
}

/** What a sync tells the screens beyond refreshing them. */
export interface SyncHooks {
  /** Another device's reading position for a book on this phone was pulled. */
  onRemoteProgress?(bookId: string, p: { locator: string; percent: number; chapter: string }): void
  /** A synced preference changed on another device. */
  onPref?(key: string, value: unknown): void
}

/** The book a member row points at: the local book, else the server's id. */
const memberRef = (serverBookId: string, toLocal: Map<string, string>) =>
  toLocal.get(serverBookId) ?? SERVER_BOOK + serverBookId

/** Runs one push + pull; null when the server has no sync API. */
export async function runSyncV2(
  lib: Library,
  api: SyncApi,
  serverUrl: string,
  deviceId: string,
  clock: Hlc,
  hooks: SyncHooks = {},
): Promise<SyncV2Result | null> {
  const res: SyncV2Result = { up: 0, down: 0, missing: 0, linked: 0, cursor: 0, conflicts: 0 }
  // Probe first: an older server answers 404 and the caller falls back.
  const since = savedCursor(lib, serverUrl)
  const first = await api.pull(since, false)
  if (!first) return null

  res.linked = await linkByHash(lib, api, serverUrl)
  const linked = lib.books().filter((b) => b.serverId && b.serverUrl === serverUrl)
  const toServer = new Map(linked.map((b) => [b.id, b.serverId!]))
  const toLocal = new Map(linked.map((b) => [b.serverId!, b.id]))
  lib.relinkMembers(toLocal)

  // ---- push ----
  const items: {
    item: SyncPushItem
    table: SyncTable
    localId: string
    tombstone: boolean
    /** Bookkeeping of records outside the generic tables. */
    after?: (r: SyncPushResult) => void
  }[] = []
  for (const b of linked) {
    const sid = b.serverId!
    const p = lib.progressSync(b.id)
    if (p && isDirty({ ...p, deletedAt: null })) {
      items.push({
        table: 'progress',
        localId: b.id,
        tombstone: false,
        item: {
          entity: 'progress',
          id: sid,
          op: 'upsert',
          updatedAt: p.updatedAt,
          base: p.syncedAt,
          progress: { locator: p.locator, percent: p.percent, chapter: p.chapter, finished: p.finished },
        },
      })
    }
    for (const m of lib.bookmarkSyncRows(b.id)) {
      if (!isDirty(m)) continue
      const del = m.deletedAt !== null
      items.push({
        table: 'bookmarks',
        localId: m.id,
        tombstone: del,
        item: {
          entity: 'bookmark',
          id: m.id,
          op: del ? 'delete' : 'upsert',
          updatedAt: m.updatedAt,
          base: m.syncedAt,
          ...(del
            ? {}
            : {
                bookmark: {
                  bookId: sid,
                  locator: m.locator,
                  label: m.label,
                  chapter: m.chapter,
                  percent: m.percent,
                  createdAt: m.createdAt,
                },
              }),
        },
      })
    }
    for (const a of lib.annotationSyncRows(b.id)) {
      if (!isDirty(a)) continue
      const del = a.deletedAt !== null
      items.push({
        table: 'annotations',
        localId: a.id,
        tombstone: del,
        item: {
          entity: 'annotation',
          id: a.id,
          op: del ? 'delete' : 'upsert',
          updatedAt: a.updatedAt,
          base: a.syncedAt,
          ...(del
            ? {}
            : {
                annotation: {
                  bookId: sid,
                  kind: a.kind,
                  locator: a.locator,
                  chapter: a.chapter,
                  quote: a.quote,
                  body: a.body,
                  color: a.color,
                  tags: a.tags,
                  position: a.position,
                  createdAt: a.createdAt,
                  textAt: a.textAt,
                  colorAt: a.colorAt,
                },
              }),
        },
      })
    }
  }
  for (const i of lib.ideaSyncRows()) {
    if (!isDirty(i)) continue
    const del = i.deletedAt !== null
    const bookId = i.bookId ? toServer.get(i.bookId) : undefined
    items.push({
      table: 'ideas',
      localId: i.id,
      tombstone: del,
      item: {
        entity: 'idea',
        id: i.id,
        op: del ? 'delete' : 'upsert',
        updatedAt: i.updatedAt,
        base: i.syncedAt,
        ...(del
          ? {}
          : {
              idea: {
                kind: i.kind === 'sticky' ? 'sticky' : 'text',
                body: i.body,
                ...(bookId
                  ? { bookId, locator: i.locator ?? '', chapter: i.chapter ?? '', quote: i.quote ?? '' }
                  : {}),
                createdAt: i.createdAt,
              },
            }),
      },
    })
  }
  // Groups first, then their books (a member may name a group made here).
  for (const g of lib.groupSyncRows()) {
    if (!isDirty(g)) continue
    const del = g.deletedAt !== null
    items.push({
      table: 'shelf_groups',
      localId: g.id,
      tombstone: del,
      item: {
        entity: 'group',
        id: g.id,
        op: del ? 'delete' : 'upsert',
        updatedAt: g.updatedAt,
        base: g.syncedAt,
        ...(del
          ? {}
          : {
              group: {
                name: g.name,
                position: g.position,
                createdAt: g.createdAt,
                nameAt: g.nameAt,
                positionAt: g.positionAt,
              },
            }),
      },
    })
  }
  for (const m of lib.memberSyncRows()) {
    if (!isDirty(m)) continue
    const sid = m.bookId.startsWith(SERVER_BOOK) ? m.bookId.slice(SERVER_BOOK.length) : toServer.get(m.bookId)
    if (!sid) continue // a book only on this phone: its groups stay here
    const del = m.deletedAt !== null
    items.push({
      table: 'shelf_groups',
      localId: m.groupId,
      tombstone: false,
      item: {
        entity: 'member',
        id: `${m.groupId}|${sid}`,
        op: del ? 'delete' : 'upsert',
        updatedAt: m.updatedAt,
        base: m.syncedAt,
        member: { groupId: m.groupId, bookId: sid },
      },
      after: (r) => lib.markMemberSynced(m.groupId, m.bookId, Math.max(m.updatedAt, r.updatedAt || 0)),
    })
  }
  for (const p of lib.prefRows()) {
    if (!isDirty({ ...p, deletedAt: null })) continue
    items.push({
      table: 'prefs',
      localId: p.key,
      tombstone: false,
      item: {
        entity: 'pref',
        id: p.key,
        op: 'upsert',
        updatedAt: p.updatedAt,
        base: p.syncedAt,
        pref: { value: p.value },
      },
    })
  }
  // Reading time: this phone's own totals, which only grow (the server keeps the larger).
  for (const r of lib.readingSyncRows()) {
    const sid = toServer.get(r.bookId)
    if (!sid) continue
    items.push({
      table: 'progress',
      localId: r.bookId,
      tombstone: false,
      item: {
        entity: 'reading',
        id: sid,
        op: 'upsert',
        updatedAt: clock.now(),
        reading: { bookId: sid, day: r.day, seconds: r.seconds },
      },
      after: (res) => {
        if (res.status !== 'stale') lib.markReadingSynced(r.bookId, r.day, r.seconds)
      },
    })
  }
  for (let k = 0; k < items.length; k += PUSH_BATCH) {
    const batch = items.slice(k, k + PUSH_BATCH)
    const out = await api.push(
      deviceId,
      batch.map((b) => b.item),
    )
    out.results.forEach((r, j) => {
      const it = batch[j]
      if (!it) return
      if (r.status === 'applied' || r.status === 'conflict') res.up++
      if (r.status === 'conflict') res.conflicts++
      if (r.status === 'missing') res.missing++
      if (it.after) {
        it.after(r)
        return
      }
      if (
        it.tombstone &&
        it.table !== 'progress' &&
        it.table !== 'prefs' &&
        (r.status === 'applied' || r.status === 'missing')
      ) {
        lib.purge(it.table, it.localId)
        return
      }
      // Applied: synced as of what we sent. Stale or lost a conflict: synced
      // as of the server's newer version, which the pull below brings.
      // Missing / invalid: stop retrying this version.
      lib.markSynced(it.table, it.localId, Math.max(it.item.updatedAt, r.updatedAt || 0))
    })
  }

  // ---- pull ----
  let page: SyncPull | null = items.length ? await api.pull(since, false) : first
  let full = since === 0
  let reset = false
  const seen = new Set<string>()
  for (;;) {
    if (!page) break
    if (page.reset) {
      reset = true
      full = true
    }
    for (const c of page.changes) {
      seen.add(`${c.entity}:${c.id}`)
      res.down += applyChange(lib, c, toLocal, clock, res, deviceId, hooks)
    }
    res.cursor = page.cursor
    if (!page.more) break
    page = await api.pull(page.cursor, full)
  }
  if (reset)
    res.down += dropUnseen(
      lib,
      linked.map((b) => b.id),
      seen,
    )
  saveCursor(lib, serverUrl, res.cursor)
  return res
}

/** Applies one pulled change; returns 1 when the local library changed. */
function applyChange(
  lib: Library,
  c: SyncChange,
  toLocal: Map<string, string>,
  clock: Hlc,
  res: SyncV2Result,
  deviceId: string,
  hooks: SyncHooks,
): number {
  clock.observe(c.updatedAt)
  const remote = { updatedAt: c.updatedAt, deleted: c.deleted }
  switch (c.entity) {
    case 'progress': {
      const bookId = toLocal.get(c.id)
      if (!bookId || c.deleted || !c.progress) return 0
      const local = lib.progressSync(bookId)
      if (decidePull(local && { ...local, deletedAt: null }, remote).action !== 'apply') return 0
      const p = c.progress
      lib.saveProgress(
        bookId,
        {
          locator: p.locator,
          percent: p.percent,
          chapter: p.chapter,
          deviceId: p.deviceId ?? '',
          updatedAt: p.updatedAt,
          readSeconds: 0,
          day: '',
        },
        { syncedAt: p.updatedAt },
      )
      // Another device read on: the open reader offers to jump (own saves never come back here).
      if (p.deviceId && p.deviceId !== deviceId)
        hooks.onRemoteProgress?.(bookId, { locator: p.locator, percent: p.percent, chapter: p.chapter })
      return 1
    }
    case 'bookmark': {
      const bookId = c.bookmark ? toLocal.get(c.bookmark.bookId) : undefined
      const local = lib.db.get<{
        book_id: string
        updated_at: number
        deleted_at: number | null
        synced_at: number
      }>('SELECT book_id, updated_at, deleted_at, synced_at FROM bookmarks WHERE id = ?', c.id)
      const lv = local && {
        updatedAt: local.updated_at,
        deletedAt: local.deleted_at,
        syncedAt: local.synced_at,
      }
      if (decidePull(lv, remote).action !== 'apply') return 0
      if (c.deleted) {
        if (!local) return 0
        lib.purge('bookmarks', c.id)
        return 1
      }
      if (!bookId || !c.bookmark) return 0
      const b = c.bookmark
      lib.saveSyncedBookmark(bookId, {
        id: c.id,
        locator: b.locator,
        label: b.label ?? '',
        chapter: b.chapter ?? '',
        percent: b.percent ?? 0,
        createdAt: b.createdAt ?? c.updatedAt,
        updatedAt: c.updatedAt,
      })
      return 1
    }
    case 'annotation': {
      const local = lib.annotation(c.id, true)
      const a = c.annotation
      const d = decidePull(local, { ...remote, body: a?.body })
      if (d.action !== 'apply') return 0
      if (local && a && !c.deleted && local.deletedAt === null && isDirty(local)) {
        // Edited here and there: merge text and colour by their own stamps (§8.3).
        const bookId = toLocal.get(a.bookId)
        if (!bookId) return 0
        const m = mergeAnnotationPull(local, a)
        if (m.copy) {
          const loser = m.copy === 'local' ? local : a
          lib.saveAnnotation(bookId, {
            ...loser,
            id: conflictCopyId(loser.id, loser.updatedAt),
            kind: 'note',
            tags: [...loser.tags, CONFLICT_TAG],
            createdAt: 0,
            updatedAt: clock.now(),
            textAt: 0,
            colorAt: 0,
          })
          res.conflicts++
        }
        const text = m.text === 'local' ? local : a
        const colour = m.color === 'local' ? local : a
        lib.saveAnnotation(
          bookId,
          {
            ...a,
            kind: text.kind,
            body: text.body,
            tags: text.tags,
            textAt: text.textAt,
            color: colour.color,
            colorAt: colour.colorAt,
            updatedAt: m.remoteOnly ? a.updatedAt : clock.now(),
          },
          { syncedAt: a.updatedAt },
        )
        if (!m.remoteOnly) res.again = true
        return 1
      }
      if (d.copyLocal && local) {
        lib.saveAnnotation(local.bookId, {
          ...local,
          id: conflictCopyId(local.id, local.updatedAt),
          kind: 'note',
          tags: [...local.tags, CONFLICT_TAG],
          createdAt: 0,
          updatedAt: clock.now(),
        })
        res.conflicts++
      }
      if (c.deleted || !a) {
        if (!local) return 0
        lib.purge('annotations', c.id)
        return 1
      }
      const bookId = toLocal.get(a.bookId)
      if (!bookId) return 0
      lib.saveAnnotation(bookId, { ...a, id: a.id }, { syncedAt: a.updatedAt })
      return 1
    }
    case 'idea': {
      const local = lib.idea(c.id, true)
      const i = c.idea
      const d = decidePull(local, { ...remote, body: i?.body })
      if (d.action !== 'apply') return 0
      if (d.copyLocal && local) {
        lib.saveIdea({
          ...local,
          id: conflictCopyId(local.id, local.updatedAt),
          kind: local.kind === 'sticky' ? 'sticky' : 'text',
          body: CONFLICT_PREFIX + local.body,
          createdAt: 0,
          updatedAt: clock.now(),
        })
        res.conflicts++
      }
      if (c.deleted || !i) {
        if (!local) return 0
        lib.purge('ideas', c.id)
        return 1
      }
      lib.saveIdea(
        {
          id: i.id,
          kind: i.kind === 'sticky' ? 'sticky' : 'text',
          body: i.body,
          bookId: i.bookId ? toLocal.get(i.bookId) : undefined,
          locator: i.locator,
          chapter: i.chapter,
          quote: i.quote,
          createdAt: i.createdAt,
          updatedAt: i.updatedAt,
        },
        { syncedAt: i.updatedAt },
      )
      return 1
    }
    case 'group': {
      const local = lib.group(c.id)
      if (decidePull(local, remote).action !== 'apply') return 0
      if (c.deleted || !c.group) {
        if (!local) return 0
        lib.purge('shelf_groups', c.id)
        return 1
      }
      const remoteGroup = {
        name: c.group.name,
        position: c.group.position,
        nameAt: c.group.nameAt || c.updatedAt,
        positionAt: c.group.positionAt || c.updatedAt,
      }
      const createdAt = c.group.createdAt ?? 0
      if (local && local.deletedAt === null && isDirty(local)) {
        // Renamed here and moved there (or the other way): merge by field stamps (§8.3).
        const m = mergeGroupPull(local, remoteGroup)
        lib.saveSyncedGroup(
          {
            id: c.id,
            createdAt,
            name: m.name,
            nameAt: m.nameAt,
            position: m.position,
            positionAt: m.positionAt,
            updatedAt: m.remoteOnly ? c.updatedAt : clock.now(),
          },
          c.updatedAt,
        )
        if (!m.remoteOnly) res.again = true
        return 1
      }
      lib.saveSyncedGroup({ id: c.id, ...remoteGroup, createdAt, updatedAt: c.updatedAt })
      return 1
    }
    case 'member': {
      if (!c.member) return 0
      const ref = memberRef(c.member.bookId, toLocal)
      const local = lib.member(c.member.groupId, ref)
      if (decidePull(local, remote).action !== 'apply') return 0
      lib.saveSyncedMember(c.member.groupId, ref, c.deleted, c.updatedAt)
      return 1
    }
    case 'pref': {
      if (c.deleted || !c.pref) return 0
      const local = lib.prefRows().find((p) => p.key === c.id)
      if (decidePull(local && { ...local, deletedAt: null }, remote).action !== 'apply') return 0
      lib.saveSyncedPref(c.id, c.pref.value, c.updatedAt)
      hooks.onPref?.(c.id, c.pref.value)
      return 1
    }
    case 'reading': {
      const r = c.reading
      // This phone's own rows come back too: they are already counted here.
      if (!r || c.deleted || (r.deviceId ?? '') === deviceId) return 0
      return lib.saveRemoteReading(r.deviceId ?? '', SERVER_BOOK + r.bookId, r.day, r.seconds) ? 1 : 0
    }
    case 'book':
      // The server's library changed: the books here stay; a removed one
      // keeps its notes on the phone and stops syncing them.
      if (c.deleted && toLocal.has(c.id)) res.missing++
      return 0
  }
  return 0
}

/**
 * After a reset (the cursor was older than the server's tombstone purge),
 * rows synced before and not in the full pull were deleted on the server.
 */
function dropUnseen(lib: Library, bookIds: string[], seen: Set<string>): number {
  let n = 0
  const drop = (
    table: 'annotations' | 'bookmarks' | 'ideas',
    entity: string,
    rows: { id: string; syncedAt: number; updatedAt: number }[],
  ) => {
    for (const r of rows)
      if (r.syncedAt > 0 && r.updatedAt <= r.syncedAt && !seen.has(`${entity}:${r.id}`)) {
        lib.purge(table, r.id)
        n++
      }
  }
  for (const id of bookIds) {
    drop('annotations', 'annotation', lib.annotationSyncRows(id))
    drop('bookmarks', 'bookmark', lib.bookmarkSyncRows(id))
  }
  drop('ideas', 'idea', lib.ideaSyncRows())
  return n
}
