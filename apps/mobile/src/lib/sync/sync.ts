/**
 * Optional sync with a self-hosted Qingjian server (F-ST-04). The phone's
 * library stays the source of truth; a sync run merges, last writer wins:
 *
 * - reading progress and highlights / notes of the books on both sides:
 *   books downloaded from this server carry its book id, and books imported
 *   on the phone are linked to the server's copy of the same file by content
 *   hash (SHA-256 of the original file, as the server's scanner and upload
 *   compute it) before anything else;
 * - all ideas (an idea's source book is mapped between the two ids when the
 *   book is on both sides).
 *
 * Reading time stays on the phone. Nothing here runs unless the user
 * connected a server and asked for a sync.
 */
import type { Annotation, AnnotationInput, Idea, IdeaInput, ProgressView } from '@qingjian/api'
import type { Library } from '../db/repo'
import { planSync, progressWinner } from './plan'

/** The server calls a sync needs (the openapi client in the App, a fake in tests). */
export interface SyncServer {
  /** null when the book is gone from the server. */
  progress(bookId: string): Promise<ProgressView | null | undefined>
  saveProgress(
    bookId: string,
    p: { locator: string; percent: number; chapter: string; deviceId: string; updatedAt: number },
  ): Promise<void>
  annotations(bookId: string): Promise<Annotation[]>
  saveAnnotation(bookId: string, a: AnnotationInput & { id: string }): Promise<void>
  deleteAnnotation(id: string): Promise<void>
  ideas(): Promise<Idea[]>
  saveIdea(i: IdeaInput & { id: string }): Promise<void>
  deleteIdea(id: string): Promise<void>
  /**
   * The server's book id for each of these content hashes it has (an older
   * server without POST /api/books/match answers an empty map).
   */
  matchBooks(hashes: string[]): Promise<Map<string, string>>
}

/** Hashes per match request (the server takes up to 500). */
export const MATCH_BATCH = 200

export interface SyncResult {
  up: number
  down: number
  /** Linked books the server no longer has. */
  missing: number
  /** Books imported on the phone that were linked to the same file on the server in this run. */
  linked: number
  /** Texts edited on both sides kept as conflict copies (incremental sync). */
  conflicts?: number
}

/**
 * Links phone-imported books (no server id yet) to the server's book with the
 * same content hash. Books already linked, even to another server, are left
 * alone: their notes carry sync state for that link.
 */
export async function linkByHash(
  lib: Library,
  server: Pick<SyncServer, 'matchBooks'>,
  serverUrl: string,
): Promise<number> {
  const taken = new Set(
    lib
      .books()
      .filter((b) => b.serverId && b.serverUrl === serverUrl)
      .map((b) => b.serverId!),
  )
  const unlinked = lib.books().filter((b) => !b.serverId && /^[0-9a-f]{64}$/i.test(b.hash))
  let linked = 0
  for (let i = 0; i < unlinked.length; i += MATCH_BATCH) {
    const batch = unlinked.slice(i, i + MATCH_BATCH)
    const found = await server.matchBooks(batch.map((b) => b.hash.toLowerCase()))
    for (const b of batch) {
      const sid = found.get(b.hash.toLowerCase())
      if (!sid || taken.has(sid)) continue
      lib.updateBook(b.id, { serverId: sid, serverUrl })
      taken.add(sid)
      linked++
    }
  }
  return linked
}

export async function runSync(
  lib: Library,
  server: SyncServer,
  serverUrl: string,
  deviceId: string,
): Promise<SyncResult> {
  const res: SyncResult = { up: 0, down: 0, missing: 0, linked: 0 }
  res.linked = await linkByHash(lib, server, serverUrl)
  const linked = lib.books().filter((b) => b.serverId && b.serverUrl === serverUrl)
  const toServer = new Map(linked.map((b) => [b.id, b.serverId!]))
  const toLocal = new Map(linked.map((b) => [b.serverId!, b.id]))

  for (const book of linked) {
    const sid = book.serverId!
    const remote = await server.progress(sid)
    if (remote === null) {
      res.missing++
      continue
    }
    const local = lib.progress(book.id)
    switch (progressWinner(local, remote)) {
      case 'push':
        await server.saveProgress(sid, {
          locator: local!.locator,
          percent: local!.percent,
          chapter: local!.chapter,
          deviceId,
          updatedAt: local!.updatedAt,
        })
        res.up++
        break
      case 'pull':
        lib.saveProgress(book.id, { ...remote!, deviceId: '', readSeconds: 0, day: '' })
        res.down++
        break
    }

    const plan = planSync(lib.annotationSyncRows(book.id), await server.annotations(sid))
    for (const a of plan.push) {
      await server.saveAnnotation(sid, {
        id: a.id,
        kind: a.kind,
        locator: a.locator,
        chapter: a.chapter,
        quote: a.quote,
        body: a.body,
        color: a.color,
        tags: a.tags,
        position: a.position,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
      })
      lib.markSynced('annotations', a.id, a.updatedAt)
      res.up++
    }
    for (const a of plan.remove) {
      await server.deleteAnnotation(a.id)
      lib.purge('annotations', a.id)
      res.up++
    }
    for (const r of plan.pull) {
      lib.saveAnnotation(book.id, r, { syncedAt: r.updatedAt })
      res.down++
    }
    for (const a of plan.dropLocal) {
      lib.purge('annotations', a.id)
      res.down++
    }
    for (const a of plan.purge) lib.purge('annotations', a.id)
    for (const a of plan.same) lib.markSynced('annotations', a.id, a.updatedAt)
  }

  const ideas = planSync(lib.ideaSyncRows(), await server.ideas())
  for (const i of ideas.push) {
    const bookId = i.bookId ? toServer.get(i.bookId) : undefined
    await server.saveIdea({
      id: i.id,
      kind: i.kind === 'sticky' ? 'sticky' : 'text',
      body: i.body,
      ...(bookId ? { bookId, locator: i.locator ?? '', chapter: i.chapter ?? '', quote: i.quote ?? '' } : {}),
      createdAt: i.createdAt,
      updatedAt: i.updatedAt,
    })
    lib.markSynced('ideas', i.id, i.updatedAt)
    res.up++
  }
  for (const i of ideas.remove) {
    await server.deleteIdea(i.id)
    lib.purge('ideas', i.id)
    res.up++
  }
  for (const r of ideas.pull) {
    const bookId = r.bookId ? toLocal.get(r.bookId) : undefined
    lib.saveIdea(
      {
        id: r.id,
        kind: r.kind === 'sticky' ? 'sticky' : 'text',
        body: r.body,
        bookId,
        locator: r.locator,
        chapter: r.chapter,
        quote: r.quote,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      },
      { syncedAt: r.updatedAt },
    )
    res.down++
  }
  for (const i of ideas.dropLocal) {
    lib.purge('ideas', i.id)
    res.down++
  }
  for (const i of ideas.purge) lib.purge('ideas', i.id)
  for (const i of ideas.same) lib.markSynced('ideas', i.id, i.updatedAt)
  return res
}
