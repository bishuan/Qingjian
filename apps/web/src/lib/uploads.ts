import { ApiError, UploadAbortedError, uploadBook, type UploadResult } from '@qingjian/api'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { formatBytes } from './format'

/** Accepted extensions; the server's /api/uploads/settings is authoritative. */
export const DEFAULT_EXTENSIONS = [
  '.epub',
  '.txt',
  '.cbz',
  '.cbr',
  '.cb7',
  '.pdf',
  '.mobi',
  '.azw3',
  '.fb2',
  '.zip',
]
export const DEFAULT_MAX_BYTES = 2 * 1024 ** 3
/** Parallel uploads: enough to overlap server-side parsing without starving the link. */
const CONCURRENCY = 2

export type UploadState =
  | 'queued'
  | 'uploading'
  | 'processing'
  | 'created'
  | 'exists'
  | 'failed'
  | 'canceled'
  /** Was in flight when the page reloaded; the browser dropped the file. */
  | 'interrupted'

/** An i18n key under `import.errors` plus its interpolation values. */
export interface UploadErrorInfo {
  key: string
  params?: Record<string, string>
}

export interface UploadItem {
  id: string
  name: string
  size: number
  loaded: number
  state: UploadState
  error?: UploadErrorInfo
  bookId?: string
  bookType?: string
  broken?: boolean
  /** 系列导入: the series and middle level the book is filed under. */
  series?: string
  volume?: string
}

/** Where a batch of imports goes: a series (and its middle level), or nowhere (standalone). */
export interface Placement {
  series: string
  volume: string
}

export interface UploadLimits {
  maxBytes: number
  extensions: string[]
}

export const extOf = (name: string): string => {
  const i = name.lastIndexOf('.')
  return i > 0 ? name.slice(i).toLowerCase() : ''
}

export const isFinished = (s: UploadState): boolean =>
  s === 'created' || s === 'exists' || s === 'failed' || s === 'canceled' || s === 'interrupted'

/**
 * After a reload, uploads that were still running are interrupted: the File
 * objects are gone, so the user has to pick the file again. One that had
 * been fully sent may still have been added by the server.
 */
export function interruptOnReload(it: UploadItem): UploadItem {
  if (it.state === 'queued' || it.state === 'uploading')
    return { ...it, state: 'interrupted', loaded: 0, error: { key: 'interrupted' } }
  if (it.state === 'processing') return { ...it, state: 'interrupted', error: { key: 'interruptedSent' } }
  return it
}

/** Checks a file before sending it, so obviously bad files fail instantly. */
export function precheck(file: { name: string; size: number }, limits: UploadLimits): UploadErrorInfo | null {
  if (!limits.extensions.includes(extOf(file.name))) return { key: 'unsupported' }
  if (file.size === 0) return { key: 'empty' }
  if (file.size > limits.maxBytes) return { key: 'tooLarge', params: { size: formatBytes(limits.maxBytes) } }
  return null
}

/** Groups the server's detected-content labels into translatable kinds. */
export function detectedKind(label: string): string {
  if (/executable|script/i.test(label)) return 'program'
  if (/^(zip|rar|7z|gzip)$/i.test(label)) return 'archive'
  if (/image/i.test(label)) return 'image'
  if (/^pdf$/i.test(label)) return 'pdf'
  if (/^mobi$/i.test(label)) return 'mobi'
  if (/office/i.test(label)) return 'office'
  return 'other'
}

/** Maps a failed upload to a localised reason. */
export function uploadError(e: unknown, maxBytes: number): UploadErrorInfo {
  if (!(e instanceof ApiError)) return { key: 'network' }
  const detail = e.detail as { errors?: { message?: string; value?: unknown }[] } | undefined
  const code = detail?.errors?.[0]?.message
  switch (e.status) {
    case 0:
      return { key: 'network' }
    case 401:
      return { key: 'auth' }
    case 409:
      return { key: 'target' }
    case 413:
      return { key: 'tooLarge', params: { size: formatBytes(maxBytes) } }
    case 415:
      return { key: 'unsupported' }
    case 422: {
      if (code === 'empty_file') return { key: 'empty' }
      const detected = detail?.errors?.[0]?.value
      return typeof detected === 'string' && detected
        ? { key: 'mismatchDetected', params: { kind: detectedKind(detected) } }
        : { key: 'mismatch' }
    }
    case 507:
      return { key: 'noSpace' }
    default:
      return { key: 'server' }
  }
}

type Uploader = typeof uploadBook

interface Uploads {
  items: UploadItem[]
  /** Books added by recent uploads → time they arrived, for the shelf highlight. */
  fresh: Record<string, number>
  panelOpen: boolean
  collapsed: boolean
  add(files: File[], limits: UploadLimits, place?: Placement): void
  cancel(id: string): void
  retry(id: string): void
  /** Restarts an interrupted upload with the file picked again. */
  reattach(id: string, file: File): void
  clearFinished(): void
  close(): void
  /** Hides the card, keeping its rows (the next import shows them again). */
  hide(): void
  setCollapsed(v: boolean): void
  clearFresh(id: string): void
}

const files = new Map<string, File>()
const controllers = new Map<string, AbortController>()
let limitsRef: UploadLimits = { maxBytes: DEFAULT_MAX_BYTES, extensions: DEFAULT_EXTENSIONS }
let uploader: Uploader = uploadBook
let onResult: (r: UploadResult, file: File) => void = () => {}
let seq = 0
// Ids must stay unique across reloads, since items are restored from storage.
const newId = () => `u${Date.now().toString(36)}${(++seq).toString(36)}`

/** Test hook and app wiring: what runs the upload and who hears about results. */
export function configureUploads(opts: {
  uploader?: Uploader
  onResult?: (r: UploadResult, file: File) => void
}): void {
  if (opts.uploader) uploader = opts.uploader
  if (opts.onResult) onResult = opts.onResult
}

export const useUploads = create<Uploads>()(
  persist(
    (set, get) => {
      const patch = (id: string, p: Partial<UploadItem>) =>
        set((s) => ({ items: s.items.map((it) => (it.id === id ? { ...it, ...p } : it)) }))

      const pump = () => {
        const { items } = get()
        let active = items.filter((i) => i.state === 'uploading' || i.state === 'processing').length
        for (const it of items) {
          if (active >= CONCURRENCY) break
          if (it.state !== 'queued') continue
          active++
          void run(it.id)
        }
      }

      const run = async (id: string) => {
        const file = files.get(id)
        if (!file) return
        const ctl = new AbortController()
        controllers.set(id, ctl)
        patch(id, { state: 'uploading', loaded: 0, error: undefined })
        try {
          const it = get().items.find((i) => i.id === id)
          const res = await uploader(file, file.name, {
            series: it?.series || undefined,
            volume: it?.volume || undefined,
            signal: ctl.signal,
            onProgress: (loaded, total) => {
              // The body includes multipart framing; report against the file size.
              const l = Math.min(file.size, Math.round((loaded / Math.max(total, 1)) * file.size))
              patch(id, { loaded: l, state: loaded >= total ? 'processing' : 'uploading' })
            },
          })
          files.delete(id)
          patch(id, {
            state: res.status === 'exists' ? 'exists' : 'created',
            loaded: file.size,
            bookId: res.book.id,
            bookType: res.book.type,
            broken: !!res.book.error,
          })
          set((s) => ({ fresh: { ...s.fresh, [res.book.id]: Date.now() } }))
          onResult(res, file)
        } catch (e) {
          if (e instanceof UploadAbortedError) patch(id, { state: 'canceled' })
          else patch(id, { state: 'failed', error: uploadError(e, limitsRef.maxBytes) })
        } finally {
          controllers.delete(id)
          pump()
        }
      }

      return {
        items: [],
        fresh: {},
        panelOpen: false,
        collapsed: false,
        add(list, limits, place) {
          limitsRef = limits
          const series = place?.series.trim() || undefined
          const volume = (series && place?.volume.trim()) || undefined
          const added: UploadItem[] = list.map((f) => {
            const id = newId()
            const error = precheck(f, limits) ?? undefined
            if (!error) files.set(id, f)
            return {
              id,
              name: f.name,
              size: f.size,
              loaded: 0,
              state: error ? 'failed' : 'queued',
              error,
              ...(series ? { series, volume } : {}),
            }
          })
          if (!added.length) return
          set((s) => ({ items: [...s.items, ...added], panelOpen: true, collapsed: false }))
          pump()
        },
        cancel(id) {
          const it = get().items.find((i) => i.id === id)
          if (!it) return
          if (it.state === 'queued') {
            patch(id, { state: 'canceled' })
            return
          }
          controllers.get(id)?.abort()
        },
        retry(id) {
          const it = get().items.find((i) => i.id === id)
          if (!it || !canRetry(it)) return
          patch(id, { state: 'queued', loaded: 0, error: undefined })
          pump()
        },
        reattach(id, file) {
          const it = get().items.find((i) => i.id === id)
          if (!it || it.state !== 'interrupted') return
          const error = precheck(file, limitsRef) ?? undefined
          if (!error) files.set(id, file)
          patch(id, {
            name: file.name,
            size: file.size,
            loaded: 0,
            state: error ? 'failed' : 'queued',
            error,
            bookId: undefined,
          })
          set({ panelOpen: true, collapsed: false })
          pump()
        },
        clearFinished() {
          set((s) => {
            const items = s.items.filter((i) => !isFinished(i.state))
            for (const i of s.items) if (isFinished(i.state)) files.delete(i.id)
            return { items, panelOpen: items.length > 0 }
          })
        },
        close() {
          const { items } = get()
          if (items.some((i) => !isFinished(i.state))) return
          for (const i of items) files.delete(i.id)
          set({ items: [], panelOpen: false })
        },
        hide() {
          if (get().items.some((i) => !isFinished(i.state))) return
          set({ panelOpen: false })
        },
        setCollapsed: (collapsed) => set({ collapsed }),
        clearFresh: (id) =>
          set((s) => {
            const fresh = { ...s.fresh }
            delete fresh[id]
            return { fresh }
          }),
      }
    },
    {
      // Survives a full reload of this tab, not a new tab or a restart.
      name: 'qingjian.uploads',
      version: 1,
      storage: createJSONStorage(() => sessionStorage),
      partialize: (s) => ({ items: s.items, fresh: s.fresh, panelOpen: s.panelOpen, collapsed: s.collapsed }),
      merge: (saved, current) => {
        const p = (saved ?? {}) as Partial<Uploads>
        let items = (p.items ?? []).map(interruptOnReload)
        // A batch that went in fine is not brought back by a reload.
        if (allSucceeded(items)) items = []
        return { ...current, ...p, items, panelOpen: !!p.panelOpen && items.length > 0 }
      },
    },
  ),
)

/** How long the import card stays once every file went in fine. */
export const AUTO_CLOSE_MS = 4000

/**
 * Every file is done and nothing needs the user: each was added (and opens),
 * was already on the shelf, or was cancelled. The card then closes by
 * itself; a failure, an interruption or a book that cannot be opened keeps it.
 */
export function allSucceeded(items: UploadItem[]): boolean {
  return (
    items.length > 0 &&
    items.every((i) => (i.state === 'created' && !i.broken) || i.state === 'exists' || i.state === 'canceled')
  )
}

/** Failures that can succeed on a second attempt (unlike a wrong file type). */
const RETRYABLE = new Set(['network', 'server', 'target', 'noSpace', 'auth'])

/** Whether an item can be sent again: cancelled, or failed for a transient reason. */
export const canRetry = (it: Pick<UploadItem, 'id' | 'state' | 'error'>): boolean =>
  files.has(it.id) &&
  (it.state === 'canceled' || (it.state === 'failed' && RETRYABLE.has(it.error?.key ?? '')))
