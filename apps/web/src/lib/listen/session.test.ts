import type { TTSBatchLike } from '@qingjian/core/tts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CloudVoiceError, type SpeechEngine } from './engines'
import {
  engines,
  next,
  pause,
  play,
  prev,
  setSleep,
  setSpeed,
  startListening,
  stopListening,
  useListen,
  type ListenSource,
} from './session'

/** A book of `sections` sections of `n` sentences each. */
function book(sections: number, n: number) {
  const calls: unknown[] = []
  const spoken: (string | null)[] = []
  const src: ListenSource = {
    async ttsBatch(req) {
      calls.push(req)
      const section = req.section ?? 0
      if (section >= sections) return null
      const after = req.after ?? 0
      const max = req.max ?? 200
      const left = Math.min(max, n - after)
      const b: TTSBatchLike = {
        section,
        after,
        done: after + left >= n,
        chapter: `第${section + 1}章`,
        segments: Array.from({ length: left }, (_, i) => ({
          text: `s${section}-${after + i}`,
          cfi: `cfi-${section}-${after + i}`,
          fraction: (section * n + after + i) / (sections * n),
        })),
      }
      return b
    },
    async speak(cfi) {
      spoken.push(cfi)
      return true
    },
  }
  return { src, calls, spoken }
}

/** An engine that "reads" each sentence when finish() is called. */
function fakeEngine() {
  const heard: string[] = []
  let pending: { text: string; resolve(): void; reject(e: Error): void } | null = null
  let rates: number[] = []
  let failNext: Error | null = null
  const e: SpeechEngine = {
    speak: (text, rate) =>
      new Promise<void>((resolve, reject) => {
        rates.push(rate)
        if (failNext) {
          const f = failNext
          failNext = null
          reject(f)
          return
        }
        pending = { text, resolve, reject }
      }),
    setRate: () => false,
    prefetch: () => {},
    stop: () => {
      pending?.resolve()
      pending = null
    },
    dispose: () => e.stop(),
  }
  return {
    e,
    heard,
    get current() {
      return pending?.text ?? null
    },
    get rates() {
      return rates
    },
    resetRates: () => (rates = []),
    fail: (err: Error) => (failNext = err),
    /** Finishes the sentence being read and lets the session move on. */
    async finish() {
      const p = pending
      pending = null
      if (p) {
        heard.push(p.text)
        p.resolve()
      }
      await flush()
    },
  }
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
}

let sys: ReturnType<typeof fakeEngine>
let cloud: ReturnType<typeof fakeEngine>
const saved: { locator: string }[] = []

beforeEach(() => {
  sys = fakeEngine()
  cloud = fakeEngine()
  saved.length = 0
  engines.system = () => sys.e
  engines.cloud = () => cloud.e
  engines.voices = async () => []
  engines.hasSystem = () => true
})
afterEach(() => {
  stopListening()
  vi.useRealTimers()
})

const start = (src: ListenSource, engine: 'system' | 'cloud' = 'system') =>
  startListening(src, {
    bookId: 'b1',
    lang: 'zh',
    engine,
    speed: 1,
    onProgress: (p) => saved.push(p),
  })

describe('listening session', () => {
  it('starts at the sentence holding a selection (朗读 in the selection toolbar)', async () => {
    const { src, calls, spoken } = book(1, 6)
    const from = vi.fn(src.ttsBatch)
    const sel: ListenSource = {
      ...src,
      ttsBatch: (req) => from(req.from ? { ...req, after: 3 } : req),
    }
    expect(
      await startListening(sel, { bookId: 'b1', lang: 'zh', engine: 'system', speed: 1, from: 'cfi-0-3' }),
    ).toBe(true)
    await flush()
    expect(from.mock.calls[0]![0]).toMatchObject({ from: 'cfi-0-3' })
    expect(sys.current).toBe('s0-3')
    expect(spoken.at(-1)).toBe('cfi-0-3')
    expect(calls.length).toBeGreaterThan(0)
  })

  it('reads sentence after sentence, highlighting each, across sections', async () => {
    const { src, spoken } = book(2, 3)
    expect(await start(src)).toBe(true)
    await flush()
    expect(useListen.getState().status).toBe('playing')
    expect(sys.current).toBe('s0-0')
    expect(spoken.at(-1)).toBe('cfi-0-0')
    for (let i = 0; i < 6; i++) await sys.finish()
    expect(sys.heard).toEqual(['s0-0', 's0-1', 's0-2', 's1-0', 's1-1', 's1-2'])
    expect(spoken).toContain('cfi-1-2')
    const s = useListen.getState()
    expect(s.status).toBe('ended')
    expect(s.notice?.key).toBe('bookEnd')
    // Progress follows what was heard: the first sentence, each new section, the end.
    expect(saved.map((p) => p.locator)).toEqual(['cfi-0-0', 'cfi-1-0', 'cfi-1-2'])
  })

  it('turns the page in the middle of a sentence that runs onto the next page', async () => {
    const { src, spoken } = book(1, 3)
    const paged: ListenSource = {
      ...src,
      // s0-1 starts at the bottom of the page and ends on the next one.
      pageBreak: (cfi) =>
        cfi === 'cfi-0-1'
          ? [
              { text: 's0-1a', cfi: 'cfi-0-1' },
              { text: 's0-1b', cfi: 'cfi-0-1b' },
            ]
          : null,
    }
    await start(paged)
    await flush()
    await sys.finish()
    expect(sys.current).toBe('s0-1a')
    expect(spoken.at(-1)).toBe('cfi-0-1')
    await sys.finish()
    // The voice reached the next page: it turns there and reads on.
    expect(sys.current).toBe('s0-1b')
    expect(spoken.at(-1)).toBe('cfi-0-1b')
    expect(useListen.getState().index).toBe(1)
    await sys.finish()
    expect(sys.current).toBe('s0-2')
    expect(sys.heard).toEqual(['s0-0', 's0-1a', 's0-1b'])
    // Progress keeps the sentence's own position.
    pause()
    expect(saved.at(-1)?.locator).toBe('cfi-0-2')
  })

  it('stops a cut sentence where it is when paused', async () => {
    const { src } = book(1, 2)
    const paged: ListenSource = {
      ...src,
      pageBreak: () => [
        { text: 'a', cfi: 'x' },
        { text: 'b', cfi: 'y' },
      ],
    }
    await start(paged)
    await flush()
    expect(sys.current).toBe('a')
    pause()
    await flush()
    expect(sys.current).toBe(null)
    expect(sys.heard).toEqual([])
  })

  it('pauses, plays on from the same sentence, and skips both ways', async () => {
    const { src } = book(1, 5)
    await start(src)
    await flush()
    await sys.finish()
    pause()
    expect(useListen.getState().status).toBe('paused')
    expect(saved.at(-1)?.locator).toBe('cfi-0-1')
    play()
    await flush()
    expect(sys.current).toBe('s0-1')
    next()
    await flush()
    expect(sys.current).toBe('s0-2')
    prev()
    prev()
    await flush()
    expect(sys.current).toBe('s0-0')
    prev() // nothing before the first
    await flush()
    expect(useListen.getState().index).toBe(0)
  })

  it('starts the sentence again at a new speed (system voices cannot change mid-way)', async () => {
    const { src } = book(1, 3)
    await start(src)
    await flush()
    sys.resetRates()
    setSpeed(1.5)
    await flush()
    expect(sys.current).toBe('s0-0')
    expect(sys.rates).toEqual([1.5])
  })

  it('stops at the end of the chapter with 本章结束', async () => {
    const { src } = book(2, 2)
    await start(src)
    await flush()
    setSleep('chapter')
    await sys.finish()
    await sys.finish()
    const s = useListen.getState()
    expect(s.status).toBe('paused')
    expect(s.index).toBe(2) // ready at the next chapter
    expect(s.sleep).toBe('off')
    expect(s.notice?.key).toBe('sleepDone')
  })

  it('pauses when a minutes timer runs out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { src } = book(1, 50)
    const started = start(src)
    await vi.advanceTimersByTimeAsync(10)
    await started
    setSleep(15)
    expect(useListen.getState().sleepAt).toBeGreaterThan(Date.now())
    await vi.advanceTimersByTimeAsync(15 * 60_000)
    expect(useListen.getState().status).toBe('paused')
    expect(useListen.getState().notice?.key).toBe('sleepDone')
  })

  it('falls back to the system voice when the cloud voice fails', async () => {
    const { src } = book(1, 3)
    cloud.fail(new CloudVoiceError('key', 'Incorrect API key'))
    await start(src, 'cloud')
    await flush()
    const s = useListen.getState()
    expect(s.engine).toBe('system')
    expect(s.notice).toMatchObject({ key: 'cloudFailed', kind: 'key', message: 'Incorrect API key' })
    expect(sys.current).toBe('s0-0')
  })

  it('tells when there is nothing to read or no voice', async () => {
    const { src } = book(0, 0)
    expect(await start(src)).toBe(false)
    expect(useListen.getState().notice?.key).toBe('noText')
    engines.hasSystem = () => false
    expect(await start(book(1, 1).src)).toBe(false)
    expect(useListen.getState().notice?.key).toBe('noSpeech')
  })

  it('clears the highlight when listening stops', async () => {
    const { src, spoken } = book(1, 3)
    await start(src)
    await flush()
    stopListening()
    await flush()
    expect(spoken.at(-1)).toBeNull()
    expect(useListen.getState().status).toBe('idle')
  })
})
