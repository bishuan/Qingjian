/**
 * 备课 (技术方案 §9.1): read every chunk of the book (读书笔记), then plan the
 * course from the notes (课程大纲), one request at a time. Each answer is
 * saved as soon as it arrives, so a run that is paused, fails or is killed
 * with the App picks up at the first chunk or group still pending. Answers
 * that cannot be parsed are asked once more and then replaced by a fallback
 * built from the book itself, so a stubborn model never blocks the course.
 */
import {
  AiError,
  digestLine,
  fallbackDigest,
  fallbackOutline,
  groupBySize,
  mergeUnits,
  parseDigest,
  parseOutline,
  planMessages,
  PLAN_GROUP_CHARS,
  readMessages,
  TeachParseError,
  type AiAsker,
  type AiErrorKind,
  type AiLang,
  type ChatMessage,
  type ChunkDigest,
  type OutlineUnit,
} from '@qingjian/core'
import type { TeachStore } from './store'

/** Worth asking again after a pause: the next try may well work. */
const TRANSIENT: AiErrorKind[] = ['rate', 'timeout', 'network', 'server', 'bad_response', 'unknown']
/** Waits before the 1st, 2nd and 3rd retry of a transient failure. */
export const RETRY_DELAYS = [2000, 6000, 18000]

export interface TeachAiOptions {
  ask: AiAsker
  bookTitle: string
  lang: AiLang
  signal: AbortSignal
  /** Waits ms (tests pass an instant one); rejects when the signal aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

export type PrepResult = 'ready' | 'paused' | 'error'

export class Aborted extends Error {
  constructor() {
    super('aborted')
    this.name = 'Aborted'
  }
}

export const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Aborted())
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new Aborted())
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })

/** Asks, retrying transient failures; throws Aborted or the final AiError. */
export async function askWithRetry(o: TeachAiOptions, messages: ChatMessage[]): Promise<string> {
  const sleep = o.sleep ?? defaultSleep
  for (let attempt = 0; ; attempt++) {
    if (o.signal.aborted) throw new Aborted()
    try {
      return await o.ask(messages, () => {}, o.signal)
    } catch (e) {
      if (o.signal.aborted) throw new Aborted()
      const kind: AiErrorKind = e instanceof AiError ? e.kind : 'unknown'
      if (TRANSIENT.includes(kind) && attempt < RETRY_DELAYS.length) {
        await sleep(RETRY_DELAYS[attempt]!, o.signal)
        continue
      }
      throw e instanceof AiError ? e : new AiError('unknown', String(e))
    }
  }
}

/** Runs (or resumes) 备课 for a book whose text is in the store. */
export async function runPrep(store: TeachStore, bookId: string, o: TeachAiOptions): Promise<PrepResult> {
  const course = store.course(bookId)
  if (!course) return 'error'
  if (course.status === 'ready') return 'ready'
  try {
    store.setStatus(bookId, 'reading')
    await readAll(store, bookId, o)
    store.setStatus(bookId, 'planning')
    const units = await planAll(store, bookId, o)
    store.saveLessons(bookId, units)
    return 'ready'
  } catch (e) {
    if (e instanceof Aborted || o.signal.aborted) {
      store.setStatus(bookId, 'paused')
      return 'paused'
    }
    store.setStatus(bookId, 'error', e instanceof AiError ? e.kind : 'unknown')
    console.warn(`[teach] 备课 stopped: ${e instanceof Error ? e.message : String(e)}`)
    return 'error'
  }
}

async function readAll(store: TeachStore, bookId: string, o: TeachAiOptions): Promise<void> {
  for (;;) {
    const chunks = store.chunks(bookId)
    const c = chunks.find((x) => x.status === 'pending')
    if (!c) return
    const text = store.chunkSource(bookId, c)
    const answer = await askWithRetry(
      o,
      readMessages({
        bookTitle: o.bookTitle,
        lang: o.lang,
        index: c.idx,
        total: chunks.length,
        chapter: c.chapter,
        text,
      }),
    )
    try {
      store.saveDigest(bookId, c.idx, parseDigest(answer), 'done')
    } catch (e) {
      if (!(e instanceof TeachParseError)) throw e
      // One more try with the same request, then notes made from the text itself.
      if (store.bumpAttempts('chunks', bookId, c.idx) < 2) continue
      store.saveDigest(bookId, c.idx, fallbackDigest(c.chapter, text), 'failed', e.message)
    }
  }
}

async function planAll(store: TeachStore, bookId: string, o: TeachAiOptions): Promise<OutlineUnit[]> {
  const chunks = store.chunks(bookId)
  const digest = (i: number): ChunkDigest & { chapter: string } => {
    const c = chunks[i]
    const d = c?.digest ?? fallbackDigest(c?.chapter ?? '', '')
    return { ...d, chapter: c?.chapter ?? '' }
  }
  const lines = chunks.map((c) => digestLine(c.idx, c.chapter, digest(c.idx)))
  if (!store.plans(bookId).length)
    store.createPlans(
      bookId,
      groupBySize(
        lines.map((l) => l.length + 1),
        PLAN_GROUP_CHARS,
      ),
    )
  for (;;) {
    const plans = store.plans(bookId)
    const p = plans.find((x) => x.status === 'pending')
    if (!p) return mergeUnits(plans.map((x) => x.units ?? []))
    const answer = await askWithRetry(
      o,
      planMessages({ bookTitle: o.bookTitle, lang: o.lang, lines: p.chunks.map((i) => lines[i] ?? '') }),
    )
    try {
      store.savePlan(bookId, p.idx, parseOutline(answer, p.chunks), 'done')
    } catch (e) {
      if (!(e instanceof TeachParseError)) throw e
      if (store.bumpAttempts('plans', bookId, p.idx) < 2) continue
      store.savePlan(bookId, p.idx, fallbackOutline(p.chunks, digest), 'failed', e.message)
    }
  }
}
