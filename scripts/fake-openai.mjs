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
// Every answer starts with "AI 讲解 20261211" (digits a test can look for)
// and quotes the start of the selected passage. Requests are appended as JSON
// lines to --log, so a test can check what was sent (F-AI-07).
//
//   node scripts/fake-openai.mjs [--port 18181] [--host 127.0.0.1] [--log file] [--delay 40]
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function answerFor(messages) {
  const system = messages.find((m) => m.role === 'system')?.content ?? ''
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
  if (req.method !== 'POST' || !/^(\/v1)?\/chat\/completions$/.test(req.url.split('?')[0])) {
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
  if (log) appendFileSync(log, JSON.stringify({ at: Date.now(), key: key.slice(-4), ...body }) + '\n')
  const fail = (status, error) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error }))
  }
  if (key === 'sk-invalid' || key.endsWith('401') || !key)
    return fail(401, { message: 'Incorrect API key provided.', code: 'invalid_api_key' })
  if (key === 'sk-quota')
    return fail(429, { message: 'You exceeded your current quota.', type: 'insufficient_quota' })
  if (key === 'sk-rate') return fail(429, { message: 'Rate limit reached for requests.', type: 'requests' })

  const text = body.max_tokens && body.max_tokens < 16 ? 'ok' : answerFor(body.messages ?? [])
  if (!body.stream) {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text } }] }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  const send = (o) => res.write(`data: ${typeof o === 'string' ? o : JSON.stringify(o)}\n\n`)
  send({ choices: [{ delta: { role: 'assistant' } }] })
  const chars = [...text]
  for (let i = 0; i < chars.length; i += 6) {
    await sleep(delay)
    send({ choices: [{ delta: { content: chars.slice(i, i + 6).join('') } }] })
  }
  send({ choices: [{ delta: {}, finish_reason: 'stop' }] })
  send('[DONE]')
  res.end()
})

server.listen(port, host, () => console.log(`fake-openai: http://${host}:${port}/v1`))
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)))
