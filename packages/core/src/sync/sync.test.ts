import { describe, expect, it, vi } from 'vitest'
import type { FetchLike, StreamResponse } from '../ai/stream'
import { connectSyncEvents, type SyncEvent, type SyncStreamState } from './events'
import { Hlc, MAX_DRIFT_MS } from './hlc'
import { conflictCopyId, decidePull, type LocalVersion, mergeAnnotationPull, mergeGroupPull } from './merge'
import { createSyncScheduler } from './scheduler'

describe('Hlc', () => {
  it('never goes backwards and orders after remote timestamps', () => {
    let wall = 1000
    const c = new Hlc(() => wall)
    expect([c.now(), c.now(), c.now()]).toEqual([1000, 1001, 1002])
    wall = 500 // clock stepped back
    expect(c.now()).toBe(1003)
    c.observe(5000)
    expect(c.now()).toBe(5001)
    c.observe(wall + MAX_DRIFT_MS + 1 + 10_000) // a far-future device is not followed
    expect(c.now()).toBe(5002)
  })
})

describe('decidePull', () => {
  const local = (p: Partial<LocalVersion>): LocalVersion => ({
    updatedAt: 10,
    deletedAt: null,
    syncedAt: 10,
    ...p,
  })
  const cases: [
    string,
    LocalVersion | null,
    { updatedAt: number; deleted: boolean; body?: string },
    string,
    boolean,
  ][] = [
    ['new record', null, { updatedAt: 20, deleted: false }, 'apply', false],
    ['tombstone of unknown record', null, { updatedAt: 20, deleted: true }, 'skip', false],
    ['echo of our own push', local({}), { updatedAt: 10, deleted: false }, 'skip', false],
    ['clean local, newer remote', local({}), { updatedAt: 20, deleted: false }, 'apply', false],
    ['clean local, remote delete', local({}), { updatedAt: 20, deleted: true }, 'apply', false],
    [
      'dirty local newer than remote',
      local({ updatedAt: 30 }),
      { updatedAt: 20, deleted: false },
      'keep',
      false,
    ],
    [
      'both edited text, remote newer: keep local text as copy',
      local({ updatedAt: 30, body: 'phone' }),
      { updatedAt: 40, deleted: false, body: 'web' },
      'apply',
      true,
    ],
    [
      'both edited, same text: no copy',
      local({ updatedAt: 30, body: 'same' }),
      { updatedAt: 40, deleted: false, body: 'same' },
      'apply',
      false,
    ],
    [
      'local edit after remote delete survives',
      local({ updatedAt: 30 }),
      { updatedAt: 20, deleted: true },
      'keep',
      false,
    ],
    [
      'remote delete after local edit wins',
      local({ updatedAt: 30 }),
      { updatedAt: 40, deleted: true },
      'apply',
      false,
    ],
    [
      'local delete after remote edit wins',
      local({ updatedAt: 30, deletedAt: 30 }),
      { updatedAt: 20, deleted: false },
      'keep',
      false,
    ],
    [
      'remote edit after local delete revives',
      local({ updatedAt: 30, deletedAt: 30 }),
      { updatedAt: 40, deleted: false },
      'apply',
      false,
    ],
  ]
  for (const [name, l, r, action, copy] of cases)
    it(name, () => {
      expect(decidePull(l, r)).toEqual({ action, copyLocal: copy })
    })

  it('conflict copy ids are stable per version and UUID-shaped', () => {
    const a = conflictCopyId('x', 1)
    expect(a).toBe(conflictCopyId('x', 1))
    expect(a).not.toBe(conflictCopyId('x', 2))
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})

describe('createSyncScheduler', () => {
  it('debounces, runs one at a time and runs once more after a request made while running', async () => {
    vi.useFakeTimers()
    let release: () => void = () => {}
    const run = vi.fn(() => new Promise<void>((r) => (release = r)))
    const s = createSyncScheduler(run, {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      now: () => Date.now(),
    })
    s.request(1000)
    s.request(1000)
    s.request(500) // earlier wins
    await vi.advanceTimersByTimeAsync(499)
    expect(run).toHaveBeenCalledTimes(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(run).toHaveBeenCalledTimes(1)
    s.request(0)
    s.request(0)
    await vi.advanceTimersByTimeAsync(100)
    expect(run).toHaveBeenCalledTimes(1) // still running
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(run).toHaveBeenCalledTimes(2) // exactly one more
    release()
    await vi.advanceTimersByTimeAsync(1000)
    expect(run).toHaveBeenCalledTimes(2)
    s.request(100)
    s.cancel()
    await vi.advanceTimersByTimeAsync(200)
    expect(run).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})

/** A fake streaming response the test feeds chunk by chunk. */
function streamResponse(status = 200) {
  const queue: string[] = []
  let wake: (() => void) | null = null
  let ended = false
  let failed: Error | null = null
  const res: StreamResponse = {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'text/event-stream' },
    text: async () => '',
    body: {
      getReader: () => ({
        async read() {
          for (;;) {
            if (queue.length) return { done: false, value: queue.shift()! }
            if (failed) throw failed
            if (ended) return { done: true }
            await new Promise<void>((r) => (wake = r))
          }
        },
      }),
    },
  }
  const poke = () => {
    const w = wake
    wake = null
    w?.()
  }
  return {
    res,
    send: (s: string) => (queue.push(s), poke()),
    end: () => ((ended = true), poke()),
    fail: (e: Error) => ((failed = e), poke()),
  }
}

describe('connectSyncEvents', () => {
  it('reports events, reconnects with Last-Event-ID and stops on 401', async () => {
    vi.useFakeTimers()
    const streams = [streamResponse(), streamResponse(), streamResponse(401)]
    const calls: Record<string, string>[] = []
    const fetch: FetchLike = async (_url, init) => {
      calls.push(init.headers)
      return streams[calls.length - 1]!.res
    }
    const events: SyncEvent[] = []
    const states: SyncStreamState[] = []
    const h = connectSyncEvents({
      server: 'http://s',
      headers: { Authorization: 'Bearer t' },
      fetch,
      onEvent: (e) => events.push(e),
      onState: (s) => states.push(s),
      random: () => 0,
    })
    await vi.advanceTimersByTimeAsync(0)
    streams[0]!.send('retry: 3000\n\nid: 5\nevent: hello\ndata: {"cursor":5}\n\n: ping\n\n')
    streams[0]!.send('id: 7\nevent: changed\ndata: {"cursor":7}\n\n')
    await vi.advanceTimersByTimeAsync(0)
    expect(events).toEqual([
      { type: 'hello', cursor: 5 },
      { type: 'changed', cursor: 7 },
    ])
    expect(calls[0]!.Authorization).toBe('Bearer t')
    expect(calls[0]!['Last-Event-ID']).toBeUndefined()

    streams[0]!.fail(new TypeError('Network request failed')) // the connection drops
    await vi.advanceTimersByTimeAsync(600) // back-off (≥ 500 ms with random 0)
    expect(calls.length).toBe(2)
    expect(calls[1]!['Last-Event-ID']).toBe('7')
    streams[1]!.send('id: 9\nevent: changed\ndata: {"cursor":9}\n\n')
    await vi.advanceTimersByTimeAsync(0)
    expect(events.at(-1)).toEqual({ type: 'changed', cursor: 9 })
    expect(h.lastId).toBe('9')

    streams[1]!.end() // the server closed it (restart): reconnect, now signed out
    await vi.advanceTimersByTimeAsync(600)
    expect(calls.length).toBe(3)
    expect(states.at(-1)).toBe('unauthorized')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(calls.length).toBe(3) // no retry after 401
    h.close()
    vi.useRealTimers()
  })
})

describe('mergeAnnotationPull', () => {
  it('keeps a local colour and the remote text', () => {
    const m = mergeAnnotationPull(
      { body: '原文', color: 'rose', textAt: 1000, colorAt: 2000, syncedAt: 1000 },
      { body: '网页改的', color: 'teal', textAt: 3000, colorAt: 1000 },
    )
    expect(m).toEqual({ text: 'remote', color: 'local', copy: null, remoteOnly: false })
  })
  it('copies the older text when both sides changed it', () => {
    const m = mergeAnnotationPull(
      { body: '手机改的', color: 'teal', textAt: 2000, colorAt: 1000, syncedAt: 1000 },
      { body: '网页改的', color: 'teal', textAt: 3000, colorAt: 1000 },
    )
    expect(m).toEqual({ text: 'remote', color: 'remote', copy: 'local', remoteOnly: true })
    const n = mergeAnnotationPull(
      { body: '手机改的', color: 'teal', textAt: 4000, colorAt: 1000, syncedAt: 1000 },
      { body: '网页改的', color: 'blue', textAt: 3000, colorAt: 3000 },
    )
    expect(n).toEqual({ text: 'local', color: 'remote', copy: 'remote', remoteOnly: false })
  })
  it('is the remote record when nothing local is newer', () => {
    const m = mergeAnnotationPull(
      { body: 'a', color: 'teal', textAt: 1000, colorAt: 1000, syncedAt: 1000 },
      { body: 'b', color: 'blue', textAt: 2000, colorAt: 2000 },
    )
    expect(m.remoteOnly).toBe(true)
    expect(m.copy).toBeNull()
  })
})

describe('mergeGroupPull', () => {
  it('keeps a local rename and a remote reorder', () => {
    const m = mergeGroupPull(
      { name: '正在读', position: 1, nameAt: 3000, positionAt: 1000 },
      { name: '在读', position: 7, nameAt: 1000, positionAt: 2000 },
    )
    expect(m).toEqual({ name: '正在读', nameAt: 3000, position: 7, positionAt: 2000, remoteOnly: false })
  })
  it('keeps a local reorder and a remote rename', () => {
    const m = mergeGroupPull(
      { name: '在读', position: 4, nameAt: 1000, positionAt: 3000 },
      { name: '读完', position: 1, nameAt: 2000, positionAt: 1000 },
    )
    expect(m).toEqual({ name: '读完', nameAt: 2000, position: 4, positionAt: 3000, remoteOnly: false })
  })
  it('is the remote record when nothing local is newer (a tie goes to the server)', () => {
    const m = mergeGroupPull(
      { name: 'a', position: 1, nameAt: 2000, positionAt: 1000 },
      { name: 'b', position: 2, nameAt: 2000, positionAt: 2000 },
    )
    expect(m).toMatchObject({ name: 'b', position: 2, remoteOnly: true })
  })
})
