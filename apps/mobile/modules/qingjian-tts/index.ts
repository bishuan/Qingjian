/**
 * 听书 native module (Android, android/src/main/java/…/tts): the built-in
 * offline TTS engine (sherpa-onnx) with the system voice as fallback, a
 * playback queue of sentences with prefetch, a media session and foreground
 * service for background / lock-screen playback, and voice-pack downloads.
 * Null where the module is not linked (unit tests, other platforms).
 */
import { requireOptionalNativeModule, type EventSubscription } from 'expo'

/** A voice for the native player: the system voice, or a voice of an installed pack. */
export type NativeVoice =
  | { engine: 'system' }
  | {
      engine: 'sherpa'
      /** Pack id (its folder under files/tts). */
      pack: string
      kind: 'vits' | 'kokoro'
      /** Files relative to the pack; lists are comma-separated. */
      model: string
      tokens: string
      lexicon: string
      voices?: string
      ruleFsts: string
      /** Speaker id in a multi-speaker model. */
      sid: number
    }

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

export interface PackSpec {
  id: string
  url: string
  sha256: string
  size: number
  /** Archive paths (below its top folder) not unpacked. */
  skip: string[]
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
  onError: (e: { code: 'engine' | 'system'; message: string; fellBack: boolean }) => void
  onQueueEnd: (e: { count: number }) => void
  onSleep: (e: { reason: 'timer' | 'chapter' }) => void
  onDownload: (e: DownloadEvent) => void
}

export interface QingjianTtsModule {
  engineAvailable(): boolean
  start(items: string[], index: number, options: StartOptions): void
  append(items: string[]): void
  play(): void
  pause(): void
  seek(index: number): void
  stop(): void
  setSpeed(speed: number): void
  setVoice(voice: NativeVoice): void
  setMeta(title: string, chapter: string): void
  /** Pause after this sentence (本章结束); -1 turns it off. */
  setStopAfter(index: number): void
  /** Pause at this time (epoch ms) at the next sentence break; 0 turns it off. */
  setSleep(at: number): void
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
