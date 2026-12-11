/**
 * The optional sync server from the App's side: the openapi client as a
 * SyncServer, "sync now", and downloading a book from the server's library
 * into the local one. Only reached from Settings → 同步（可选）.
 */
import type { Book } from '@qingjian/api'
import { Directory, File, Paths } from 'expo-file-system'
import { create } from 'zustand'
import { ApiError, apiFor, unwrap } from '../api'
import { lib } from '../db/expo'
import { useImports } from '../library/importer'
import { useSession } from '../session'
import { useSettings } from '../settings'
import { runSync, type SyncResult, type SyncServer } from './sync'

type Client = ReturnType<typeof apiFor>

const ignore404 = (e: unknown) => {
  if (!(e instanceof ApiError && e.status === 404)) throw e
}

export function apiSyncServer(api: Client): SyncServer {
  return {
    async progress(id) {
      try {
        return (await unwrap(api.GET('/api/books/{id}', { params: { path: { id } } }))).progress
      } catch (e) {
        ignore404(e)
        return null
      }
    },
    async saveProgress(id, p) {
      await unwrap(api.PUT('/api/books/{id}/progress', { params: { path: { id } }, body: p }))
    },
    async annotations(id) {
      return (await unwrap(api.GET('/api/books/{id}/annotations', { params: { path: { id } } }))).annotations
    },
    async saveAnnotation(id, a) {
      await unwrap(api.POST('/api/books/{id}/annotations', { params: { path: { id } }, body: a }))
    },
    async deleteAnnotation(id) {
      await unwrap(api.DELETE('/api/annotations/{id}', { params: { path: { id } } })).catch(ignore404)
    },
    async ideas() {
      return (await unwrap(api.GET('/api/ideas'))).ideas
    },
    async saveIdea(i) {
      await unwrap(api.POST('/api/ideas', { body: i }))
    },
    async deleteIdea(id) {
      await unwrap(api.DELETE('/api/ideas/{id}', { params: { path: { id } } })).catch(ignore404)
    },
    async matchBooks(hashes) {
      try {
        const { matches } = await unwrap(api.POST('/api/books/match', { body: { hashes } }))
        return new Map(matches.map((m) => [m.hash, m.bookId]))
      } catch (e) {
        // A server older than v0.2.3 has no match endpoint: nothing is linked.
        if (e instanceof ApiError && (e.status === 404 || e.status === 405)) return new Map()
        throw e
      }
    },
  }
}

const LAST_SYNC = 'sync.lastAt'

interface SyncState {
  running: boolean
  lastAt: number | null
  result: SyncResult | null
  error: string | null
  run(): Promise<void>
}

export const useSync = create<SyncState>()((set, get) => ({
  running: false,
  lastAt: null,
  result: null,
  error: null,
  async run() {
    const { server, token } = useSession.getState()
    if (!server || !token || get().running) return
    set({ running: true, error: null })
    try {
      const result = await runSync(
        lib(),
        apiSyncServer(apiFor(server, token)),
        server,
        useSettings.getState().deviceId,
      )
      const now = Date.now()
      lib().setSetting(LAST_SYNC, String(now))
      set({ running: false, result, lastAt: now })
    } catch (e) {
      set({ running: false, error: e instanceof Error ? e.message : String(e) })
    }
  },
}))

/** When the last sync finished (kept in the library database). */
export const lastSyncAt = (): number | null => {
  const v = lib().setting(LAST_SYNC)
  return v ? Number(v) : null
}

/** File extension a server book is downloaded with (TXT: the original file, not the EPUB view). */
const EXT: Record<string, string> = { azw3: 'azw3', cbz: 'cbz', cbr: 'cbr', cb7: 'cb7' }

/**
 * Downloads a book's original file from the server into the import queue;
 * the library links it to the server book so its notes and progress sync.
 */
export async function downloadBook(b: Book): Promise<void> {
  const { server, token } = useSession.getState()
  if (!server) throw new Error('not connected')
  const dir = new Directory(Paths.cache, 'download')
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true })
  const ext = EXT[b.format] ?? b.format
  const dest = new File(dir, `${b.id}.${ext}`)
  if (dest.exists) dest.delete()
  const file = await File.downloadFileAsync(
    `${server}/api/books/${encodeURIComponent(b.id)}/file?original=true`,
    dest,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} },
  )
  // A TXT book's title and author come from its file name, as on the server.
  const name = `${[b.title, b.authors[0]].filter(Boolean).join(' - ')}.${ext}`
  useImports.getState().add([{ uri: file.uri, name, owned: true, server: { url: server, id: b.id } }])
}
