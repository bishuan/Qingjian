/**
 * Reader preferences that follow the user (M4): theme, font size, font and
 * spacing. Changed here, they are stamped (store.ts) and sent to PUT
 * /api/prefs; the server keeps the newest value per key and every other
 * device pulls it. Changed elsewhere, GET /api/prefs (refetched on the event
 * stream's notice, syncEvents.ts) brings values newer than ours. Dark mode,
 * the page flow, comic and PDF views, AI and 听书 settings stay in this
 * browser.
 */
import type { PrefValue } from '@qingjian/api'
import type { ReaderTheme } from '@qingjian/reader'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api, unwrap } from './api'
import { SYNCED_READER, useSettings } from './store'

export const prefsKey = ['prefs'] as const

const VALID: Record<string, (v: unknown) => boolean> = {
  'reader.theme': (v) => typeof v === 'string' && ['paper', 'green', 'sepia', 'night'].includes(v),
  'reader.font': (v) => typeof v === 'string' && ['serif', 'kai', 'sans'].includes(v),
  'reader.spacing': (v) => typeof v === 'string' && ['compact', 'standard', 'loose'].includes(v),
  'reader.fontSize': (v) => typeof v === 'number' && Number.isInteger(v) && v >= 10 && v <= 48,
}

/**
 * The reader theme with the server's newer values applied, and the stamps
 * taken (null when nothing is newer than what this browser has).
 */
export function mergePrefs(
  reader: ReaderTheme,
  at: Record<string, number>,
  remote: Record<string, PrefValue>,
): { reader: ReaderTheme; at: Record<string, number> } | null {
  let next = reader
  const took: Record<string, number> = {}
  for (const [key, field] of Object.entries(SYNCED_READER)) {
    const r = remote[key]
    if (!r || !VALID[key]!(r.value) || (r.updatedAt ?? 0) <= (at[key] ?? 0)) continue
    took[key] = r.updatedAt ?? 0
    if (next[field] !== r.value) next = { ...next, [field]: r.value }
  }
  return Object.keys(took).length ? { reader: next, at: took } : null
}

/** Keeps this browser's reader preferences and the server's in step (signed in only). */
export function usePrefsSync(enabled = true): void {
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: prefsKey,
    queryFn: () => unwrap(api.GET('/api/prefs')),
    enabled,
  })
  const pending = useSettings((s) => s.prefsPending)

  // Newer values from another device.
  useEffect(() => {
    if (!data) return
    const s = useSettings.getState()
    const m = mergePrefs(s.reader, s.prefsAt, data.prefs)
    if (m) s.applyPrefs(m.reader, m.at)
  }, [data])

  // Our changes, a moment after the last one (a slider sends many).
  useEffect(() => {
    if (!enabled || !pending.length) return
    const timer = setTimeout(() => {
      const s = useSettings.getState()
      const keys = [...s.prefsPending]
      const prefs: Record<string, PrefValue> = {}
      for (const k of keys) {
        const field = SYNCED_READER[k]
        if (field) prefs[k] = { value: s.reader[field], updatedAt: s.prefsAt[k] ?? Date.now() }
      }
      void unwrap(api.PUT('/api/prefs', { body: { prefs } }))
        .then((out) => {
          useSettings.getState().prefsPushed(keys)
          qc.setQueryData(prefsKey, out)
        })
        .catch((e: unknown) => console.warn('prefs', e))
    }, 600)
    return () => clearTimeout(timer)
  }, [pending, enabled, qc])
}
