#!/usr/bin/env node
// A tiny OpenAI-compatible server for the AI 助读 end-to-end tests (Web
// Playwright and Android Maestro). It streams a deterministic answer in small
// pieces, like a real model, and fails on purpose for some API keys:
//
//   sk-invalid / *401  → 401 invalid_api_key
//   sk-quota           → 429 insufficient_quota
//   sk-rate            → 429 rate limit
//   anything else      → 200, text/event-stream
//
// It speaks both chat completions (POST /v1/chat/completions) and the
// Responses API (POST /v1/responses, response.output_text.delta events), and
// reads aloud for 听书 (POST /v1/audio/speech): a silent 8 kHz WAV, 40 ms
// per character of input (at least 0.3 s), divided by the speed asked for,
// with the same key failures; the voice "broken" answers 200 with bytes no
// player can decode (a gateway gone wrong).
// Like a service that kept only the Responses API, under the path prefix
// /responses-only (base URL http://host:port/responses-only/v1), or for every
// request with --only responses, chat completions answers 400 "本站已停用
// /v1/chat/completions 接口，请改用 /v1/responses……".
//
// AI 教学 requests (a system message with 【青简·教学】, the task on the first
// line of the user message: 读书笔记 / 课程大纲 / 备课 / 批改) get a fixed JSON
// object instead, with "20261213" in it, streamed in bigger pieces and never
// held: two lessons from the notes, a lesson with a short answer (graded by
// AI) and a choice question (graded on the phone, answer B).
//
// Every other answer starts with "AI 讲解 20261211" (digits a test can look for)
// and quotes the start of the selected passage. Requests are appended as JSON
// lines to --log (with the path asked), so a test can check what was sent
// (F-AI-07).
//
// --hold MS pauses a streamed answer for MS milliseconds right after its
// first line ("AI 讲解 20261211 · …"), so a UI test can see that part on
// screen while the rest has not arrived (the Android flow checks streaming
// that way); short answers (测试连接's "ok") never pause.
//
//   node scripts/fake-openai.mjs [--port 18181] [--host 127.0.0.1] [--log file] [--delay 40] [--hold 0] [--only responses]
import { appendFileSync } from 'node:fs'
import { createServer } from 'node:http'

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`)
  return i > 0 ? process.argv[i + 1] : def
}
const port = Number(arg('port', 18181))
const host = arg('host', '127.0.0.1')
const log = arg('log', '')
const delay = Number(arg('delay', 40))
const only = arg('only', '')
const hold = Number(arg('hold', 0))
const CHAT_DISABLED =
  '本站已停用 /v1/chat/completions 接口，请改用 /v1/responses（Responses API），或在客户端里把接口类型选为 Responses。'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** The answer in pieces of six characters; with --hold, a pause right after the first line. */
async function* pieces(text) {
  const teach = text.startsWith('{')
  const size = teach ? 40 : 6
  const nl = text.indexOf('\n')
  const parts = hold > 0 && nl > 0 && !teach ? [text.slice(0, nl), text.slice(nl)] : [text]
  for (let p = 0; p < parts.length; p++) {
    if (p > 0) await sleep(hold)
    const chars = [...parts[p]]
    for (let i = 0; i < chars.length; i += size) {
      await sleep(delay)
      yield chars.slice(i, i + size).join('')
    }
  }
}

/** AI 教学: the JSON object each task asks for (see packages/core/src/teach/prompts.ts). */
function teachAnswer(messages) {
  const ask = messages.filter((m) => m.role === 'user').at(-1)?.content ?? ''
  const task = ask.split('\n')[0]
  if (task === '任务：读书笔记') {
    const chapter = /出自「([^」]+)」/.exec(ask)?.[1] ?? '背影'
    return JSON.stringify({
      title: chapter,
      kind: 'lesson',
      summary: `教学笔记 20261213：${chapter}写父亲送别时的背影，表达深沉的父爱。`,
      points: ['抓住背影这一细节', '体会朴实语言中的感情'],
      words: ['蹒跚', '踌躇'],
    })
  }
  if (task === '任务：课程大纲') {
    const ids = [...ask.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1]))
    return JSON.stringify({
      units: [
        {
          title: '第一单元 · 20261213',
          lessons: [
            {
              title: '背影 · 父亲的爱',
              goals: ['读懂背影的细节'],
              points: ['买橘子的背影'],
              chunks: ids.slice(0, 1),
            },
            { title: '背影 · 朗读与感悟', goals: ['有感情地朗读'], points: ['四次流泪'], chunks: ids },
          ],
        },
      ],
    })
  }
  if (task === '任务：备课')
    return JSON.stringify({
      intro: '同学们好，今天我们一起学习朱自清的《背影》。（备课 20261213）',
      segments: [
        {
          explain: '讲解一 20261213：文章写父亲在车站为儿子买橘子，爬上月台时的背影最让作者难忘。',
          question: {
            type: 'short',
            prompt: '作者看着父亲的背影时为什么流泪？',
            answer: '被父亲深沉的爱感动',
          },
        },
        {
          explain: '讲解二 20261213：《背影》是一篇回忆性散文，语言朴实，感情真挚。',
          question: {
            type: 'choice',
            prompt: '《背影》的作者是谁？',
            options: ['A. 鲁迅', 'B. 朱自清', 'C. 老舍', 'D. 冰心'],
            answer: 'B',
            explanation: '《背影》是朱自清的散文名篇。',
          },
        },
      ],
      summary: '这节课我们读懂了父亲的背影里藏着的爱。（总结 20261213）',
    })
  if (task === '任务：批改') {
    const said = /孩子的回答："""([\s\S]*?)"""/.exec(ask)?.[1] ?? ''
    return JSON.stringify({
      correct: true,
      score: 90,
      feedback: `批改 20261213：你写的「${said}」说出了要点，再说说父亲的爱就更好了。`,
      answer: '被父亲深沉的爱感动',
    })
  }
  return '{}'
}

function answerFor(messages) {
  const system = messages.find((m) => m.role === 'system')?.content ?? ''
  if (system.includes('【青简·教学】')) return teachAnswer(messages)
  const quote = (/"""\n([\s\S]*?)\n"""/.exec(system)?.[1] ?? '').replace(/\s+/g, '')
  const ask = messages.filter((m) => m.role === 'user').at(-1)?.content ?? ''
  const turn = messages.filter((m) => m.role === 'user').length
  const head = quote ? `「${quote.slice(0, 12)}」` : '这一章'
  const what = /带我读|Read this chapter/i.test(ask)
    ? '带读'
    : /术语|terms/i.test(ask)
      ? '术语表'
      : /考考|Quiz/i.test(ask)
        ? '小测验'
        : /总结|Summar/i.test(ask)
          ? '本章要点'
          : /例子|example/i.test(ask)
            ? '例子'
            : turn > 1
              ? '追问'
              : '讲解'
  return [
    `AI 讲解 20261211 · ${what}`,
    '',
    `${head}写的是人物回到故乡时的所见所感，景物的萧索映照出心境的落寞。`,
    '',
    '- 要点一：借景抒情，**景**是为了写**人**。',
    '- 要点二：留意叙述者情绪的前后变化。',
  ].join('\n')
}

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && (req.url === '/health' || req.url === '/')) {
    res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok')
    return
  }
  let path = req.url.split('?')[0]
  const responsesOnly = only === 'responses' || path.startsWith('/responses-only/')
  path = path.replace(/^\/responses-only(?=\/)/, '')
  const api = /^(\/v1)?\/chat\/completions$/.test(path)
    ? 'chat'
    : /^(\/v1)?\/responses$/.test(path)
      ? 'responses'
      : /^(\/v1)?\/audio\/speech$/.test(path)
        ? 'speech'
        : ''
  if (req.method !== 'POST' || !api) {
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: { message: `no route ${req.method} ${req.url}` } }))
    return
  }
  let raw = ''
  for await (const c of req) raw += c
  let body = {}
  try {
    body = JSON.parse(raw)
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' }).end('{"error":{"message":"bad json"}}')
    return
  }
  const key = (req.headers.authorization ?? '').replace(/^Bearer\s+/, '')
  if (log) appendFileSync(log, JSON.stringify({ at: Date.now(), key: key.slice(-4), api, ...body }) + '\n')
  const fail = (status, error) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error }))
  }
  if (api === 'chat' && responsesOnly)
    return fail(400, {
      message: CHAT_DISABLED,
      type: 'invalid_request_error',
      code: 'chat_completions_disabled',
    })
  if (key === 'sk-invalid' || key.endsWith('401') || !key)
    return fail(401, { message: 'Incorrect API key provided.', code: 'invalid_api_key' })
  if (key === 'sk-quota')
    return fail(429, { message: 'You exceeded your current quota.', type: 'insufficient_quota' })
  if (key === 'sk-rate') return fail(429, { message: 'Rate limit reached for requests.', type: 'requests' })

  if (api === 'speech') {
    if (body.voice === 'broken') {
      res.writeHead(200, { 'Content-Type': 'audio/wav' }).end('this is not audio')
      return
    }
    const wav = silence(Math.max(0.3, ([...(body.input ?? '')].length * 0.04) / (Number(body.speed) || 1)))
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length })
    res.end(wav)
    return
  }
  if (api === 'responses') return responses(res, body)
  const text = body.max_tokens && body.max_tokens < 16 ? 'ok' : answerFor(body.messages ?? [])
  if (!body.stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text } }] }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  const send = (o) => res.write(`data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`)
  send({ choices: [{ delta: { role: 'assistant' } }] })
  for await (const piece of pieces(text)) send({ choices: [{ delta: { content: piece } }] })
  send({ choices: [{ delta: {}, finish_reason: 'stop' }] })
  send('[DONE]')
  res.end()
})

/** A silent mono 16-bit 8 kHz WAV of `seconds`. */
function silence(seconds) {
  const rate = 8000
  const data = Math.round(seconds * rate) * 2
  const b = Buffer.alloc(44 + data)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + data, 4)
  b.write('WAVE', 8)
  b.write('fmt ', 12)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20) // PCM
  b.writeUInt16LE(1, 22) // mono
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE(rate * 2, 28)
  b.writeUInt16LE(2, 32)
  b.writeUInt16LE(16, 34)
  b.write('data', 36)
  b.writeUInt32LE(data, 40)
  return b
}

// The Responses API: instructions + input in, response.* events out.
async function responses(res, body) {
  const input = typeof body.input === 'string' ? [{ role: 'user', content: body.input }] : (body.input ?? [])
  const messages = [
    ...(body.instructions ? [{ role: 'system', content: body.instructions }] : []),
    ...input.map((m) => ({
      role: m.role,
      content:
        typeof m.content === 'string' ? m.content : (m.content ?? []).map((c) => c.text ?? '').join(''),
    })),
  ]
  const text = body.max_output_tokens && body.max_output_tokens <= 16 ? 'ok' : answerFor(messages)
  const output = [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }]
  if (!body.stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ id: 'resp_fake', status: 'completed', output }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  const send = (type, o = {}) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`)
  send('response.created', { response: { id: 'resp_fake', status: 'in_progress' } })
  send('response.output_item.added', {
    output_index: 0,
    item: { type: 'message', role: 'assistant', content: [] },
  })
  for await (const piece of pieces(text))
    send('response.output_text.delta', { output_index: 0, content_index: 0, delta: piece })
  send('response.output_text.done', { output_index: 0, content_index: 0, text })
  send('response.completed', { response: { id: 'resp_fake', status: 'completed', output } })
  res.end()
}

server.listen(port, host, () => console.log(`fake-openai: http://${host}:${port}/v1`))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)))
