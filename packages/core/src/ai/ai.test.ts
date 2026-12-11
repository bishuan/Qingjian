import { describe, expect, it } from 'vitest'
import { aiContext, buildMessages, commandPrompt, AI_COMMANDS, PROMPT_VERSION } from './prompts'
import {
  AiError,
  SSEDecoder,
  chatCompletionsUrl,
  chatDelta,
  classifyHttpError,
  errorDetail,
  keyLast4,
  maskKey,
  normalizeBaseUrl,
  readAiProxyStream,
  responsesBody,
  responsesDelta,
  responsesText,
  streamChatCompletion,
  wantsResponsesApi,
  utf8Decoder,
  type FetchLike,
  type StreamResponse,
} from './stream'

const ctx = {
  bookTitle: '呐喊',
  chapter: '故乡',
  quote: '我冒了严寒，回到相隔二千余里，别了二十余年的故乡去。',
}

describe('prompts', () => {
  it('puts the passage, book and chapter in the system prompt only', () => {
    const m = buildMessages({ context: ctx, style: 'concise', lang: 'zh-CN', ask: { command: 'explain' } })
    expect(m).toHaveLength(2)
    expect(m[0]!.role).toBe('system')
    expect(m[0]!.content).toContain('《呐喊》')
    expect(m[0]!.content).toContain('章节：故乡')
    expect(m[0]!.content).toContain(ctx.quote)
    expect(m[0]!.content).toContain('简洁')
    expect(m[0]!.content).not.toContain('本章内容')
    expect(m[1]).toEqual({ role: 'user', content: commandPrompt('explain', 'zh-CN', {}) })
  })
  it('keeps earlier turns for follow-up questions (F-AI-03)', () => {
    const m = buildMessages({
      context: ctx,
      style: 'socratic',
      lang: 'en',
      history: [{ ask: { command: 'glossary' }, answer: 'A — b' }],
      ask: { question: '  why winter?  ' },
    })
    expect(m.map((x) => x.role)).toEqual(['system', 'user', 'assistant', 'user'])
    expect(m[0]!.content).toContain('guiding questions')
    expect(m[2]!.content).toBe('A — b')
    expect(m[3]!.content).toBe('why winter?')
  })
  it('sends only the selection by default (F-AI-07)', () => {
    const on = aiContext({ ...ctx, selectionOnly: true, chapterText: '整章正文' })
    expect(on.chapterText).toBeUndefined()
    const off = aiContext({ ...ctx, selectionOnly: false, chapterText: '整章正文' })
    expect(
      buildMessages({ context: off, style: 'detailed', lang: 'zh-CN', ask: { command: 'summary' } })[0]!
        .content,
    ).toContain('整章正文')
  })
  it('tells the model when a summary has only an excerpt', () => {
    expect(commandPrompt('summary', 'zh-CN', {})).toContain('没有整章内容')
    expect(commandPrompt('summary', 'zh-CN', { chapterText: 'x' })).not.toContain('没有整章内容')
    expect(commandPrompt('explain', 'en', {})).not.toContain('Note:')
  })
  it('has every command in both languages and no emoji', () => {
    for (const lang of ['zh-CN', 'en'] as const)
      for (const c of [...AI_COMMANDS, 'guide' as const]) {
        const p = buildMessages({ context: ctx, style: 'concise', lang, ask: { command: c } })
        for (const x of p) expect(x.content).not.toMatch(/\p{Extended_Pictographic}/u)
        expect(p[1]!.content.length).toBeGreaterThan(10)
      }
    expect(PROMPT_VERSION).toBeGreaterThan(0)
  })
  it('clips very long passages', () => {
    const m = buildMessages({
      context: { ...ctx, quote: 'x'.repeat(9000) },
      style: 'concise',
      lang: 'en',
      ask: { command: 'explain' },
    })
    expect(m[0]!.content.length).toBeLessThan(5000)
  })
})

describe('SSEDecoder', () => {
  it('decodes events split across chunks and line endings', () => {
    const d = new SSEDecoder()
    expect(d.push('data: {"a"')).toEqual([])
    expect(d.push(':1}\r\n\r\nevent: done\r')).toEqual([{ event: 'message', data: '{"a":1}' }])
    expect(d.push('\ndata: x\ndata: y\n\n: comment\n\n')).toEqual([{ event: 'done', data: 'x\ny' }])
    expect(d.push('data:z')).toEqual([])
    expect(d.end()).toEqual([{ event: 'message', data: 'z' }])
  })
})

describe('chat deltas and errors', () => {
  it('reads deltas, [DONE] and whole messages', () => {
    expect(chatDelta('{"choices":[{"delta":{"content":"你好"}}]}')).toBe('你好')
    expect(chatDelta('{"choices":[{"delta":{"role":"assistant"}}]}')).toBe('')
    expect(chatDelta('{"choices":[{"message":{"content":"整段"}}]}')).toBe('整段')
    expect(chatDelta(' [DONE] ')).toBeNull()
    expect(() => chatDelta('nope')).toThrow(AiError)
    expect(() => chatDelta('{"error":{"code":"insufficient_quota","message":"out"}}')).toThrow(
      expect.objectContaining({ kind: 'quota' }),
    )
  })
  it('maps HTTP errors to reasons (F-AI-09)', () => {
    expect(classifyHttpError(401)).toBe('key')
    expect(classifyHttpError(403)).toBe('key')
    expect(classifyHttpError(402)).toBe('quota')
    expect(classifyHttpError(429, '{"error":{"code":"insufficient_quota"}}')).toBe('quota')
    expect(classifyHttpError(429, '{"error":{"code":"rate_limit_exceeded"}}')).toBe('rate')
    expect(classifyHttpError(404)).toBe('model')
    expect(classifyHttpError(503)).toBe('server')
    expect(classifyHttpError(418)).toBe('unknown')
    expect(errorDetail('{"error":{"message":"Incorrect API key"}}')).toBe('Incorrect API key')
  })
})

describe('settings helpers', () => {
  it('normalises base URLs', () => {
    expect(normalizeBaseUrl(' https://api.openai.com/v1/ ')).toBe('https://api.openai.com/v1')
    expect(normalizeBaseUrl('https://api.deepseek.com/chat/completions')).toBe('https://api.deepseek.com')
    expect(normalizeBaseUrl('10.0.2.2:18181')).toBe('http://10.0.2.2:18181')
    expect(normalizeBaseUrl('10。0。2。2：18181')).toBe('http://10.0.2.2:18181')
    expect(normalizeBaseUrl('ｈｔｔｐｓ：／／api.example.com／v1')).toBe('https://api.example.com/v1')
    expect(normalizeBaseUrl('localhost:11434/v1')).toBe('http://localhost:11434/v1')
    expect(normalizeBaseUrl('api.example.com/v1')).toBe('https://api.example.com/v1')
    expect(normalizeBaseUrl('ftp://x')).toBe('')
    expect(normalizeBaseUrl('')).toBe('')
    expect(chatCompletionsUrl('http://h:1/v1/')).toBe('http://h:1/v1/chat/completions')
    expect(normalizeBaseUrl('https://api.example.com/v1/responses')).toBe('https://api.example.com/v1')
  })
  it('shows only the last four characters of a key', () => {
    expect(keyLast4(' sk-abcdef1234 ')).toBe('1234')
    expect(maskKey('1234')).toBe('••••1234')
    expect(maskKey('')).toBe('')
  })
})

/** A Response whose body arrives in the given chunks. */
function response(chunks: string[], init: { status?: number; type?: string } = {}): StreamResponse {
  const enc = new TextEncoder()
  let i = 0
  return {
    ok: (init.status ?? 200) < 300,
    status: init.status ?? 200,
    headers: { get: (n) => (n.toLowerCase() === 'content-type' ? (init.type ?? 'text/event-stream') : null) },
    text: async () => chunks.join(''),
    body: {
      getReader: () => ({
        read: async () =>
          i < chunks.length ? { done: false, value: enc.encode(chunks[i++]) } : { done: true },
      }),
    },
  }
}

const sse = (...parts: string[]) => parts.map((p) => `data: ${p}\n\n`)
const delta = (t: string) => JSON.stringify({ choices: [{ delta: { content: t } }] })

describe('streamChatCompletion', () => {
  const base = {
    baseUrl: 'http://fake/v1',
    apiKey: 'sk-1',
    model: 'm',
    messages: [{ role: 'user' as const, content: 'q' }],
  }
  it('streams deltas and stops at [DONE]', async () => {
    let seen: { url: string; body: string; auth?: string } | undefined
    const fetch: FetchLike = async (url, init) => {
      seen = { url, body: init.body, auth: init.headers.Authorization }
      // a chunk boundary inside a multi-byte character and inside an event
      const all = sse(delta('解'), delta('释'), '[DONE]', delta('ignored')).join('')
      const bytes = new TextEncoder().encode(all)
      const cut = 5
      return {
        ...response([]),
        body: {
          getReader: () => {
            const parts = [bytes.slice(0, cut), bytes.slice(cut, 40), bytes.slice(40)]
            return {
              read: async () => (parts.length ? { done: false, value: parts.shift() } : { done: true }),
            }
          },
        },
      }
    }
    const got: string[] = []
    const answer = await streamChatCompletion({ ...base, fetch, onDelta: (d) => got.push(d) })
    expect(answer).toBe('解释')
    expect(got).toEqual(['解', '释'])
    expect(seen!.url).toBe('http://fake/v1/chat/completions')
    expect(seen!.auth).toBe('Bearer sk-1')
    expect(JSON.parse(seen!.body)).toMatchObject({ model: 'm', stream: true })
  })
  it('accepts a non-streamed answer', async () => {
    const fetch: FetchLike = async () =>
      response(['{"choices":[{"message":{"content":"整段"}}]}'], { type: 'application/json' })
    expect(await streamChatCompletion({ ...base, fetch })).toBe('整段')
  })
  it('explains HTTP and network failures', async () => {
    const http =
      (status: number, body: string): FetchLike =>
      async () =>
        response([body], { status, type: 'application/json' })
    await expect(
      streamChatCompletion({ ...base, fetch: http(401, '{"error":{"message":"bad key"}}') }),
    ).rejects.toMatchObject({ kind: 'key', message: 'bad key' })
    await expect(
      streamChatCompletion({ ...base, fetch: http(429, '{"error":{"type":"insufficient_quota"}}') }),
    ).rejects.toMatchObject({ kind: 'quota' })
    await expect(streamChatCompletion({ ...base, fetch: http(429, '{}') })).rejects.toMatchObject({
      kind: 'rate',
    })
    const down: FetchLike = async () => {
      throw new TypeError('Network request failed')
    }
    await expect(streamChatCompletion({ ...base, fetch: down })).rejects.toMatchObject({ kind: 'network' })
    await expect(streamChatCompletion({ ...base, apiKey: ' ', fetch: down })).rejects.toMatchObject({
      kind: 'not_configured',
    })
  })
  it('passes an abort through', async () => {
    const ac = new AbortController()
    ac.abort()
    const fetch: FetchLike = async () => {
      throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    }
    await expect(streamChatCompletion({ ...base, fetch, signal: ac.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
  })
})

describe('Responses API', () => {
  const base = {
    baseUrl: 'http://fake/v1',
    apiKey: 'sk-1',
    model: 'gpt-6.1-sol',
    messages: [
      { role: 'system' as const, content: '你是助读' },
      { role: 'user' as const, content: 'q1' },
      { role: 'assistant' as const, content: 'a1' },
      { role: 'user' as const, content: 'q2' },
    ],
  }
  const ev = (type: string, data: object = {}) =>
    `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
  const stream = [
    ev('response.created', { response: { id: 'r' } }),
    ev('response.output_text.delta', { delta: '解' }),
    ev('response.output_text.delta', { delta: '释' }),
    ev('response.output_text.done', { text: '解释' }),
    ev('response.completed', { response: { status: 'completed' } }),
    ev('response.output_text.delta', { delta: 'ignored' }),
  ]
  const DISABLED =
    '本站已停用 /v1/chat/completions 接口，请改用 /v1/responses（Responses API），或在客户端里把接口类型选为 Responses。'

  it('builds instructions + input and limits output tokens to at least 16', () => {
    expect(responsesBody(' m ', base.messages, 5)).toEqual({
      model: 'm',
      instructions: '你是助读',
      input: [
        { role: 'user', content: 'q1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'q2' },
      ],
      stream: true,
      max_output_tokens: 16,
    })
    expect(responsesBody('m', [{ role: 'user', content: 'q' }])).not.toHaveProperty('instructions')
  })
  it('parses stream events, finishes and failures', () => {
    expect(responsesDelta('{"type":"response.output_text.delta","delta":"一"}')).toBe('一')
    // the type may come only in the event line
    expect(responsesDelta('{"delta":"二"}', 'response.output_text.delta')).toBe('二')
    expect(responsesDelta('{"type":"response.in_progress"}')).toBe('')
    expect(responsesDelta('{"type":"response.completed","response":{}}')).toBeNull()
    expect(responsesDelta('[DONE]')).toBeNull()
    expect(() =>
      responsesDelta(
        '{"type":"response.failed","response":{"error":{"code":"insufficient_quota","message":"余额不足"}}}',
      ),
    ).toThrow(expect.objectContaining({ kind: 'quota', message: '余额不足' }))
    expect(() =>
      responsesDelta('{"type":"error","code":"rate_limit_exceeded","message":"slow down"}'),
    ).toThrow(expect.objectContaining({ kind: 'rate', message: 'slow down' }))
    expect(() =>
      responsesDelta('{"type":"error","error":{"code":"model_not_found","message":"no"}}'),
    ).toThrow(expect.objectContaining({ kind: 'model' }))
    expect(() => responsesDelta('not json')).toThrow(expect.objectContaining({ kind: 'bad_response' }))
    expect(
      responsesText(
        '{"output":[{"type":"reasoning"},{"type":"message","content":[{"type":"output_text","text":"整段"}]}]}',
      ),
    ).toBe('整段')
    expect(responsesText('{"output_text":"快"}')).toBe('快')
  })
  it('knows when chat completions is gone', () => {
    expect(wantsResponsesApi(404)).toBe(true)
    expect(wantsResponsesApi(405)).toBe(true)
    expect(wantsResponsesApi(410)).toBe(true)
    expect(wantsResponsesApi(400, DISABLED)).toBe(true)
    expect(wantsResponsesApi(403, 'chat/completions is disabled for this key')).toBe(true)
    expect(wantsResponsesApi(401, 'bad key')).toBe(false)
    expect(wantsResponsesApi(429, 'rate limit')).toBe(false)
  })
  it('streams from /responses when asked to', async () => {
    let seen: { url: string; body: string } | undefined
    const fetch: FetchLike = async (url, init) => {
      seen = { url, body: init.body }
      return response(stream)
    }
    const got: string[] = []
    const apis: string[] = []
    const answer = await streamChatCompletion({
      ...base,
      api: 'responses',
      fetch,
      onDelta: (d) => got.push(d),
      onApi: (a) => apis.push(a),
    })
    expect(answer).toBe('解释')
    expect(got).toEqual(['解', '释'])
    expect(apis).toEqual(['responses'])
    expect(seen!.url).toBe('http://fake/v1/responses')
    expect(JSON.parse(seen!.body)).toMatchObject({
      model: 'gpt-6.1-sol',
      instructions: '你是助读',
      stream: true,
    })
  })
  it('auto: falls back to /responses when chat completions is switched off, and says so', async () => {
    const urls: string[] = []
    const fetch: FetchLike = async (url) => {
      urls.push(url)
      return url.endsWith('/chat/completions')
        ? response([JSON.stringify({ error: { message: DISABLED } })], {
            status: 400,
            type: 'application/json',
          })
        : response(stream)
    }
    const apis: string[] = []
    expect(await streamChatCompletion({ ...base, fetch, onApi: (a) => apis.push(a) })).toBe('解释')
    expect(urls).toEqual(['http://fake/v1/chat/completions', 'http://fake/v1/responses'])
    expect(apis).toEqual(['responses'])
  })
  it('auto: stays on chat completions when it answers, and keeps real errors', async () => {
    const urls: string[] = []
    const ok: FetchLike = async (url) => {
      urls.push(url)
      return response(sse(delta('好'), '[DONE]'))
    }
    const apis: string[] = []
    expect(await streamChatCompletion({ ...base, fetch: ok, onApi: (a) => apis.push(a) })).toBe('好')
    expect(urls).toEqual(['http://fake/v1/chat/completions'])
    expect(apis).toEqual(['chat'])
    // a bad key is not a reason to try another protocol
    urls.length = 0
    const bad: FetchLike = async (url) => {
      urls.push(url)
      return response(['{"error":{"message":"bad key"}}'], { status: 401, type: 'application/json' })
    }
    await expect(streamChatCompletion({ ...base, fetch: bad })).rejects.toMatchObject({ kind: 'key' })
    expect(urls).toHaveLength(1)
    // neither endpoint exists: the chat-completions error is the one reported
    const none: FetchLike = async (url) =>
      response(
        [url.endsWith('/responses') ? 'not found' : '{"error":{"message":"model x does not exist"}}'],
        {
          status: 404,
          type: 'application/json',
        },
      )
    await expect(streamChatCompletion({ ...base, fetch: none })).rejects.toMatchObject({
      kind: 'model',
      message: 'model x does not exist',
    })
    // errors on /responses are classified the same way
    const quota: FetchLike = async (url) =>
      url.endsWith('/responses')
        ? response(['{"error":{"type":"insufficient_quota"}}'], { status: 429, type: 'application/json' })
        : response(['gone'], { status: 410 })
    await expect(streamChatCompletion({ ...base, fetch: quota })).rejects.toMatchObject({ kind: 'quota' })
  })
})

describe('readAiProxyStream', () => {
  const ev = (event: string, data: object) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
  it('collects deltas until done', async () => {
    const got: string[] = []
    const r = await readAiProxyStream(
      response([ev('delta', { text: '一' }), ev('delta', { text: '二' }), ev('done', { cached: true })]),
      (d) => got.push(d),
    )
    expect(r).toEqual({ answer: '一二', cached: true })
    expect(got).toEqual(['一', '二'])
  })
  it('throws the reason the server sent', async () => {
    await expect(
      readAiProxyStream(
        response([ev('delta', { text: '一' }), ev('error', { kind: 'quota', message: 'x' })]),
      ),
    ).rejects.toMatchObject({ kind: 'quota' })
    await expect(readAiProxyStream(response([ev('error', { kind: 'weird' })]))).rejects.toMatchObject({
      kind: 'unknown',
    })
    await expect(readAiProxyStream(response([ev('delta', { text: '一' })]))).rejects.toMatchObject({
      kind: 'network',
    })
  })
})

describe('utf8Decoder fallback', () => {
  it('keeps characters split across chunks', () => {
    const real = globalThis.TextDecoder
    // @ts-expect-error simulate a platform without TextDecoder
    delete globalThis.TextDecoder
    try {
      const d = utf8Decoder()
      const b = new TextEncoder().encode('a解释😀')
      expect(
        d.decode(b.slice(0, 3), { stream: true }) +
          d.decode(b.slice(3, 9), { stream: true }) +
          d.decode(b.slice(9)),
      ).toBe('a解释😀')
    } finally {
      globalThis.TextDecoder = real
    }
  })
})
