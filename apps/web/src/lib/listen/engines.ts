/**
 * The two ways the Web player reads a sentence aloud: the browser's own
 * voices (Web Speech API, offline on most systems) and the cloud voice the
 * user configured on the Qingjian server (POST /api/tts/speak, cached there).
 * Each speak() resolves when the sentence has been heard, or was stopped.
 */
import { AI_ERROR_KINDS, AiError, type AiErrorKind } from '@qingjian/core'
import { urls } from '@qingjian/api'
import { chunkText, MAX_UTTERANCE, type VoiceLike } from './speech'

export interface SpeechEngine {
  /** Reads text; resolves when done or stopped. Throws when it cannot read. */
  speak(text: string, rate: number): Promise<void>
  /** Changes the speed of what is playing now; false when it takes effect at the next sentence only. */
  setRate(rate: number): boolean
  /** Fetches the audio of sentences about to be read (cloud only). */
  prefetch(texts: readonly string[]): void
  /** Stops what is being read (speak() resolves). */
  stop(): void
  dispose(): void
}

/** Whether this browser can read aloud with its own voices. */
export const hasWebSpeech = (): boolean =>
  typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

/** The browser's voices via Web Speech (speechSynthesis). */
export class WebSpeechEngine implements SpeechEngine {
  #synth = window.speechSynthesis
  #voice: SpeechSynthesisVoice | null
  #lang: string
  #run = 0
  // Chrome drops the end event of an utterance that was garbage collected.
  #alive = new Set<SpeechSynthesisUtterance>()
  #keepAlive: ReturnType<typeof setInterval> | undefined
  #finish: (() => void) | null = null

  constructor(voice: VoiceLike | null, lang: string) {
    this.#voice = (voice as SpeechSynthesisVoice | null) ?? null
    this.#lang = voice?.lang ?? lang
  }

  async speak(text: string, rate: number): Promise<void> {
    const run = ++this.#run
    this.#synth.cancel()
    // Network voices in Chrome stop after ~15 s: shorter pieces, and a nudge
    // (pause/resume) every 10 s while one plays.
    const pieces = chunkText(
      text,
      this.#voice && !this.#voice.localService ? MAX_UTTERANCE / 2 : MAX_UTTERANCE,
    )
    if (this.#voice && !this.#voice.localService) {
      clearInterval(this.#keepAlive)
      this.#keepAlive = setInterval(() => {
        if (this.#synth.speaking && !this.#synth.paused) {
          this.#synth.pause()
          this.#synth.resume()
        }
      }, 10_000)
    }
    try {
      for (const piece of pieces) {
        if (run !== this.#run) return
        await this.#utter(piece, rate)
      }
    } finally {
      if (run === this.#run) clearInterval(this.#keepAlive)
    }
  }

  #utter(text: string, rate: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const u = new SpeechSynthesisUtterance(text)
      u.lang = this.#lang
      if (this.#voice) u.voice = this.#voice
      u.rate = rate
      this.#alive.add(u)
      let settled = false
      const done = (err?: Error) => {
        if (settled) return
        settled = true
        this.#alive.delete(u)
        if (this.#finish === finish) this.#finish = null
        if (err) reject(err)
        else resolve()
      }
      const finish = () => done()
      this.#finish = finish
      u.onend = () => done()
      u.onerror = (e) =>
        // interrupted / canceled: stop() or the next sentence; anything else is a failure
        e.error === 'interrupted' || e.error === 'canceled' ? done() : done(new Error(`speech: ${e.error}`))
      this.#synth.speak(u)
    })
  }

  setRate(): boolean {
    return false
  }

  prefetch(): void {}

  stop(): void {
    this.#run++
    clearInterval(this.#keepAlive)
    this.#synth.cancel()
    // Some browsers fire nothing on cancel: settle the pending piece ourselves.
    this.#finish?.()
  }

  dispose(): void {
    this.stop()
    this.#alive.clear()
  }
}

/** The cloud voice failed: why (the AI 助读 reasons) and the service's message. */
export class CloudVoiceError extends AiError {}

/** Reads a failed /api/tts/speak answer (a problem detail whose detail is the reason). */
export async function speakError(res: Response): Promise<CloudVoiceError> {
  let kind: AiErrorKind = res.status === 401 ? 'unknown' : 'server'
  let message = ''
  try {
    const j = (await res.json()) as { detail?: string; errors?: { message?: string }[] }
    if (AI_ERROR_KINDS.includes(j.detail as AiErrorKind)) kind = j.detail as AiErrorKind
    else if (j.detail) message = j.detail
    message = j.errors?.[0]?.message ?? message
  } catch {
    // not JSON
  }
  return new CloudVoiceError(kind, message, res.status)
}

/** Fetches one sentence's audio from the server's speech proxy. */
export async function fetchSpeech(text: string, signal?: AbortSignal): Promise<Blob> {
  let res: Response
  try {
    res = await fetch(urls.ttsSpeak(), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'audio/*' },
      // Speed 1: the player speeds the audio up itself, so one cached clip serves every speed.
      body: JSON.stringify({ text }),
      signal,
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new CloudVoiceError('network', e instanceof Error ? e.message : String(e))
  }
  if (!res.ok) throw await speakError(res)
  return res.blob()
}

/** The cloud voice: audio from /api/tts/speak in one <audio> element. */
export class CloudEngine implements SpeechEngine {
  #audio = new Audio()
  #clips = new Map<string, Promise<string>>()
  #order: string[] = []
  #abort = new AbortController()
  #finish: (() => void) | null = null
  #fetch: typeof fetchSpeech

  constructor(fetcher: typeof fetchSpeech = fetchSpeech) {
    this.#fetch = fetcher
    this.#audio.preload = 'auto'
  }

  /** The object URL of a sentence's audio (fetched once, the last few kept). */
  #clip(text: string): Promise<string> {
    let p = this.#clips.get(text)
    if (!p) {
      p = this.#fetch(text, this.#abort.signal).then((b) => URL.createObjectURL(b))
      // A failed prefetch is retried (and reported) when the sentence comes up.
      p.catch(() => this.#clips.delete(text))
      this.#clips.set(text, p)
      this.#order.push(text)
      while (this.#order.length > 8) {
        const old = this.#order.shift()!
        void this.#clips
          .get(old)
          ?.then((u) => URL.revokeObjectURL(u))
          .catch(() => {})
        this.#clips.delete(old)
      }
    }
    return p
  }

  async speak(text: string, rate: number): Promise<void> {
    this.stop()
    let stopped = false
    const stop = () => (stopped = true)
    this.#finish = stop
    const url = await this.#clip(text)
    if (stopped) return
    const a = this.#audio
    a.src = url
    a.playbackRate = rate
    a.preservesPitch = true
    await new Promise<void>((resolve, reject) => {
      const clean = () => {
        a.onended = null
        a.onerror = null
        if (this.#finish === finish) this.#finish = null
      }
      const finish = () => {
        clean()
        resolve()
      }
      this.#finish = finish
      a.onended = finish
      a.onerror = () => {
        clean()
        reject(new CloudVoiceError('bad_response', a.error?.message ?? 'audio'))
      }
      a.play().catch((e: unknown) => {
        clean()
        if (e instanceof DOMException && e.name === 'AbortError') resolve()
        else reject(new CloudVoiceError('unknown', e instanceof Error ? e.message : String(e)))
      })
    })
  }

  setRate(rate: number): boolean {
    this.#audio.playbackRate = rate
    return true
  }

  prefetch(texts: readonly string[]): void {
    for (const t of texts) void this.#clip(t).catch(() => {})
  }

  stop(): void {
    this.#audio.pause()
    this.#finish?.()
    this.#finish = null
  }

  dispose(): void {
    this.stop()
    this.#abort.abort()
    for (const p of this.#clips.values()) void p.then((u) => URL.revokeObjectURL(u)).catch(() => {})
    this.#clips.clear()
    this.#audio.removeAttribute('src')
  }
}
