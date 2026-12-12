import type { TTSBatchLike } from '@qingjian/core/tts'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SpeechEngine } from './engines'
import { bindMediaSession, browserMedia, type MediaEnv, type MediaSessionLike } from './media'
import { engines, startListening, stopListening, useListen, type ListenSource } from './session'

class Metadata {
  constructor(public init: { title: string; artist?: string; album?: string; artwork?: { src: string }[] }) {}
}

function fakeSession(unsupported: string[] = []) {
  const handlers = new Map<string, (() => void) | null>()
  const session: MediaSessionLike = {
    metadata: null,
    playbackState: 'none',
    setActionHandler(action, handler) {
      if (unsupported.includes(action)) throw new TypeError(`${action} is not supported`)
      handlers.set(action, handler)
    },
  }
  const env: MediaEnv = { session, Metadata: Metadata as unknown as MediaEnv['Metadata'] }
  return { env, session, handlers }
}

const src: ListenSource = {
  async ttsBatch(req) {
    if ((req.section ?? 0) > 0) return null
    const after = req.after ?? 0
    const b: TTSBatchLike = {
      section: 0,
      after,
      done: true,
      chapter: '第一章 故乡',
      segments: Array.from({ length: 4 - after }, (_, i) => ({
        text: `s${after + i}`,
        cfi: `cfi-${after + i}`,
        fraction: (after + i) / 4,
      })),
    }
    return b
  },
  speak: async () => true,
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
}

beforeEach(() => {
  const e: SpeechEngine = {
    speak: () => new Promise<void>(() => {}),
    setRate: () => false,
    prefetch: () => {},
    stop: () => {},
    dispose: () => {},
  }
  engines.system = () => e
  engines.voices = async () => []
  engines.hasSystem = () => true
})
afterEach(() => stopListening())

const book = { title: '呐喊', author: '鲁迅', cover: 'http://localhost/api/books/b1/cover' }

describe('media session', () => {
  it('shows the chapter, the book and its cover, and follows play / pause', async () => {
    const { env, session } = fakeSession()
    await startListening(src, { bookId: 'b1', lang: 'zh', engine: 'system', speed: 1 })
    await flush()
    const unbind = bindMediaSession(book, env)
    const meta = (session.metadata as Metadata).init
    expect(meta).toEqual({
      title: '第一章 故乡',
      artist: '鲁迅',
      album: '呐喊',
      artwork: [{ src: book.cover, sizes: '512x768' }],
    })
    expect(session.playbackState).toBe('playing')
    useListen.setState({ status: 'paused' })
    expect(session.playbackState).toBe('paused')
    unbind()
    expect(session.metadata).toBeNull()
    expect(session.playbackState).toBe('none')
  })

  it('offers play, pause, previous and next sentence, and takes them back when closed', async () => {
    const { env, handlers } = fakeSession()
    await startListening(src, { bookId: 'b1', lang: 'zh', engine: 'system', speed: 1 })
    await flush()
    const unbind = bindMediaSession(book, env)
    expect([...handlers.keys()].sort()).toEqual(['nexttrack', 'pause', 'play', 'previoustrack'])
    handlers.get('nexttrack')!()
    await flush()
    expect(useListen.getState().index).toBe(1)
    handlers.get('previoustrack')!()
    await flush()
    expect(useListen.getState().index).toBe(0)
    handlers.get('pause')!()
    expect(useListen.getState().status).toBe('paused')
    handlers.get('play')!()
    await flush()
    expect(useListen.getState().status).toBe('playing')
    unbind()
    expect([...handlers.values()].every((h) => h === null)).toBe(true)
  })

  it('skips actions the browser does not know, and books without a cover', () => {
    const { env, session, handlers } = fakeSession(['previoustrack', 'nexttrack'])
    const unbind = bindMediaSession({ title: '无封面' }, env)
    expect([...handlers.keys()].sort()).toEqual(['pause', 'play'])
    expect((session.metadata as Metadata).init).toMatchObject({
      title: '无封面',
      album: '无封面',
      artwork: [],
    })
    unbind()
  })

  it('does nothing where the browser has no Media Session API', () => {
    // jsdom has no navigator.mediaSession.
    expect('mediaSession' in navigator).toBe(false)
    expect(browserMedia()).toBeNull()
    const unbind = bindMediaSession(book)
    expect(() => unbind()).not.toThrow()
  })
})
