/**
 * The desktop app (apps/desktop, Wails) serves this Web UI from its embedded
 * server and adds /desktop/desktop.js to every page, which sets
 * window.__QINGJIAN_DESKTOP__. Local mode: one local user, no sign-in.
 */
export interface DesktopInfo {
  version: string
  /** False in the headless test server: no native dialogs. */
  native: boolean
  dataDir: string
  /** A system tray icon is shown (close-to-tray can be offered). */
  tray?: boolean
}

declare global {
  interface Window {
    __QINGJIAN_DESKTOP__?: DesktopInfo
  }
}

export const desktop: DesktopInfo | undefined =
  typeof window === 'undefined' ? undefined : window.__QINGJIAN_DESKTOP__

/** Shows the system folder dialog; null when cancelled or unavailable. */
export async function pickFolder(): Promise<string | null> {
  const res = await fetch('/desktop/api/pick-folder', { method: 'POST', credentials: 'same-origin' })
  if (!res.ok) return null
  const body = (await res.json()) as { cancelled: boolean; path?: string }
  return body.cancelled || !body.path ? null : body.path
}

async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/desktop/api/${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
  return data
}

/** The desktop's own settings (desktop.json in the data folder). */
export interface DesktopPrefs {
  closeToTray: boolean
  checkUpdates: boolean
  dismissedUpdate?: string
  /** Connection mode: download books only on the server without asking (off by default). */
  autoDownload?: boolean
  /** Connection mode: upload books only here without asking (off by default). */
  autoUpload?: boolean
}

export const getPrefs = () => call<DesktopPrefs>('prefs')
export const setPrefs = (p: Partial<DesktopPrefs>) => call<DesktopPrefs>('prefs', 'PUT', p)

export interface UpdateResult {
  current: string
  latest?: string
  /** The release page on GitHub. */
  url?: string
  newer: boolean
  checkedAt: number
  error?: string
}

export interface UpdateInfo {
  enabled: boolean
  last: UpdateResult | null
  /** A newer release the user has not dismissed. */
  notice: boolean
}

export const getUpdate = () => call<UpdateInfo>('update')
export const checkUpdate = () => call<UpdateInfo>('update/check', 'POST')

/** Opens a release page in the system browser (a plain link in the headless test server). */
export async function openRelease(url: string): Promise<void> {
  try {
    await call<unknown>('open-url', 'POST', { url })
  } catch {
    window.open(url, '_blank', 'noopener')
  }
}

export type LiveState = 'off' | 'connecting' | 'connected' | 'offline' | 'unauthorized'

/** Connection mode (GET /desktop/api/sync). */
export interface SyncStatus {
  connected: boolean
  server?: string
  user?: string
  state: LiveState
  running: boolean
  lastSyncAt?: number
  lastResult?: { up: number; down: number; conflicts: number; missing: number; linked: number }
  error?: string
  credentials: 'keyring' | 'file'
}

export const getSync = () => call<SyncStatus>('sync')
export const connectSync = (server: string, name: string, password: string) =>
  call<SyncStatus>('sync/connect', 'POST', { server, name, password })
export const disconnectSync = () => call<SyncStatus>('sync/disconnect', 'POST')
export const syncNow = () => call<SyncStatus>('sync/now', 'POST')

/** A book file on its way between this computer and the sync server. */
export interface Transfer {
  /** The book on the side it comes from (the server's id for a download, the local one for an upload). */
  id: string
  direction: 'download' | 'upload'
  title: string
  state: 'queued' | 'running' | 'done' | 'failed'
  done: number
  /** -1 while unknown. */
  total: number
  error?: string
  /** The book in the local library once a download is done. */
  localId?: string
  auto: boolean
  at: number
}

/** A book only on the sync server. */
export interface ServerBook {
  id: string
  title: string
  authors: string[] | null
  type: 'novel' | 'pro' | 'comic'
  format: string
  hash: string
  hasCover: boolean
}

/** Which books are where (GET /desktop/api/sync/books), matched by content hash. */
export interface SyncBooks {
  connected: boolean
  remote: ServerBook[]
  localOnly: string[]
  linked: string[]
  transfers: Transfer[]
  error?: string
}

export const getSyncBooks = () => call<SyncBooks>('sync/books')
export const startDownload = (id: string) => call<Transfer>('sync/download', 'POST', { id })
export const startUpload = (id: string) => call<Transfer>('sync/upload', 'POST', { id })

/** A transfer's progress, 0–100 (0 while the size is unknown). */
export const transferPercent = (t: Pick<Transfer, 'done' | 'total'>) =>
  t.total > 0 ? Math.min(100, Math.floor((t.done / t.total) * 100)) : 0
