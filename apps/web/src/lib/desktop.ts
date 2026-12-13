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
