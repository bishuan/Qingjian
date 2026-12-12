/**
 * The client side of GET /api/sync/events (Server-Sent Events): keeps one
 * stream open, reports `hello` / `changed` with the server's cursor, and
 * reconnects with Last-Event-ID after a drop (exponential back-off with
 * jitter). Works over any FetchLike: the browser's fetch, expo/fetch on
 * Android, or the XMLHttpRequest fallback (whose responseText keeps
 * growing, so the stream is renewed every `maxAgeMs`).
 */
import { readSSE, type FetchLike } from '../ai/stream'

export type SyncEventType = 'hello' | 'changed'

export interface SyncEvent {
  type: SyncEventType
  cursor: number
}

export type SyncStreamState = 'connecting' | 'open' | 'retrying' | 'unauthorized' | 'closed'

export interface SyncEventsOptions {
  /** Server base URL (no trailing slash). */
  server: string
  /** Extra headers (Authorization: Bearer …); browsers use the cookie. */
  headers?: Record<string, string>
  fetch: FetchLike
  onEvent(e: SyncEvent): void
  onState?(s: SyncStreamState, detail?: string): void
  /** Back-off bounds (default 1 s … 30 s). */
  minRetryMs?: number
  maxRetryMs?: number
  /** Renew the stream after this long even when it is healthy (default 10 min). */
  maxAgeMs?: number
  timers?: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(h: unknown): void }
  random?: () => number
}

export interface SyncEventsHandle {
  close(): void
  /** The last event id (cursor) heard. */
  readonly lastId: string
}

export function connectSyncEvents(o: SyncEventsOptions): SyncEventsHandle {
  const timers = o.timers ?? {
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>),
  }
  const random = o.random ?? Math.random
  const minRetry = o.minRetryMs ?? 1000
  const maxRetry = o.maxRetryMs ?? 30_000
  const maxAge = o.maxAgeMs ?? 10 * 60_000
  let closed = false
  let lastId = ''
  let attempt = 0
  let ctrl: AbortController | null = null
  let retryTimer: unknown = null
  let ageTimer: unknown = null

  const state = (s: SyncStreamState, d?: string) => o.onState?.(s, d)

  const retry = (why: string) => {
    if (closed) return
    const base = Math.min(maxRetry, minRetry * Math.pow(2, attempt))
    attempt++
    const wait = Math.round(base / 2 + (random() * base) / 2)
    state('retrying', why)
    retryTimer = timers.setTimeout(() => {
      retryTimer = null
      void open()
    }, wait)
  }

  const open = async () => {
    if (closed) return
    state('connecting')
    const c = new AbortController()
    ctrl = c
    const headers: Record<string, string> = { Accept: 'text/event-stream', ...(o.headers ?? {}) }
    if (lastId) headers['Last-Event-ID'] = lastId
    let renewed = false
    try {
      // GET has no body: the cast keeps FetchLike's shape for the XHR fallback.
      const res = await o.fetch(`${o.server}/api/sync/events`, {
        method: 'GET',
        headers,
        signal: c.signal,
      } as unknown as Parameters<FetchLike>[1])
      if (res.status === 401) {
        state('unauthorized')
        closed = true
        return
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      ageTimer = timers.setTimeout(() => {
        renewed = true
        c.abort()
      }, maxAge)
      let opened = false
      await readSSE(res, (e) => {
        if (e.event !== 'hello' && e.event !== 'changed') return
        let cursor = NaN
        try {
          cursor = Number((JSON.parse(e.data) as { cursor?: unknown }).cursor)
        } catch {
          /* not JSON */
        }
        if (!Number.isFinite(cursor)) return
        lastId = String(cursor)
        if (!opened) {
          opened = true
          attempt = 0
          state('open')
        }
        o.onEvent({ type: e.event, cursor })
      })
      if (ageTimer !== null) timers.clearTimeout(ageTimer)
      ageTimer = null
      if (!closed) retry('ended')
    } catch (e) {
      if (ageTimer !== null) timers.clearTimeout(ageTimer)
      ageTimer = null
      if (closed) return
      if (renewed) {
        attempt = 0
        void open()
        return
      }
      retry(e instanceof Error ? e.message : String(e))
    }
  }

  void open()
  return {
    close() {
      if (closed) return
      closed = true
      if (retryTimer !== null) timers.clearTimeout(retryTimer)
      if (ageTimer !== null) timers.clearTimeout(ageTimer)
      ctrl?.abort()
      state('closed')
    },
    get lastId() {
      return lastId
    },
  }
}
