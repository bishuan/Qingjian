/**
 * Streaming for AI 助读 (F-AI-09), platform-free: a Server-Sent Events
 * decoder, the OpenAI chat-completions and Responses stream formats, the
 * error reasons the
 * UI explains, and a streaming client that takes the platform's fetch (the
 * Android app passes expo/fetch; tests pass a fake).
 */
import type { ChatMessage } from './prompts'

/** One Server-Sent Event. */
export interface SSEEvent {
  event: string
  data: string
}

/**
 * Incremental SSE decoder: push text as it arrives, get whole events back.
 * Handles \n, \r\n and \r line ends, multi-line data, comments and events
 * split across chunks.
 */
export class SSEDecoder {
  // Plain fields (not #private): the Android app's JS engine gets this code
  // untranspiled through the shared package.
  private buf = ''
  private event = ''
  private data: string[] = []

  push(text: string): SSEEvent[] {
    this.buf += text
    const out: SSEEvent[] = []
    for (;;) {
      const m = /\r\n|\n|\r/.exec(this.buf)
      // A lone \r at the very end may be the first half of \r\n.
      if (!m || (m[0] === '\r' && m.index === this.buf.length - 1)) break
      const line = this.buf.slice(0, m.index)
      this.buf = this.buf.slice(m.index + m[0].length)
      this.line(line, out)
    }
    return out
  }

  /** Flushes an event left without its blank line when the stream ended. */
  end(): SSEEvent[] {
    const out: SSEEvent[] = []
    if (this.buf) this.line(this.buf, out)
    this.buf = ''
    this.line('', out)
    return out
  }

  private line(line: string, out: SSEEvent[]) {
    if (line === '') {
      if (this.data.length) out.push({ event: this.event || 'message', data: this.data.join('\n') })
      this.event = ''
      this.data = []
      return
    }
    if (line.startsWith(':')) return
    const i = line.indexOf(':')
    const field = i < 0 ? line : line.slice(0, i)
    let value = i < 0 ? '' : line.slice(i + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'data') this.data.push(value)
    else if (field === 'event') this.event = value
  }
}

/** Why a request failed, as the UI explains it (F-AI-09). */
export type AiErrorKind =
  | 'not_configured'
  | 'key'
  | 'quota'
  | 'rate'
  | 'network'
  | 'timeout'
  | 'model'
  | 'server'
  | 'bad_response'
  | 'unknown'

export const AI_ERROR_KINDS: AiErrorKind[] = [
  'not_configured',
  'key',
  'quota',
  'rate',
  'network',
  'timeout',
  'model',
  'server',
  'bad_response',
  'unknown',
]

export class AiError extends Error {
  constructor(
    readonly kind: AiErrorKind,
    message = '',
    readonly status = 0,
  ) {
    super(message || kind)
    this.name = 'AiError'
  }
}

const QUOTA = /insufficient_quota|quota|billing|balance|credit|余额|额度|欠费/i

/**
 * The reason behind an HTTP error from an OpenAI-compatible endpoint. 429 is
 * a rate limit unless the body says the quota or balance ran out (OpenAI
 * sends insufficient_quota with 429; DeepSeek sends 402).
 */
export function classifyHttpError(status: number, body = ''): AiErrorKind {
  if (status === 401 || status === 403) return 'key'
  if (status === 402) return 'quota'
  if (status === 429) return QUOTA.test(body) ? 'quota' : 'rate'
  if (status === 404) return 'model'
  if (status === 408 || status === 504) return 'timeout'
  if (status >= 500) return 'server'
  if (status === 400 && QUOTA.test(body)) return 'quota'
  if (status === 400 && /model/i.test(body)) return 'model'
  return 'unknown'
}

/** The message inside an OpenAI-style error body, if any (for the details line). */
export function errorDetail(body: string): string {
  try {
    const j = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown }
    const m = typeof j.error === 'string' ? j.error : (j.error?.message ?? j.message)
    if (typeof m === 'string') return m.slice(0, 300)
  } catch {
    // not JSON
  }
  return body.trim().slice(0, 300)
}

/**
 * Text of one chat-completions stream chunk, or null for [DONE]. Also accepts
 * a non-streamed response (some servers ignore stream: true). Throws AiError
 * for an error object sent inside the stream.
 */
export function chatDelta(data: string): string | null {
  if (data.trim() === '[DONE]') return null
  let j: {
    choices?: { delta?: { content?: unknown }; message?: { content?: unknown } }[]
    error?: { message?: string; code?: string; type?: string } | string
  }
  try {
    j = JSON.parse(data) as typeof j
  } catch {
    throw new AiError('bad_response', data.slice(0, 200))
  }
  if (j.error) {
    const e = typeof j.error === 'string' ? { message: j.error } : j.error
    const text = `${e.code ?? ''} ${e.type ?? ''} ${e.message ?? ''}`
    throw new AiError(QUOTA.test(text) ? 'quota' : /rate/i.test(text) ? 'rate' : 'server', e.message ?? '')
  }
  const c = j.choices?.[0]
  const content = c?.delta?.content ?? c?.message?.content
  return typeof content === 'string' ? content : ''
}

/** The model's answer in a whole (non-streamed) chat-completions response. */
export function chatMessage(body: string): string {
  const out = chatDelta(body)
  if (out === null) throw new AiError('bad_response', '[DONE]')
  return out
}

/** Everything after the scheme and before the path: "10.0.2.2:18181". */
const hostOf = (url: string) => url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/)[0] ?? ''

const isLocal = (host: string) => {
  const h = host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '')
  return (
    h === 'localhost' ||
    /^(\d{1,3}\.){3}\d{1,3}$/.test(h) ||
    h.includes(':') ||
    h.endsWith('.local') ||
    h.endsWith('.lan')
  )
}

/**
 * Normalises the base URL a user typed (F-AI-06): trims it, drops a trailing
 * slash or a pasted "/chat/completions" or "/responses", and adds a scheme when there is none
 * (http:// for localhost, IP addresses and .local hosts such as a local
 * Ollama, https:// otherwise). Returns '' when it is not a usable URL.
 */
export function normalizeBaseUrl(input: string): string {
  // Chinese IMEs type full-width forms (１０。０。２。２：１８１８１): fold them to ASCII.
  let s = input.normalize('NFKC').replace(/[。｡]/g, '.').trim()
  if (!s) return ''
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `${isLocal(hostOf(s)) ? 'http' : 'https'}://${s}`
  if (!/^https?:\/\//i.test(s)) return ''
  s = s.replace(/[?#].*$/, '').replace(/\/+$/, '')
  s = s.replace(/\/(chat\/completions|responses)$/i, '').replace(/\/+$/, '')
  return hostOf(s) ? s : ''
}

/** The endpoint for a base URL. */
export const chatCompletionsUrl = (baseUrl: string): string => `${normalizeBaseUrl(baseUrl)}/chat/completions`

/** "••••1234": the only part of a key a client shows (F-AI-06). */
export const maskKey = (last4: string): string => (last4 ? `••••${last4}` : '')

/** The last four characters of a key. */
export const keyLast4 = (key: string): string => key.trim().slice(-4)

/** The minimal Response the streaming client needs (fetch and expo/fetch both fit). */
export interface StreamResponse {
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  text(): Promise<string>
  body?: {
    /** Chunks are bytes (fetch) or already-decoded text (xhrFetch). */
    getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array | string }>; cancel?(): unknown }
  } | null
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<StreamResponse>

/**
 * Reads an SSE response body, calling onEvent for each event. Falls back to
 * reading the whole body when the platform gives no stream.
 */
export async function readSSE(res: StreamResponse, onEvent: (e: SSEEvent) => void): Promise<void> {
  const dec = new SSEDecoder()
  const reader = res.body?.getReader?.()
  if (!reader) {
    for (const e of dec.push(await res.text())) onEvent(e)
  } else {
    const text = utf8Decoder()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (typeof value === 'string') for (const e of dec.push(value)) onEvent(e)
      else if (value) for (const e of dec.push(text.decode(value, { stream: true }))) onEvent(e)
    }
    for (const e of dec.push(text.decode())) onEvent(e)
  }
  for (const e of dec.end()) onEvent(e)
}

/**
 * A streaming UTF-8 decoder: TextDecoder where the platform has one, a small
 * fallback otherwise (characters split across chunks are kept for the next).
 */
export function utf8Decoder(): { decode(bytes?: Uint8Array, opts?: { stream?: boolean }): string } {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder()
  let rest: number[] = []
  return {
    decode(bytes, opts) {
      const b = [...rest, ...(bytes ?? [])]
      rest = []
      let out = ''
      let i = 0
      while (i < b.length) {
        const c = b[i]!
        const n = c < 0x80 ? 1 : c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1
        if (i + n > b.length) {
          if (opts?.stream) rest = b.slice(i)
          else out += '\ufffd'
          break
        }
        let cp = n === 1 ? c : c & (0xff >> (n + 1))
        for (let k = 1; k < n; k++) cp = (cp << 6) | (b[i + k]! & 0x3f)
        out += String.fromCodePoint(cp)
        i += n
      }
      return out
    },
  }
}

/** The parts of XMLHttpRequest xhrFetch uses (the browser's and React Native's both fit). */
export interface XhrLike {
  readyState: number
  status: number
  responseText: string
  open(method: string, url: string): void
  setRequestHeader(name: string, value: string): void
  getAllResponseHeaders(): string
  send(body?: string): void
  abort(): void
  onreadystatechange: (() => void) | null
  onprogress: (() => void) | null
  onerror: (() => void) | null
  ontimeout: (() => void) | null
}

const abortError = () => Object.assign(new Error('Aborted'), { name: 'AbortError' })

/**
 * A FetchLike over XMLHttpRequest that streams: the response resolves once
 * the headers are in, and its body reader yields the new part of
 * responseText at every progress event (React Native sends those as the
 * bytes arrive when a progress handler is set). For the Android app when
 * expo/fetch cannot stream.
 */
export function xhrFetch(Xhr: new () => XhrLike): FetchLike {
  return (url, init) =>
    new Promise<StreamResponse>((resolve, reject) => {
      const xhr = new Xhr()
      const queue: string[] = []
      let seen = 0
      let finished = false
      let failure: Error | null = null
      let responded = false
      let wake: (() => void) | null = null
      const notify = () => {
        const w = wake
        wake = null
        w?.()
      }
      const take = () => {
        const t = xhr.responseText ?? ''
        if (t.length > seen) {
          queue.push(t.slice(seen))
          seen = t.length
        }
      }
      const fail = (e: Error) => {
        if (finished || failure) return
        failure = e
        if (!responded) reject(e)
        notify()
      }
      const ended = async () => {
        while (!finished && !failure) await new Promise<void>((r) => (wake = r))
        if (failure) throw failure
      }
      const respond = () => {
        if (responded || xhr.status === 0) return
        responded = true
        const headers = new Map<string, string>()
        for (const line of (xhr.getAllResponseHeaders() ?? '').split(/\r?\n/)) {
          const i = line.indexOf(':')
          if (i > 0) headers.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim())
        }
        resolve({
          ok: xhr.status >= 200 && xhr.status < 300,
          status: xhr.status,
          headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
          async text() {
            await ended()
            queue.length = 0
            return xhr.responseText ?? ''
          },
          body: {
            getReader: () => ({
              async read() {
                for (;;) {
                  if (queue.length) return { done: false, value: queue.shift()! }
                  if (failure) throw failure
                  if (finished) return { done: true }
                  await new Promise<void>((r) => (wake = r))
                }
              },
              cancel: () => xhr.abort(),
            }),
          },
        })
      }
      xhr.onreadystatechange = () => {
        if (xhr.readyState >= 2) respond()
        if (xhr.readyState >= 3) take()
        if (xhr.readyState === 4) {
          if (xhr.status === 0) return fail(new TypeError('Network request failed'))
          finished = true
        }
        notify()
      }
      xhr.onprogress = () => {
        respond()
        take()
        notify()
      }
      xhr.onerror = () => fail(new TypeError('Network request failed'))
      xhr.ontimeout = () => fail(new TypeError('Network request timed out'))
      if (init.signal) {
        if (init.signal.aborted) return reject(abortError())
        init.signal.addEventListener('abort', () => {
          xhr.abort()
          fail(abortError())
        })
      }
      xhr.open(init.method, url)
      for (const [k, v] of Object.entries(init.headers)) xhr.setRequestHeader(k, v)
      xhr.send(init.body)
    })
}

/**
 * Tries each transport in turn: when one throws before there is a response
 * (it is missing, or it cannot reach the network), the next one sends the
 * request. An abort is never retried. The one that answered is tried first
 * from then on.
 */
export function fallbackFetch(...transports: (FetchLike | null | undefined)[]): FetchLike {
  const list = transports.filter((t): t is FetchLike => typeof t === 'function')
  let first = 0
  return async (url, init) => {
    let last: unknown = new TypeError('no fetch available')
    for (let k = 0; k < list.length; k++) {
      const i = (first + k) % list.length
      try {
        const res = await list[i]!(url, init)
        first = i
        return res
      } catch (e) {
        if (aborted(e, init.signal)) throw e
        last = e
      }
    }
    throw last
  }
}

const aborted = (e: unknown, signal?: AbortSignal) =>
  signal?.aborted || (e instanceof Error && e.name === 'AbortError')

/**
 * Which OpenAI-compatible protocol to speak: chat completions
 * (POST /chat/completions), the Responses API (POST /responses), or 'auto':
 * chat completions first, the Responses API when the endpoint says chat
 * completions is gone (some services only keep /v1/responses).
 */
export type AiApi = 'auto' | 'chat' | 'responses'
export const AI_APIS: AiApi[] = ['auto', 'chat', 'responses']
export const AI_API_LABELS: Record<AiApi, string> = {
  auto: '自动',
  chat: 'Chat Completions',
  responses: 'Responses',
}
/** A saved value as an AiApi ('auto' for anything unknown). */
export const toAiApi = (v: unknown): AiApi => (AI_APIS.includes(v as AiApi) ? (v as AiApi) : 'auto')

const DISABLED =
  /停用|禁用|弃用|不支持|不再支持|已关闭|disabled|deprecated|unsupported|not supported|not allowed|not available|no longer/i

/**
 * Whether a failed chat-completions request means "use the Responses API":
 * the endpoint is not there (404/405/410), or the error mentions the
 * Responses API or says chat completions was switched off.
 */
export function wantsResponsesApi(status: number, message = ''): boolean {
  if (status === 404 || status === 405 || status === 410) return true
  if (/responses/i.test(message)) return true
  return /chat\/completions/i.test(message) && DISABLED.test(message)
}

/** The kind of an error object sent inside a stream. */
function streamErrorKind(text: string): AiErrorKind {
  if (QUOTA.test(text)) return 'quota'
  if (/rate/i.test(text)) return 'rate'
  if (/model_not_found|model.*(not exist|not found|does not)/i.test(text)) return 'model'
  return 'server'
}

/**
 * Request body for POST /responses. System messages become `instructions`
 * (supported by OpenAI and the relays that speak the Responses API); the
 * conversation goes in `input` as {role, content} items. The API refuses
 * max_output_tokens below 16.
 */
export function responsesBody(
  model: string,
  messages: ChatMessage[],
  maxTokens?: number,
): Record<string, unknown> {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content)
  const input = messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content }))
  return {
    model: model.trim(),
    ...(system.length ? { instructions: system.join('\n\n') } : {}),
    input,
    stream: true,
    ...(maxTokens ? { max_output_tokens: Math.max(16, maxTokens) } : {}),
  }
}

type ResponsesError = { message?: string; code?: string | null; type?: string } | string | null | undefined

const responsesFailure = (e: ResponsesError, fallback: string): AiError => {
  const o = typeof e === 'string' ? { message: e } : (e ?? {})
  const text = `${o.code ?? ''} ${o.type ?? ''} ${o.message ?? ''}`
  return new AiError(streamErrorKind(text), o.message || fallback)
}

/**
 * One Responses API stream event: its text (response.output_text.delta), or
 * null when the response is finished (response.completed / incomplete).
 * Other events give ''. Throws AiError for response.failed and error.
 */
export function responsesDelta(data: string, event = ''): string | null {
  if (data.trim() === '[DONE]') return null
  let j: {
    type?: string
    delta?: unknown
    message?: string
    code?: string
    error?: ResponsesError
    response?: { error?: ResponsesError; status?: string; incomplete_details?: { reason?: string } | null }
  }
  try {
    j = JSON.parse(data) as typeof j
  } catch {
    throw new AiError('bad_response', data.slice(0, 200))
  }
  const type = j.type || event
  switch (type) {
    case 'response.output_text.delta':
      return typeof j.delta === 'string' ? j.delta : ''
    case 'response.completed':
    case 'response.incomplete':
    case 'response.done':
      return null
    case 'response.failed':
      throw responsesFailure(j.response?.error ?? j.error, 'response.failed')
    case 'error':
      throw responsesFailure(j.error ?? { message: j.message, code: j.code }, 'error')
  }
  if (j.error) throw responsesFailure(j.error, 'error')
  return ''
}

/** The answer text in a whole (non-streamed) Responses API response. */
export function responsesText(body: string): string {
  let j: {
    output_text?: unknown
    output?: { type?: string; content?: { type?: string; text?: unknown }[] }[]
    error?: ResponsesError
    status?: string
  }
  try {
    j = JSON.parse(body) as typeof j
  } catch {
    throw new AiError('bad_response', body.slice(0, 200))
  }
  if (j.error) throw responsesFailure(j.error, 'error')
  if (typeof j.output_text === 'string') return j.output_text
  let out = ''
  for (const item of j.output ?? [])
    for (const c of item.content ?? [])
      if (c.type === 'output_text' && typeof c.text === 'string') out += c.text
  return out
}

interface StreamParams {
  fetch: FetchLike
  baseUrl: string
  apiKey: string
  model: string
  messages: ChatMessage[]
  onDelta?: (text: string) => void
  signal?: AbortSignal
  maxTokens?: number
}

/** One request with one protocol. `emitted` tells whether any text was passed on. */
async function streamOnce(
  api: 'chat' | 'responses',
  url: string,
  p: StreamParams,
  state: { emitted: boolean },
): Promise<string> {
  const body =
    api === 'responses'
      ? responsesBody(p.model, p.messages, p.maxTokens)
      : {
          model: p.model.trim(),
          messages: p.messages,
          stream: true,
          ...(p.maxTokens ? { max_tokens: p.maxTokens } : {}),
        }
  let res: StreamResponse
  try {
    res = await p.fetch(`${url}/${api === 'responses' ? 'responses' : 'chat/completions'}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${p.apiKey.trim()}`,
      },
      body: JSON.stringify(body),
      signal: p.signal,
    })
  } catch (e) {
    if (aborted(e, p.signal)) throw e
    throw new AiError('network', e instanceof Error ? e.message : String(e))
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new AiError(classifyHttpError(res.status, text), errorDetail(text), res.status)
  }
  let answer = ''
  const add = (d: string) => {
    if (!d) return
    answer += d
    state.emitted = true
    p.onDelta?.(d)
  }
  try {
    if (!(res.headers.get('content-type') ?? '').includes('text/event-stream')) {
      const whole = await res.text()
      add(api === 'responses' ? responsesText(whole) : chatMessage(whole))
      return answer
    }
    let done = false
    await readSSE(res, (e) => {
      if (done) return
      const d = api === 'responses' ? responsesDelta(e.data, e.event) : chatDelta(e.data)
      if (d === null) done = true
      else add(d)
    })
  } catch (e) {
    if (e instanceof AiError || aborted(e, p.signal)) throw e
    throw new AiError('network', e instanceof Error ? e.message : String(e))
  }
  return answer
}

/**
 * Streams an answer straight from an OpenAI-compatible endpoint (the
 * standalone Android app; the Web goes through the server's proxy) with
 * chat completions or the Responses API. With api 'auto' (the default) it
 * asks chat completions first and switches to the Responses API when the
 * endpoint says chat completions is not there (wantsResponsesApi); onApi
 * gets the protocol that answered, for the caller to remember. Calls
 * onDelta with each piece of text and returns the whole answer. Throws
 * AiError with the reason; an abort rethrows the AbortError.
 */
export async function streamChatCompletion(
  p: StreamParams & { api?: AiApi; onApi?: (api: 'chat' | 'responses') => void },
): Promise<string> {
  const url = normalizeBaseUrl(p.baseUrl)
  if (!url || !p.apiKey.trim() || !p.model.trim()) throw new AiError('not_configured')
  const api = toAiApi(p.api)
  const state = { emitted: false }
  if (api !== 'auto') {
    const answer = await streamOnce(api, url, p, state)
    p.onApi?.(api)
    return answer
  }
  try {
    const answer = await streamOnce('chat', url, p, state)
    p.onApi?.('chat')
    return answer
  } catch (e) {
    if (!(e instanceof AiError) || state.emitted || !wantsResponsesApi(e.status, e.message)) throw e
    try {
      const answer = await streamOnce('responses', url, p, state)
      p.onApi?.('responses')
      return answer
    } catch (e2) {
      // No /responses either: the first answer explains it better.
      if (e2 instanceof AiError && [404, 405, 410].includes(e2.status)) throw e
      throw e2
    }
  }
}

/**
 * Reads the Qingjian server's AI stream (POST /api/ai/chat): `delta` events
 * carry {text}, `error` {kind, message}, `done` {cached}. Returns the answer;
 * throws AiError with the reason the server reported.
 */
export async function readAiProxyStream(
  res: StreamResponse,
  onDelta?: (text: string) => void,
): Promise<{ answer: string; cached: boolean }> {
  let answer = ''
  let cached = false
  let failure: AiError | null = null
  let finished = false
  const parse = (data: string): Record<string, unknown> => {
    try {
      return JSON.parse(data) as Record<string, unknown>
    } catch {
      return {}
    }
  }
  await readSSE(res, (e) => {
    if (failure || finished) return
    const j = parse(e.data)
    if (e.event === 'delta' && typeof j.text === 'string') {
      answer += j.text
      onDelta?.(j.text)
    } else if (e.event === 'error') {
      const kind = AI_ERROR_KINDS.includes(j.kind as AiErrorKind) ? (j.kind as AiErrorKind) : 'unknown'
      failure = new AiError(kind, typeof j.message === 'string' ? j.message : '')
    } else if (e.event === 'done') {
      finished = true
      cached = j.cached === true
    }
  })
  if (failure) throw failure
  if (!finished) throw new AiError('network', 'stream ended early')
  return { answer, cached }
}
