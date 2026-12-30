/**
 * The 听书 session (PRD §4.5): the book being listened to, its queue of
 * sentences (fetched from the reading page a chapter at a time), where the
 * native player is, the voice, speed and sleep timer. The native module
 * plays; this keeps the queue fed and tells the screens what is going on.
 *
 * The reading page is the only thing that can split the book into
 * sentences, so a reader screen showing the book registers itself as the
 * session's `provider`. Each request asks for the rest of a section or the
 * next one ahead of time, so playback in the background and on the lock
 * screen never waits for the page.
 */
import { localDay } from '@qingjian/core'
import type { TTSBatch, TTSRequest } from '@qingjian/reader'
import { create } from 'zustand'
import { QingjianTts, type PlayerState } from '../../../modules/qingjian-tts'
import type { ProgressBody } from '../progress'
import { useSettings } from '../settings'
import { availableVoices, nativeVoice, offlineVoice, SYSTEM_VOICE, type Voice } from './catalog'
import { chooseVoice, cloudReason, type CloudReason } from './cloud'
import { checkCloud, cloudFailed, cloudLink, cloudReady, useCloud } from './cloudState'
import { installedPacks, refreshPacks, usePacks } from './packs'
import { chapterEnd, nextRequest, sentencesOf, sleepDeadline, type Sentence, type SleepChoice } from './queue'

export interface ListeningBook {
  id: string
  title: string
  /** file:// URI of the cover, if any. */
  cover: string | null
}

/** A reader screen able to split the book into sentences. */
export interface SentenceProvider {
  bookId: string
  /** null: nothing more to read; rejects when the page could not answer (asked again later). */
  request(r: TTSRequest): Promise<TTSBatch | null>
}

/** Messages for the user (shown as toasts by the TtsNotices component). */
export type Notice =
  | 'fellBack'
  | 'systemVoice'
  | 'noText'
  | 'unavailable'
  | 'bookEnd'
  | 'sleepDone'
  /** The cloud voice was chosen but cannot read now: reading offline instead. */
  | 'cloudUnavailable'
  /** The cloud voice failed while reading: carried on offline. */
  | 'cloudFellBack'

export interface NoticeState {
  key: Notice
  seq: number
  /** Why the cloud voice did not read. */
  reason?: CloudReason
  /** The voice reading instead (its label). */
  voice?: string
}

interface Tts {
  book: ListeningBook | null
  items: Sentence[]
  index: number
  state: PlayerState
  voice: Voice
  speed: number
  sleep: SleepChoice
  /** When a minutes timer runs out (epoch ms). */
  sleepAt: number
  /** The last section in the queue has no more sentences. */
  lastDone: boolean
  bookDone: boolean
  notice: NoticeState | null
  /** A screen covers the bottom of the App (the reader's menu): no mini player. */
  miniHidden: boolean
}

const IDLE = {
  book: null,
  items: [] as Sentence[],
  index: 0,
  state: 'idle' as PlayerState,
  sleep: 'off' as SleepChoice,
  sleepAt: 0,
  lastDone: false,
  bookDone: false,
}

export const useTts = create<Tts>()(() => ({
  ...IDLE,
  voice: SYSTEM_VOICE,
  speed: 1,
  notice: null,
  miniHidden: false,
}))

export const setMiniHidden = (miniHidden: boolean) => useTts.setState({ miniHidden })

const native = QingjianTts
let provider: SentenceProvider | null = null
let fetching = false
/** A request that failed is retried after this long (the queue may already have run out). */
const RETRY_MS = 3000
let retry: ReturnType<typeof setTimeout> | null = null
let noticeSeq = 0
let saveProgress: ((bookId: string, body: ProgressBody) => void) | null = null
let lastSaved = { section: -1, at: 0 }

const notify = (key: Notice, extra?: Pick<NoticeState, 'reason' | 'voice'>) =>
  useTts.setState({ notice: { key, seq: ++noticeSeq, ...extra } })

/** Where listening progress is written (the root layout passes the library). */
export function setProgressSink(fn: typeof saveProgress): void {
  saveProgress = fn
}

/** A reader screen offers to split its book into sentences. */
export function registerProvider(p: SentenceProvider): () => void {
  provider = p
  if (useTts.getState().book?.id === p.bookId) void feed()
  return () => {
    if (provider === p) provider = null
  }
}

/** Whether listening is available at all (the native module is linked). */
export const ttsAvailable = (): boolean => !!native

/** The voice to use now: the setting, if it can read on this phone (and the cloud voice, on the server). */
export function currentVoice(): Voice {
  if (native) refreshPacks()
  const { engine } = usePacks.getState()
  return chooseVoice(useSettings.getState().tts.voice, installedPacks(), engine, useCloud.getState().status)
    .voice
}

/** The offline voice the cloud voice falls back to. */
function fallbackVoice(): Voice {
  return offlineVoice(installedPacks(), usePacks.getState().engine)
}

/** What the native player needs for a voice (the cloud voice with its link and fallback). */
const toNative = (v: Voice) => nativeVoice(v, cloudLink(), fallbackVoice())

/**
 * Starts listening to a book from a position: the sentence holding `from`
 * (a selection), else the page on screen. False when the book has no text
 * to read (a PDF) or the player is missing.
 */
export async function startListening(
  book: ListeningBook,
  p: SentenceProvider,
  from?: string | null,
): Promise<boolean> {
  if (!native) {
    notify('unavailable')
    return false
  }
  registerProvider(p)
  const batch = await p.request({ from: from ?? undefined, max: 80 }).catch((e: unknown) => {
    console.warn(`[tts] sentences: ${e instanceof Error ? e.message : String(e)}`)
    return null
  })
  if (!batch || !batch.segments.length) {
    notify('noText')
    return false
  }
  refreshPacks()
  const items = sentencesOf(batch)
  const choice = useSettings.getState().tts.voice
  // The cloud voice: ask the server first (no request without a sync server).
  const cloud = choice === 'cloud' ? await checkCloud() : useCloud.getState().status
  const { voice, unavailable } = chooseVoice(choice, installedPacks(), usePacks.getState().engine, cloud)
  if (unavailable) notify('cloudUnavailable', { reason: unavailable, voice: voice.id })
  const speed = useSettings.getState().tts.speed
  useTts.setState({
    ...IDLE,
    book,
    items,
    voice,
    speed,
    state: 'loading',
    lastDone: batch.done,
  })
  lastSaved = { section: -1, at: 0 }
  clearRetry()
  native.start(
    items.map((s) => s.text),
    0,
    { voice: toNative(voice), speed, title: book.title, chapter: items[0]!.chapter, cover: book.cover },
  )
  void feed()
  return true
}

function clearRetry(): void {
  if (retry) clearTimeout(retry)
  retry = null
}

/**
 * Asks the reading page for more sentences when the queue runs low. Only
 * the page saying there is nothing more ends the book: a request that fails
 * (the page did not answer in time) is asked again shortly, and the player
 * reads on from where it stopped once the sentences come.
 */
async function feed(): Promise<void> {
  const s = useTts.getState()
  const p = provider
  if (fetching || !s.book || !p || p.bookId !== s.book.id) return
  const req = nextRequest(s.items, s.index, s.lastDone, s.bookDone)
  if (!req) return
  fetching = true
  clearRetry()
  let failed = false
  try {
    const batch = await p.request({ section: req.section, after: req.after, max: 120 })
    const now = useTts.getState()
    if (now.book?.id !== s.book.id) return
    if (!batch || !batch.segments.length) {
      useTts.setState({ bookDone: true })
      if (now.state === 'ended') notify('bookEnd')
      return
    }
    const more = sentencesOf(batch)
    useTts.setState({ items: [...now.items, ...more], lastDone: batch.done })
    native?.append(more.map((x) => x.text))
    updateChapterStop()
  } catch (e) {
    console.warn(`[tts] sentences: ${e instanceof Error ? e.message : String(e)}`)
    failed = true
  } finally {
    fetching = false
  }
  if (failed) {
    if (useTts.getState().book?.id === s.book.id) retry = setTimeout(() => void feed(), RETRY_MS)
    return
  }
  // A short section may not be enough: keep going until the queue is comfortable.
  const after = useTts.getState()
  if (after.book && nextRequest(after.items, after.index, after.lastDone, after.bookDone)) void feed()
}

function updateChapterStop(): void {
  const s = useTts.getState()
  if (s.sleep !== 'chapter') return
  native?.setStopAfter(chapterEnd(s.items, s.index, s.lastDone))
}

/** Listening moves the reading position along (PRD: progress follows what was heard). */
function saveHeard(force = false): void {
  const s = useTts.getState()
  const cur = s.items[s.index]
  if (!s.book || !cur || !saveProgress) return
  const now = Date.now()
  if (!force && cur.section === lastSaved.section && now - lastSaved.at < 15_000) return
  lastSaved = { section: cur.section, at: now }
  saveProgress(s.book.id, {
    locator: cur.cfi,
    percent: cur.fraction,
    chapter: cur.chapter,
    deviceId: useSettings.getState().deviceId,
    readSeconds: 0,
    day: localDay(new Date(now)),
    updatedAt: now,
  })
}

// ---- controls ----

export function play(): void {
  const s = useTts.getState()
  if (s.state === 'ended' && s.index >= s.items.length - 1 && s.bookDone) return
  native?.play()
}

export function pause(): void {
  native?.pause()
  saveHeard(true)
}

export function toggle(): void {
  const st = useTts.getState().state
  if (st === 'playing' || st === 'loading') pause()
  else play()
}

export function seek(index: number): void {
  const s = useTts.getState()
  if (index < 0 || index >= s.items.length) return
  native?.seek(index)
}

export const next = () => seek(useTts.getState().index + 1)
export const prev = () => seek(useTts.getState().index - 1)

export function setSpeed(speed: number): void {
  useTts.setState({ speed })
  useSettings.getState().setTts({ speed })
  native?.setSpeed(speed)
}

/** Reads on with another voice (and keeps it as the choice unless `keep` is false). */
export function setVoice(v: Voice, keep = true): void {
  useTts.setState({ voice: v })
  if (keep) useSettings.getState().setTts({ voice: v.id })
  native?.setVoice(toNative(v))
}

/** The voices to choose from now (the cloud voice while the sync server can read). */
export function voices(): Voice[] {
  const { engine } = usePacks.getState()
  return availableVoices(installedPacks(), engine, cloudReady())
}

export function setSleep(choice: SleepChoice): void {
  const at = sleepDeadline(choice, Date.now())
  useTts.setState({ sleep: choice, sleepAt: at })
  native?.setSleep(at)
  native?.setStopAfter(-1)
  updateChapterStop()
}

/** Ends the session (the player's close button, or the notification's). */
/**
 * Reads a sample with a voice (设置 › 听书 › 试听), only while no book is
 * being listened to; false when one is.
 */
export function previewVoice(v: Voice, text: string, title: string): boolean {
  if (!native || useTts.getState().book) return false
  void native.start([text], 0, {
    voice: toNative(v),
    speed: useSettings.getState().tts.speed,
    title,
    chapter: '',
    autoplay: true,
  })
  return true
}

export function stopListening(): void {
  clearRetry()
  saveHeard(true)
  native?.stop()
  useTts.setState({ ...IDLE })
}

// ---- native events ----

if (native) {
  native.addListener('onSentence', ({ index }) => {
    const s = useTts.getState()
    if (!s.book || index < 0 || index >= s.items.length) return
    const chapterChanged = s.items[s.index]?.chapter !== s.items[index]!.chapter
    useTts.setState({ index })
    if (chapterChanged) native.setMeta(s.book.title, s.items[index]!.chapter)
    saveHeard()
    updateChapterStop()
    void feed()
  })
  native.addListener('onState', ({ state }) => {
    if (state === 'idle') {
      if (useTts.getState().book) {
        saveHeard(true)
        useTts.setState({ ...IDLE })
      }
      return
    }
    useTts.setState({ state })
  })
  native.addListener('onQueueEnd', () => {
    const s = useTts.getState()
    // A preview (no book) ends there.
    if (!s.book) {
      void native.stop()
      return
    }
    saveHeard(true)
    if (s.bookDone) notify('bookEnd')
    else void feed()
  })
  native.addListener('onSleep', () => {
    useTts.setState({ sleep: 'off', sleepAt: 0 })
    saveHeard(true)
    notify('sleepDone')
  })
  native.addListener('onError', (e) => {
    if (e.code === 'cloud') {
      // The server could not read: the player carries on with the offline fallback.
      const reason = cloudReason(e.reason)
      console.warn(`[tts] cloud voice: ${reason} (${e.message}); reading offline`)
      cloudFailed(reason)
      const voice = fallbackVoice()
      useTts.setState({ voice })
      notify('cloudFellBack', { reason, voice: voice.id })
      return
    }
    console.warn(`[tts] ${e.code}: ${e.message}${e.fellBack ? ' (now the system voice)' : ''}`)
    if (e.fellBack) {
      useTts.setState({ voice: SYSTEM_VOICE })
      notify('fellBack')
    } else {
      notify('systemVoice')
    }
  })
  // A pack deleted while its voice reads: back to the system voice.
  usePacks.subscribe((p, prev) => {
    if (p.version === prev.version) return
    const s = useTts.getState()
    if (!s.book || !s.voice.pack || installedPacks(p).has(s.voice.pack)) return
    setVoice(SYSTEM_VOICE, false)
  })
}
