/**
 * Live sync while the App is in the foreground (M4): one Server-Sent Events
 * stream to the server (GET /api/sync/events over expo/fetch, with the
 * XMLHttpRequest fallback), a debounced pull when another device changed
 * something, a debounced push after local writes, and a sync right away
 * when the App comes back to the foreground or the stream reconnects. In
 * the background, offline, or with no server, there is no connection: the
 * App stays a local, offline reader.
 */
import { connectSyncEvents, createSyncScheduler, type SyncEventsHandle } from '@qingjian/core'
import type { QueryClient } from '@tanstack/react-query'
import { AppState, type AppStateStatus } from 'react-native'
import { streamingFetch } from '../ai'
import { lib } from '../db/expo'
import type { LocalChange } from '../db/repo'
import { refreshLibrary } from '../queries'
import { authHeaders, useSession } from '../session'
import { useSettings } from '../settings'
import { readerPrefs } from './prefs'
import { savedCursor } from './engine'
import { onSynced, useSync } from './client'

/** Quiet periods before a sync: a remote change, a note / idea / bookmark written here, a page turn. */
export const DEBOUNCE = { remote: 300, local: 1500, progress: 4000 } as const
/** A safety sync while connected, in case a notification was lost. */
const SAFETY_MS = 5 * 60_000

let started = false

export function startLiveSync(qc: QueryClient): void {
  if (started) return
  started = true
  const scheduler = createSyncScheduler(() => useSync.getState().run())
  let stream: SyncEventsHandle | null = null
  let streamKey = ''
  let safety: ReturnType<typeof setInterval> | null = null
  let app: AppStateStatus | string = AppState.currentState ?? 'active'

  onSynced(() => refreshLibrary(qc))

  // Reader preferences sync (prefs.ts): once the settings are loaded, the
  // current values are seeded unstamped (any server value wins over them),
  // and every later change here is recorded with a stamp, to be pushed.
  const watchPrefs = () => {
    lib().setPrefs(readerPrefs(useSettings.getState().reader), 0)
    useSettings.subscribe((s, prev) => {
      if (s.reader !== prev.reader) lib().setPrefs(readerPrefs(s.reader))
    })
  }
  if (useSettings.persist.hasHydrated()) watchPrefs()
  else useSettings.persist.onFinishHydration(watchPrefs)

  const close = () => {
    stream?.close()
    stream = null
    streamKey = ''
    if (safety) clearInterval(safety)
    safety = null
    scheduler.cancel()
    useSync.getState().setLive('off')
  }

  const evaluate = () => {
    const { server, token } = useSession.getState()
    const want = !!server && !!token && app === 'active'
    const key = want ? `${server}\n${token}` : ''
    if (key === streamKey) return
    close()
    if (!want || !server) return
    streamKey = key
    scheduler.request(0) // catch up at once
    stream = connectSyncEvents({
      server,
      headers: authHeaders(token),
      fetch: streamingFetch,
      onEvent: (e) => {
        if (e.type === 'changed' || e.cursor > savedCursor(lib(), server)) scheduler.request(DEBOUNCE.remote)
      },
      onState: (s, detail) => {
        const set = useSync.getState().setLive
        if (s === 'open') {
          set('connected')
          // Reconnected after a drop: pick up what was missed.
          scheduler.request(DEBOUNCE.remote)
        } else if (s === 'connecting') {
          if (useSync.getState().live !== 'connected') set('connecting')
        } else if (s === 'retrying') {
          set('offline')
          if (detail) console.warn(`[sync] event stream: ${detail}`)
        } else if (s === 'unauthorized') {
          set('unauthorized')
          void useSession.getState().signOut(true)
        }
      },
    })
    safety = setInterval(() => scheduler.request(0), SAFETY_MS)
  }

  lib().onLocalChange((c: LocalChange) => {
    if (!stream) return
    scheduler.request(c === 'progress' ? DEBOUNCE.progress : DEBOUNCE.local)
  })
  AppState.addEventListener('change', (s) => {
    const was = app
    app = s
    // Leaving the foreground: send what is waiting, then disconnect.
    if (was === 'active' && s !== 'active' && stream) void useSync.getState().run()
    evaluate()
  })
  useSession.subscribe(evaluate)
  evaluate()
}
