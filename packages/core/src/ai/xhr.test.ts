import { describe, expect, it } from 'vitest'
import { fallbackFetch, streamChatCompletion, xhrFetch, type FetchLike, type XhrLike } from './stream'

const tick = () => new Promise((r) => setTimeout(r, 0))

/**
 * A scripted XMLHttpRequest: the test decides when the headers arrive, when
 * each piece of the body arrives and when it ends, the way React Native fires
 * readystatechange / progress while a response streams in.
 */
class FakeXhr implements XhrLike {
  static last: FakeXhr | null = null
  readyState = 0
  status = 0
  responseText = ''
  method = ''
  url = ''
  sent: string | undefined
  headers: Record<string, string> = {}
  responseHeaders = ''
  aborted = false
  onreadystatechange: (() => void) | null = null
  onprogress: (() => void) | null = null
  onerror: (() => void) | null = null
  ontimeout: (() => void) | null = null
  constructor() {
    FakeXhr.last = this
  }
  open(method: string, url: string) {
    this.method = method
    this.url = url
    this.readyState = 1
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }
  getAllResponseHeaders() {
    return this.responseHeaders
  }
  send(body?: string) {
    this.sent = body
  }
  abort() {
    this.aborted = true
  }
  // ---- driven by the test ----
  head(status: number, type: string) {
    this.status = status
    this.responseHeaders = `Content-Type: ${type}\r\nX-Other: 1\r\n`
    this.readyState = 2
    this.onreadystatechange?.()
  }
  chunk(text: string) {
    this.responseText += text
    this.readyState = 3
    this.onreadystatechange?.()
    this.onprogress?.()
  }
  end() {
    this.readyState = 4
    this.onreadystatechange?.()
  }
  networkError() {
    this.status = 0
    this.readyState = 4
    this.onreadystatechange?.()
    this.onerror?.()
  }
}

const Xhr = FakeXhr as unknown as new () => XhrLike
const base = {
  baseUrl: 'http://fake/v1',
  apiKey: 'sk-1',
  model: 'm',
  messages: [{ role: 'user' as const, content: 'q' }],
}
const chat = (t: string) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`
const resp = (type: string, o: object = {}) => `event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`

describe('xhrFetch (Android fallback when expo/fetch cannot stream)', () => {
  it('streams chat completions piece by piece, before the response ends', async () => {
    const got: string[] = []
    const done = streamChatCompletion({ ...base, fetch: xhrFetch(Xhr), onDelta: (d) => got.push(d) })
    await tick()
    const x = FakeXhr.last!
    expect(x.method).toBe('POST')
    expect(x.url).toBe('http://fake/v1/chat/completions')
    expect(x.headers.Authorization).toBe('Bearer sk-1')
    expect(JSON.parse(x.sent!)).toMatchObject({ model: 'm', stream: true })
    x.head(200, 'text/event-stream; charset=utf-8')
    x.chunk(chat('AI 讲解'))
    await tick()
    // The first piece is on screen while the rest is still on its way.
    expect(got).toEqual(['AI 讲解'])
    x.chunk(chat(' 20261211') + 'data: {"choices":[{"delta":{"content":"，完"')
    await tick()
    expect(got).toEqual(['AI 讲解', ' 20261211'])
    x.chunk('}}]}\n\ndata: [DONE]\n\n')
    x.end()
    expect(await done).toBe('AI 讲解 20261211，完')
    expect(got).toEqual(['AI 讲解', ' 20261211', '，完'])
  })

  it('streams the Responses API the same way', async () => {
    const got: string[] = []
    const done = streamChatCompletion({
      ...base,
      api: 'responses',
      fetch: xhrFetch(Xhr),
      onDelta: (d) => got.push(d),
    })
    await tick()
    const x = FakeXhr.last!
    expect(x.url).toBe('http://fake/v1/responses')
    x.head(200, 'text/event-stream')
    x.chunk(resp('response.created') + resp('response.output_text.delta', { delta: '第一段' }))
    await tick()
    expect(got).toEqual(['第一段'])
    x.chunk(resp('response.output_text.delta', { delta: '，第二段' }) + resp('response.completed'))
    x.end()
    expect(await done).toBe('第一段，第二段')
  })

  it('reads a whole (non-streamed) answer and HTTP errors', async () => {
    const whole = streamChatCompletion({ ...base, fetch: xhrFetch(Xhr) })
    await tick()
    let x = FakeXhr.last!
    x.head(200, 'application/json')
    x.chunk('{"choices":[{"message":{"content":"整段"}}]}')
    x.end()
    expect(await whole).toBe('整段')

    const bad = streamChatCompletion({ ...base, fetch: xhrFetch(Xhr) })
    await tick()
    x = FakeXhr.last!
    x.head(401, 'application/json')
    x.chunk('{"error":{"message":"bad key"}}')
    x.end()
    await expect(bad).rejects.toMatchObject({ kind: 'key', message: 'bad key' })
  })

  it('reports a network failure before and during the answer', async () => {
    const before = streamChatCompletion({ ...base, fetch: xhrFetch(Xhr) })
    await tick()
    FakeXhr.last!.networkError()
    await expect(before).rejects.toMatchObject({ kind: 'network' })

    const during = streamChatCompletion({ ...base, fetch: xhrFetch(Xhr) })
    await tick()
    const x = FakeXhr.last!
    x.head(200, 'text/event-stream')
    x.chunk(chat('半'))
    await tick()
    x.networkError()
    await expect(during).rejects.toMatchObject({ kind: 'network' })
  })

  it('aborts the request', async () => {
    const ac = new AbortController()
    const p = streamChatCompletion({ ...base, fetch: xhrFetch(Xhr), signal: ac.signal })
    await tick()
    const x = FakeXhr.last!
    x.head(200, 'text/event-stream')
    x.chunk(chat('半'))
    await tick()
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(x.aborted).toBe(true)
  })
})

describe('fallbackFetch', () => {
  const ok =
    (tag: string, calls: string[]): FetchLike =>
    async () => {
      calls.push(tag)
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => `{"choices":[{"message":{"content":"${tag}"}}]}`,
      }
    }
  it('uses the next transport when one is missing or fails before answering, and keeps using it', async () => {
    const calls: string[] = []
    const broken: FetchLike = () => {
      calls.push('expo')
      throw new Error('Cannot find native module ExpoFetchModule')
    }
    const f = fallbackFetch(null, broken, ok('xhr', calls))
    expect(await streamChatCompletion({ ...base, fetch: f })).toBe('xhr')
    expect(await streamChatCompletion({ ...base, fetch: f })).toBe('xhr')
    expect(calls).toEqual(['expo', 'xhr', 'xhr'])
  })
  it('never retries an abort, and reports the last failure', async () => {
    const calls: string[] = []
    const ac = new AbortController()
    ac.abort()
    const abort: FetchLike = async () => {
      calls.push('a')
      throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    }
    await expect(
      streamChatCompletion({ ...base, fetch: fallbackFetch(abort, ok('b', calls)), signal: ac.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toEqual(['a'])
    const down: FetchLike = async () => {
      throw new TypeError('Network request failed')
    }
    await expect(streamChatCompletion({ ...base, fetch: fallbackFetch(down, down) })).rejects.toMatchObject({
      kind: 'network',
    })
  })
})
