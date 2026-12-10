/**
 * Optional sync with a self-hosted Qingjian server (F-ST-04). The phone's
 * library stays the source of truth; a sync run merges, last writer wins:
 *
 * - reading progress and highlights / notes of the books that came from
 *   this server (local books carry the server's book id);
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
}

export interface SyncResult {
  up: number
  down: number
  /** Linked books the server no longer has. */
  missing: number
}

export async function runSync(
  lib: Library,
  server: SyncServer,
  serverUrl: string,
  deviceId: string,
): Promise<SyncResult> {
  const res: SyncResult = { up: 0, down: 0, missing: 0 }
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
