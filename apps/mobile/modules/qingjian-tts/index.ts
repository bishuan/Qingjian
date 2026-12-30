/**
 * 听书 native module (Android, android/src/main/java/…/tts): the built-in
 * offline TTS engine (sherpa-onnx) with the system voice as fallback, the
 * optional cloud voice through the sync server (Cloud.kt), a
 * playback queue of sentences with prefetch, a media session and foreground
 * service for background / lock-screen playback, and voice-pack downloads.
 * Null where the module is not linked (unit tests, other platforms).
 */
import { requireOptionalNativeModule, type EventSubscription } from 'expo'

/** A voice of an installed pack (the built-in engine). */
export interface SherpaNativeVoice {
  engine: 'sherpa'
  /** Pack id (its folder under files/tts). */
  pack: string
  kind: 'vits' | 'kokoro' | 'matcha'
  /** Files relative to the pack; lists are comma-separated. */
  model: string
  tokens: string
  lexicon: string
  voices?: string
  /** Matcha: the vocoder file. */
  vocoder?: string
  ruleFsts: string
  /** Speaker id in a multi-speaker model. */
  sid: number
}

/** An offline voice: the system voice, or a voice of an installed pack. */
export type OfflineNativeVoice = { engine: 'system' } | SherpaNativeVoice

/**
 * The cloud voice of the sync server (POST {server}/api/tts/speak with the
 * sync login's token; the AI key stays on the server). It falls back to an
 * offline voice whenever the server cannot read.
 */
export interface CloudNativeVoice {
  engine: 'cloud'
  /** Sync server base URL. */
  server: string
  /** The sync login's bearer token. */
  token: string
  /** Changes when the server's speech settings do (their updatedAt): part of the App's audio cache key. */
  tag: string
  fallback: OfflineNativeVoice
}

/** A voice for the native player. */
export type NativeVoice = OfflineNativeVoice | CloudNativeVoice

export type PlayerState = 'idle' | 'loading' | 'playing' | 'paused' | 'ended'

export interface StartOptions {
  voice: NativeVoice
  speed: number
  /** Book title and chapter for the notification / lock screen. */
  title: string
  chapter: string
  /** file:// URI of the cover image, if any. */
  cover?: string | null
  autoplay?: boolean
}

/** A file to download from the first of `urls` that serves it. */
export interface PackFile {
  name: string
  urls: string[]
  sha256: string
  size: number
}

export interface PackSpec {
  id: string
  /** Tried in turn: Qingjian's mirror, then upstream (or the address set in settings). */
  urls: string[]
  sha256: string
  size: number
  /** Archive paths (below its top folder) not unpacked. */
  skip: string[]
  /** Single files placed next to the unpacked ones (a Matcha vocoder). */
  extras?: PackFile[]
}

export interface PackStatus {
  installed: boolean
  /** Bytes on disk once installed. */
  bytes: number
  /** Bytes of an unfinished download, kept for the retry. */
  partial: number
  downloading: boolean
  dir: string
}

export type DownloadEvent =
  | { id: string; phase: 'download' | 'verify' | 'extract'; received: number; total: number }
  | { id: string; phase: 'done'; bytes: number }
  | { id: string; phase: 'error'; message: string }
  | { id: string; phase: 'cancelled' }

export interface TtsEvents {
  onSentence: (e: { index: number }) => void
  onState: (e: { state: PlayerState; index: number }) => void
  /**
   * `fellBack`: the player carries on with another voice (the system voice
   * after the built-in engine failed; the cloud voice's offline fallback,
   * with `reason`, after the server could not read).
   */
  onError: (e: {
    code: 'engine' | 'system' | 'cloud'
    reason?: string
    message: string
    fellBack: boolean
  }) => void
  onQueueEnd: (e: { count: number }) => void
  onSleep: (e: { reason: 'timer' | 'chapter' }) => void
  onDownload: (e: DownloadEvent) => void
}

export interface QingjianTtsModule {
  engineAvailable(): boolean
  // The player's commands run in order off the JS thread (AsyncFunction)
  // and never reject; nothing needs to wait for them.
  start(items: string[], index: number, options: StartOptions): Promise<void>
  append(items: string[]): Promise<void>
  play(): Promise<void>
  pause(): Promise<void>
  seek(index: number): Promise<void>
  stop(): Promise<void>
  setSpeed(speed: number): Promise<void>
  setVoice(voice: NativeVoice): Promise<void>
  setMeta(title: string, chapter: string): Promise<void>
  /** Pause after this sentence (本章结束); -1 turns it off. */
  setStopAfter(index: number): Promise<void>
  /** Pause at this time (epoch ms) at the next sentence break; 0 turns it off. */
  setSleep(at: number): Promise<void>
  status(): {
    active: boolean
    playing: boolean
    state: PlayerState
    index: number
    count: number
    speed: number
  }
  packStatus(id: string): PackStatus
  downloadPack(spec: PackSpec): void
  cancelDownload(id: string): void
  deletePack(id: string): void
  addListener<K extends keyof TtsEvents>(event: K, listener: TtsEvents[K]): EventSubscription
}

export const QingjianTts = requireOptionalNativeModule<QingjianTtsModule>('QingjianTts')
