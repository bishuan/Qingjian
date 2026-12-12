/**
 * Web 听书 in the system's media controls (Media Session API): the lock
 * screen, the notification shade on Android, the media hub in Chrome / Edge,
 * media keys and headset buttons. It shows the chapter as the title, the
 * book and its cover, and offers play / pause / 上一句 / 下一句. Browsers
 * without the API (older Safari, Firefox before 82, WebViews) are skipped
 * without a word: listening works the same without it.
 *
 * Browsers show the controls only while the page plays audio, so they appear
 * for the cloud voice (an <audio> element) everywhere, and for the system
 * voice where the browser treats speech as media.
 */
import { next, pause, play, prev, useListen } from './session'

/** The book being listened to. */
export interface MediaBook {
  title: string
  author?: string
  /** Absolute URL of the cover image, if the book has one. */
  cover?: string | null
}

type Action = 'play' | 'pause' | 'previoustrack' | 'nexttrack'

/** navigator.mediaSession, as far as listening uses it (injectable for tests). */
export interface MediaSessionLike {
  metadata: unknown
  playbackState: 'none' | 'paused' | 'playing'
  setActionHandler(action: Action, handler: (() => void) | null): void
}

type MetadataCtor = new (init: {
  title: string
  artist?: string
  album?: string
  artwork?: { src: string; sizes?: string; type?: string }[]
}) => unknown

export interface MediaEnv {
  session: MediaSessionLike
  Metadata: MetadataCtor
}

/** The browser's Media Session API, or null where there is none. */
export function browserMedia(): MediaEnv | null {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return null
  const Metadata = (globalThis as { MediaMetadata?: MetadataCtor }).MediaMetadata
  if (typeof Metadata !== 'function') return null
  return { session: navigator.mediaSession as unknown as MediaSessionLike, Metadata }
}

const ACTIONS: [Action, () => void][] = [
  ['play', play],
  ['pause', pause],
  ['previoustrack', prev],
  ['nexttrack', next],
]

function setHandlers(env: MediaEnv, on: boolean): void {
  for (const [action, fn] of ACTIONS) {
    try {
      env.session.setActionHandler(action, on ? fn : null)
    } catch {
      // This browser does not know the action: skip it.
    }
  }
}

/**
 * Keeps the media session in step with the listening session until the
 * returned function is called (the player closes). Does nothing without
 * the API.
 */
export function bindMediaSession(book: MediaBook, env: MediaEnv | null = browserMedia()): () => void {
  if (!env) return () => {}
  let lastKey = ''
  const update = () => {
    const s = useListen.getState()
    const playing = s.status === 'playing' || s.status === 'loading'
    try {
      env.session.playbackState = s.status === 'idle' ? 'none' : playing ? 'playing' : 'paused'
    } catch {
      // Read-only in some browsers.
    }
    const chapter = s.items[s.index]?.chapter || book.title
    const key = `${chapter}\n${book.title}\n${book.cover ?? ''}`
    if (key === lastKey) return
    lastKey = key
    try {
      env.session.metadata = new env.Metadata({
        title: chapter,
        artist: book.author ?? '',
        album: book.title,
        artwork: book.cover ? [{ src: book.cover, sizes: '512x768' }] : [],
      })
    } catch {
      // A cover URL the browser refuses: leave the metadata as it was.
    }
  }
  setHandlers(env, true)
  update()
  const unsub = useListen.subscribe(update)
  return () => {
    unsub()
    setHandlers(env, false)
    try {
      env.session.metadata = null
      env.session.playbackState = 'none'
    } catch {
      // ignore
    }
  }
}
