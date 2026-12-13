/**
 * Live updates from the server (M4, 技术方案 §8): while signed in, one
 * EventSource on GET /api/sync/events (the session cookie authenticates it).
 * When another device changes progress, bookmarks, notes, ideas, shelf
 * groups, reader preferences, reading time or the library, the server says the cursor moved and the affected queries are
 * refetched; the reader decides itself whether to offer a jump (Reader.tsx).
 * EventSource reconnects by itself with Last-Event-ID, and the server
 * answers a reconnect that missed something with `changed` at once.
 */
import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { groupKeys } from './groups'
import { noteKeys } from './notes'
import { prefsKey } from './prefsSync'
import { keys } from './queries'

/** Refetches everything another device can change. */
export function refreshSynced(qc: QueryClient): void {
  for (const key of [
    keys.books,
    ['book'],
    ['bookmarks'],
    keys.stats,
    noteKeys.annotations,
    noteKeys.ideas,
    groupKeys.all,
    prefsKey,
  ])
    void qc.invalidateQueries({ queryKey: key })
}

/** Quiet period after a notification before refetching. */
export const SYNC_DEBOUNCE_MS = 300

export function useSyncEvents(enabled = true): void {
  const qc = useQueryClient()
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | undefined
    let opened = false
    const es = new EventSource('/api/sync/events', { withCredentials: true })
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => refreshSynced(qc), SYNC_DEBOUNCE_MS)
    }
    es.addEventListener('changed', refresh)
    // A hello after a reconnect: refetch in case the drop hid something.
    es.addEventListener('hello', () => {
      if (opened) refresh()
      opened = true
    })
    return () => {
      clearTimeout(timer)
      es.close()
    }
  }, [enabled, qc])
}
