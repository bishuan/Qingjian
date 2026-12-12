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
