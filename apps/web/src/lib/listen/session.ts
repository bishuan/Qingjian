/**
 * The Web 听书 session (PRD §4.5): the book open in the reader, its queue of
 * sentences (asked from the reading engine a section at a time, rules from
 * @qingjian/core/tts like the Android App), the voice, speed and sleep timer.
 * It highlights the sentence being read and turns the page to it
 * (Reader.speak), and writes the position heard back as reading progress.
 *
 * Listening lives as long as the reader page: closing the book stops it.
 */
import type { AiErrorKind } from '@qingjian/core'
import {
  chapterEnd,
  nextRequest,
  sentencesOf,
  sleepDeadline,
  type Sentence,
  type SleepChoice,
  type TTSBatchLike,
} from '@qingjian/core/tts'
import { create } from 'zustand'
import { CloudEngine, CloudVoiceError, hasWebSpeech, WebSpeechEngine, type SpeechEngine } from './engines'
import { pickVoice, waitForVoices, type VoiceLike } from './speech'

/** The reading engine, as far as listening needs it (Reader in @qingjian/reader). */
export interface ListenSource {
  ttsBatch(req: {
    section?: number
    after?: number
    from?: string | null
    max?: number
  }): Promise<TTSBatchLike | null>
  speak(cfi: string | null): Promise<boolean>
  /**
   * A sentence that starts on the page on screen and runs onto the next one,
   * cut where the page ends (Reader.pageBreak); null when it fits.
   */
  pageBreak?(cfi: string): { text: string; cfi: string }[] | null
}

export type ListenEngine = 'system' | 'cloud'
export type ListenStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'ended'
export type ListenNotice =
  | { key: 'noText' | 'noSpeech' | 'bookEnd' | 'sleepDone' | 'speechFailed' }
  | { key: 'cloudFailed'; kind: AiErrorKind; message: string }

/** Where the session writes what was heard (the reader's progress mutation). */
export type ProgressSink = (p: { locator: string; percent: number; chapter: string }) => void

export interface ListenOptions {
  bookId: string
  /** Book language (for the system voice). */
  lang: string
  engine: ListenEngine
  /** Saved system voice (voiceURI), if any. */
  voiceURI?: string
  speed: number
  /** Start at the sentence holding this CFI (a selection); default: the page on screen. */
  from?: string | null
  onProgress?: ProgressSink
}

interface ListenState {
  bookId: string | null
  items: Sentence[]
  index: number
  status: ListenStatus
  engine: ListenEngine
  /** The system voice in use (voiceURI), '' for the browser's choice. */
  voiceURI: string
  speed: number
  sleep: SleepChoice
  /** When a minutes timer runs out (epoch ms), 0 for none. */
  sleepAt: number
  lastDone: boolean
  bookDone: boolean
  notice: (ListenNotice & { seq: number }) | null
}

const IDLE = {
  bookId: null,
  items: [] as Sentence[],
  index: 0,
  status: 'idle' as ListenStatus,
  sleep: 'off' as SleepChoice,
  sleepAt: 0,
  lastDone: false,
  bookDone: false,
}

export const useListen = create<ListenState>()(() => ({
  ...IDLE,
  engine: 'system',
  voiceURI: '',
  speed: 1,
  notice: null,
}))

let source: ListenSource | null = null
let engine: SpeechEngine | null = null
let lang = 'zh'
let sink: ProgressSink | undefined
let run = 0
let fetching: Promise<void> | null = null
let sleepTimer: ReturnType<typeof setTimeout> | undefined
let noticeSeq = 0
let lastSaved = { section: -1, at: 0 }
/** Factories, replaced by tests. */
export const engines = {
  system: (voice: VoiceLike | null, l: string): SpeechEngine => new WebSpeechEngine(voice, l),
  cloud: (): SpeechEngine => new CloudEngine(),
  voices: (): Promise<VoiceLike[]> =>
    hasWebSpeech() ? waitForVoices(window.speechSynthesis) : Promise.resolve([]),
  hasSystem: hasWebSpeech,
}

const get = useListen.getState
const set = useListen.setState
const notify = (n: ListenNotice) => set({ notice: { ...n, seq: ++noticeSeq } })

/** Makes the engine for the current settings (falls back to the system voice). */
async function makeEngine(): Promise<SpeechEngine | null> {
  engine?.dispose()
  engine = null
  const s = get()
  if (s.engine === 'cloud') {
    engine = engines.cloud()
    return engine
  }
  if (!engines.hasSystem()) return null
  const voice = pickVoice(await engines.voices(), lang, s.voiceURI || undefined)
  engine = engines.system(voice, lang)
  return engine
}

/**
 * Starts listening to the book open in `src`. False when there is nothing to
 * read (a PDF, an empty book) or no way to read aloud.
 */
export async function startListening(src: ListenSource, o: ListenOptions): Promise<boolean> {
  stopListening()
  const my = ++run
  if (o.engine === 'system' && !engines.hasSystem()) {
    notify({ key: 'noSpeech' })
    return false
  }
  source = src
  lang = o.lang || 'zh'
  sink = o.onProgress
  set({
    ...IDLE,
    bookId: o.bookId,
    engine: o.engine,
    voiceURI: o.voiceURI ?? '',
    speed: o.speed,
    status: 'loading',
  })
  const batch = await src.ttsBatch({ from: o.from ?? undefined, max: 80 }).catch(() => null)
  if (my !== run) return false
  if (!batch?.segments.length) {
    set({ ...IDLE })
    source = null
    notify({ key: 'noText' })
    return false
  }
  set({ items: sentencesOf(batch), lastDone: batch.done })
  lastSaved = { section: -1, at: 0 }
  if (!(await makeEngine())) {
    stopListening()
    notify({ key: 'noSpeech' })
    return false
  }
  void playFrom(0)
  return true
}

/** Asks the reading engine for more sentences when the queue runs low. */
function feed(): Promise<void> {
  if (fetching) return fetching
  const s = get()
  const src = source
  const req = nextRequest(s.items, s.index, s.lastDone, s.bookDone)
  if (!src || !req) return Promise.resolve()
  const book = s.bookId
  fetching = (async () => {
    try {
      const batch = await src.ttsBatch({ section: req.section, after: req.after, max: 120 })
      if (get().bookId !== book) return
      if (!batch?.segments.length) {
        set({ bookDone: true })
        return
      }
      set({ items: [...get().items, ...sentencesOf(batch)], lastDone: batch.done })
    } catch (e) {
      console.warn('[listen] sentences', e)
    } finally {
      fetching = null
    }
    const after = get()
    if (after.bookId === book && nextRequest(after.items, after.index, after.lastDone, after.bookDone))
      await feed()
  })()
  return fetching
}

/** Writes the sentence being heard as the reading position (at most every 15 s per section). */
function saveHeard(force = false): void {
  const s = get()
  const cur = s.items[s.index]
  if (!cur || !sink) return
  const now = Date.now()
  if (!force && cur.section === lastSaved.section && now - lastSaved.at < 15_000) return
  lastSaved = { section: cur.section, at: now }
  sink({ locator: cur.cfi, percent: cur.fraction, chapter: cur.chapter })
}

async function playFrom(i: number): Promise<void> {
  const my = ++run
  let s = get()
  if (i >= s.items.length) {
    await feed()
    if (my !== run) return
    s = get()
  }
  const item = s.items[i]
  if (!item || !engine) {
    set({ status: 'ended', index: Math.max(0, s.items.length - 1) })
    saveHeard(true)
    notify({ key: 'bookEnd' })
    return
  }
  set({ index: i, status: 'playing' })
  const shown = source?.speak(item.cfi)
  saveHeard()
  void feed()
  engine.prefetch(s.items.slice(i + 1, i + 3).map((x) => x.text))
  const parts = await pageParts(item, shown)
  if (my !== run) return
  try {
    for (let k = 0; k < parts.length; k++) {
      // The voice reaches the next page: turn to it and highlight the rest.
      if (k > 0) void source?.speak(parts[k]!.cfi)
      await engine.speak(parts[k]!.text, get().speed)
      if (my !== run) break
    }
  } catch (e) {
    if (my !== run) return
    if (e instanceof CloudVoiceError && get().engine === 'cloud') {
      // The cloud voice is gone (key, quota, network…): carry on with the browser's.
      notify({ key: 'cloudFailed', kind: e.kind, message: e.message === e.kind ? '' : e.message })
      set({ engine: 'system' })
      if (await makeEngine()) return playFrom(i)
      set({ status: 'paused' })
      return
    }
    console.warn('[listen]', e)
    set({ status: 'paused' })
    notify({ key: 'speechFailed' })
    return
  }
  if (my !== run) return
  const now = get()
  // 本章结束: pause after the chapter's last sentence, ready at the next one.
  if (now.sleep === 'chapter' && chapterEnd(now.items, i, now.lastDone) === i) {
    set({ status: 'paused', index: Math.min(i + 1, now.items.length - 1), sleep: 'off' })
    saveHeard(true)
    notify({ key: 'sleepDone' })
    return
  }
  void playFrom(i + 1)
}

/** How long a sentence waits for its page to show before it is read whole. */
const PAGE_WAIT_MS = 400

/**
 * The parts to read a sentence in: the sentence whole, or, when it runs off
 * the page on screen, the part on screen and then the rest (so the page
 * turns when the voice gets there, not at the next sentence).
 */
async function pageParts(
  item: Sentence,
  shown: Promise<boolean> | undefined,
): Promise<{ text: string; cfi: string }[]> {
  const whole = [{ text: item.text, cfi: item.cfi }]
  if (!source?.pageBreak || !shown) return whole
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((r) => (timer = setTimeout(() => r(false), PAGE_WAIT_MS)))
  try {
    if (!(await Promise.race([shown, late]))) return whole
    return source.pageBreak(item.cfi) ?? whole
  } catch {
    return whole
  } finally {
    clearTimeout(timer)
  }
}

// ---- controls ----

export function play(): void {
  const s = get()
  if (!source || s.status === 'playing' || s.status === 'loading') return
  void playFrom(s.status === 'ended' ? 0 : s.index)
}

export function pause(): void {
  const s = get()
  if (s.status !== 'playing' && s.status !== 'loading') return
  run++
  engine?.stop()
  set({ status: 'paused' })
  saveHeard(true)
}

export function toggle(): void {
  const st = get().status
  if (st === 'playing' || st === 'loading') pause()
  else play()
}

/** Moves to a sentence: reads on from it when playing, else just shows it. */
export function seek(index: number): void {
  const s = get()
  if (!source || index < 0 || index >= s.items.length) return
  if (s.status === 'playing') {
    void playFrom(index)
    return
  }
  set({ index, status: 'paused' })
  void source.speak(s.items[index]!.cfi)
  saveHeard(true)
  void feed()
}

export const next = () => seek(get().index + 1)
export const prev = () => seek(get().index - 1)

export function setSpeed(speed: number): void {
  set({ speed })
  // The browser's voices take a new rate from the next utterance: start the sentence again.
  if (get().status === 'playing' && engine && !engine.setRate(speed)) void playFrom(get().index)
}

/** Reads on with the cloud voice or a system voice ('' for the browser's choice). */
export async function setVoice(e: ListenEngine, voiceURI = ''): Promise<void> {
  set({ engine: e, voiceURI })
  if (!source) return
  const playing = get().status === 'playing'
  run++
  await makeEngine()
  if (playing) void playFrom(get().index)
}

export function setSleep(choice: SleepChoice): void {
  clearTimeout(sleepTimer)
  const at = sleepDeadline(choice, Date.now())
  set({ sleep: choice, sleepAt: at })
  if (at) {
    sleepTimer = setTimeout(() => {
      if (get().sleep !== choice || get().sleepAt !== at) return
      pause()
      set({ sleep: 'off', sleepAt: 0 })
      notify({ key: 'sleepDone' })
    }, at - Date.now())
  }
}

/** Ends listening: no highlight, nothing playing. */
export function stopListening(): void {
  run++
  clearTimeout(sleepTimer)
  if (get().status === 'playing' || get().status === 'paused') saveHeard(true)
  engine?.dispose()
  engine = null
  void source?.speak(null).catch(() => {})
  source = null
  sink = undefined
  fetching = null
  set({ ...IDLE })
}
