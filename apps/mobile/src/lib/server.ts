/**
 * Server address handling for the App: what the user types → a canonical base
 * URL, and a probe that tells a Qingjian server apart from anything else.
 * Pure (fetch is injectable) so it is unit-tested without React Native.
 */

/**
 * Normalises a typed server address to `scheme://host[:port][/path]` with no
 * trailing slash. A missing scheme means http:// (self-hosted LAN servers);
 * a pasted API or web URL (…/api/health, …/#/shelf) is cut back to the base.
 * Returns null when the input cannot be a server address.
 */
export function normalizeServerUrl(input: string): string | null {
  // Chinese IMEs type full-width forms (ＨＴＴＰ：／／１０。０…): fold them to ASCII.
  let s = input.normalize('NFKC').replace(/[。｡]/g, '.').trim()
  if (!s || /\s/.test(s)) return null
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s)) return null // mailto:, ftp: without //, …
    s = `http://${s}`
  }
  const m = /^(https?):\/\/([^/?#\s]+)([^?#\s]*)/i.exec(s)
  if (!m) return null
  const scheme = m[1]!.toLowerCase()
  const authority = m[2]!
  if (authority.includes('@')) return null // no credentials in the URL
  const hp = /^(\[[0-9a-f:.]+\]|[^:]+)(?::(\d{1,5}))?$/i.exec(authority)
  if (!hp) return null
  const host = hp[1]!.toLowerCase()
  if (!/^(\[[0-9a-f:.]+\]|[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.?)$/.test(host))
    return null
  const port = hp[2]
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return null
  const defaultPort = (scheme === 'http' && port === '80') || (scheme === 'https' && port === '443')
  let path = m[3]!.replace(/\/{2,}/g, '/')
  // Anything from /api on is an endpoint, not the base the server lives under.
  const api = path.search(/\/api(\/|$)/)
  if (api >= 0) path = path.slice(0, api)
  path = path.replace(/\/+$/, '')
  return `${scheme}://${host}${port && !defaultPort ? `:${port}` : ''}${path}`
}

/** Absolute URL of an API path on a server base (base from normalizeServerUrl). */
export const apiUrl = (base: string, path: string): string =>
  `${base}${path.startsWith('/') ? '' : '/'}${path}`

export interface ServerInfo {
  version: string
  needsSetup: boolean
  multiUser: boolean
}

export type ProbeResult =
  { ok: true; info: ServerInfo } | { ok: false; reason: 'invalid' | 'unreachable' | 'notQingjian' }

type Fetch = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{
  ok: boolean
  status: number
  json(): Promise<unknown>
}>

async function getJSON(fetchImpl: Fetch, url: string, timeoutMs: number): Promise<unknown> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, { signal: ctl.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status })
    return await res.json()
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Checks that `base` is a Qingjian server: /api/health answers
 * {status:"ok", version} and /api/setup says whether it still needs its
 * first administrator.
 */
export async function probeServer(
  base: string,
  fetchImpl: Fetch = fetch,
  timeoutMs = 8000,
): Promise<ProbeResult> {
  let health: unknown
  try {
    health = await getJSON(fetchImpl, apiUrl(base, '/api/health'), timeoutMs)
  } catch (e) {
    // Something answered, but not like our server (e.g. 404 from another app).
    return { ok: false, reason: (e as { status?: number }).status ? 'notQingjian' : 'unreachable' }
  }
  const h = health as { status?: unknown; version?: unknown } | null
  if (!h || h.status !== 'ok' || typeof h.version !== 'string') return { ok: false, reason: 'notQingjian' }
  try {
    const s = (await getJSON(fetchImpl, apiUrl(base, '/api/setup'), timeoutMs)) as Partial<ServerInfo>
    return {
      ok: true,
      info: { version: h.version, needsSetup: !!s.needsSetup, multiUser: !!s.multiUser },
    }
  } catch {
    return { ok: false, reason: 'notQingjian' }
  }
}
