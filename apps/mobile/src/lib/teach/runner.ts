/**
 * AI 教学 in the App: the course store on the library database, and 备课
 * running in the background of the App — one run per book, carrying on while
 * the child keeps reading or leaves the book; the AI sheet, the course page
 * and the shelf all follow it through the store. A run stops when paused,
 * on an error that needs the user (key, quota, model), or when the App is
 * killed; 继续备课 resumes at the first piece not done.
 */
import type { AiLang } from '@qingjian/core'
import { useSyncExternalStore } from 'react'
import { askDirect, useAiConfig } from '../ai'
import { lib } from '../db/expo'
import { runPrep, type PrepResult, type TeachAiOptions } from './prep'
import { TeachStore, type CourseSummary } from './store'

let store: TeachStore | null = null

/** The course store (on the App's library database). */
export function teachStore(): TeachStore {
  store ??= new TeachStore(lib().db)
  return store
}

const running = new Map<string, AbortController>()
const runListeners = new Set<() => void>()
const runChanged = () => {
  for (const fn of runListeners) fn()
}

export const isPreparing = (bookId: string): boolean => running.has(bookId)

/** The options every AI 教学 request goes with (the user's own endpoint, straight from the phone). */
export function teachAi(bookTitle: string, lang: AiLang, signal: AbortSignal): TeachAiOptions {
  return { ask: askDirect, bookTitle, lang, signal }
}

/** Starts (or resumes) 备课 for a book whose text was read; no-op while it runs. */
export function startPrep(bookId: string, bookTitle: string, lang: AiLang): Promise<PrepResult> | null {
  if (running.has(bookId)) return null
  const ctl = new AbortController()
  running.set(bookId, ctl)
  runChanged()
  const s = teachStore()
  const model = useAiConfig.getState().model
  if (model) s.db.run('UPDATE teach_courses SET model = ? WHERE book_id = ?', model, bookId)
  return runPrep(s, bookId, teachAi(bookTitle, lang, ctl.signal)).finally(() => {
    running.delete(bookId)
    runChanged()
  })
}

/** Pauses 备课 (the request on the way is dropped; nothing done is lost). */
export function pausePrep(bookId: string): void {
  running.get(bookId)?.abort()
}

const subscribeAll = (fn: () => void) => {
  const off = teachStore().subscribe(fn)
  runListeners.add(fn)
  return () => {
    off()
    runListeners.delete(fn)
  }
}

const summaries = new Map<string, { key: string; value: CourseSummary | null }>()

/** The book's course as the screens show it, kept current (null: no course yet). */
export function useCourse(bookId: string | undefined): { summary: CourseSummary | null; preparing: boolean } {
  const summary = useSyncExternalStore(subscribeAll, () => {
    if (!bookId) return null
    const key = `${teachStore().version}`
    const hit = summaries.get(bookId)
    if (hit && hit.key === key) return hit.value
    const value = teachStore().summary(bookId)
    summaries.set(bookId, { key, value })
    return value
  })
  const preparing = useSyncExternalStore(subscribeAll, () => (bookId ? running.has(bookId) : false))
  return { summary, preparing }
}

/** Re-renders whenever anything about AI 教学 changes; returns the store's version. */
export function useTeachVersion(): number {
  return useSyncExternalStore(subscribeAll, () => teachStore().version)
}
