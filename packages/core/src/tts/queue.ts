/**
 * 听书 queue rules, platform-independent (unit-tested), shared by the Web
 * player and the Android App: which sentences to ask the reading page for
 * next, where the chapter ends (本章结束), the sleep timer, speeds and what
 * progress to save while listening.
 */

/**
 * A run of sentences from one section, as Reader.ttsBatch() in
 * @qingjian/reader returns it (TTSBatch there; repeated here so the rules
 * do not depend on the reading engine).
 */
export interface TTSBatchLike {
  section: number
  after: number
  segments: readonly { text: string; cfi: string; fraction: number }[]
  done: boolean
  chapter: string
}

/** One sentence in the listening queue. */
export interface Sentence {
  text: string
  /** EPUB CFI of the sentence (highlight, page turn, progress). */
  cfi: string
  /** Book fraction at its start. */
  fraction: number
  /** Section (spine) index and its index among the section's sentences. */
  section: number
  pos: number
  chapter: string
}

/** Speeds offered (F-TT-03). */
export const SPEEDS = [0.8, 1, 1.25, 1.5, 2] as const

/** Sleep timer choices (F-TT-04): minutes, or the end of the chapter. */
export type SleepChoice = 'off' | 15 | 30 | 60 | 'chapter'
export const SLEEP_CHOICES: SleepChoice[] = ['off', 15, 30, 60, 'chapter']

/** Fetch more when fewer than this many sentences are left after the one playing. */
export const LOW_WATER = 12

/** The sentences of a page batch, in queue form. */
export function sentencesOf(batch: TTSBatchLike): Sentence[] {
  return batch.segments.map((s, i) => ({
    text: s.text,
    cfi: s.cfi,
    fraction: s.fraction,
    section: batch.section,
    pos: batch.after + i,
    chapter: batch.chapter,
  }))
}

/**
 * What to ask the reading page for next, or null when nothing is needed
 * yet: the rest of the last section when it is not done, else the next one.
 */
export function nextRequest(
  items: readonly Sentence[],
  index: number,
  lastDone: boolean,
  bookDone: boolean,
): { section: number; after: number } | null {
  const last = items[items.length - 1]
  if (!last || bookDone) return null
  if (items.length - 1 - index >= LOW_WATER) return null
  return lastDone ? { section: last.section + 1, after: 0 } : { section: last.section, after: last.pos + 1 }
}

/**
 * The index of the last sentence of the chapter (section) being read, for
 * 本章结束; -1 when the chapter's end is not in the queue yet (more of it is
 * still to be fetched).
 */
export function chapterEnd(items: readonly Sentence[], index: number, lastDone: boolean): number {
  const cur = items[index]
  if (!cur) return -1
  for (let i = index + 1; i < items.length; i++) if (items[i]!.section !== cur.section) return i - 1
  return lastDone ? items.length - 1 : -1
}

/** When a minutes timer started now runs out (epoch ms); 0 for none. */
export function sleepDeadline(choice: SleepChoice, now: number): number {
  return typeof choice === 'number' ? now + choice * 60_000 : 0
}

/** "12:05" left on a timer, at least 0:00. */
export function timeLeft(deadline: number, now: number): string {
  const s = Math.max(0, Math.ceil((deadline - now) / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Chapter progress, 0..1: the sentences of this section heard so far over those known. */
export function chapterProgress(items: readonly Sentence[], index: number): number {
  const cur = items[index]
  if (!cur) return 0
  const same = items.filter((s) => s.section === cur.section)
  const first = same[0]!.pos
  const last = same[same.length - 1]!.pos
  return last > first ? (cur.pos - first) / (last - first + 1) : 0
}

/** The speed after `speed` in SPEEDS (cycling). */
export function nextSpeed(speed: number): number {
  const i = SPEEDS.findIndex((s) => Math.abs(s - speed) < 1e-6)
  return SPEEDS[(i + 1) % SPEEDS.length]!
}

/** Speed shown as "1.25×". */
export const speedLabel = (s: number): string => `${Number.isInteger(s) ? s.toFixed(1) : String(s)}×`
