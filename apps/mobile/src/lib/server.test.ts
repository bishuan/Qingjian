import { describe, expect, it } from 'vitest'
import { apiUrl, normalizeServerUrl, probeServer } from './server'

describe('normalizeServerUrl', () => {
  it.each([
    ['192.168.1.10:8080', 'http://192.168.1.10:8080'],
    ['  http://192.168.1.10:8080/  ', 'http://192.168.1.10:8080'],
    ['HTTPS://Books.Example.COM', 'https://books.example.com'],
    ['https://books.example.com:443/', 'https://books.example.com'],
    ['http://nas.local:80', 'http://nas.local'],
    ['nas.local', 'http://nas.local'],
    ['localhost:18080', 'http://localhost:18080'],
    ['http://10.0.2.2:18080/api/health', 'http://10.0.2.2:18080'],
    ['https://example.com/qingjian/', 'https://example.com/qingjian'],
    ['https://example.com/qingjian/api/books?x=1', 'https://example.com/qingjian'],
    ['https://example.com//reader//#/shelf', 'https://example.com/reader'],
    ['http://[::1]:8080', 'http://[::1]:8080'],
    // Full-width input from a Chinese IME.
    ['HTTP：／／10。0。2。2：18080', 'http://10.0.2.2:18080'],
    ['１９２．１６８．１．１０：８０８０', 'http://192.168.1.10:8080'],
  ])('%s → %s', (input, out) => {
    expect(normalizeServerUrl(input)).toBe(out)
  })

  it.each([
    '',
    '   ',
    'ftp://example.com',
    'mailto:me@example.com',
    'http://',
    'http://user:pw@host',
    'http://a b',
    'http://host:0',
    'http://host:70000',
    'http://-bad-.com',
  ])('rejects %j', (input) => {
    expect(normalizeServerUrl(input)).toBeNull()
  })

  it('joins API paths', () => {
    expect(apiUrl('http://h:1', '/api/health')).toBe('http://h:1/api/health')
    expect(apiUrl('https://h/sub', 'api/books')).toBe('https://h/sub/api/books')
  })
})

type Reply = { status: number; body?: unknown } | Error
const fakeFetch = (routes: Record<string, Reply>) => {
  const calls: string[] = []
  const f = async (url: string) => {
    calls.push(url)
    const r = routes[url]
    if (!r || r instanceof Error) throw r ?? new TypeError('Network request failed')
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body }
  }
  return Object.assign(f, { calls })
}

describe('probeServer', () => {
  const base = 'http://10.0.2.2:18080'
  it('accepts a Qingjian server and reports whether it needs setup', async () => {
    const f = fakeFetch({
      [`${base}/api/health`]: { status: 200, body: { status: 'ok', version: '0.1.0' } },
      [`${base}/api/setup`]: { status: 200, body: { needsSetup: true, multiUser: false, version: '0.1.0' } },
    })
    await expect(probeServer(base, f)).resolves.toEqual({
      ok: true,
      info: { version: '0.1.0', needsSetup: true, multiUser: false },
    })
    expect(f.calls).toEqual([`${base}/api/health`, `${base}/api/setup`])
  })
  it('reports an unreachable host', async () => {
    await expect(probeServer(base, fakeFetch({}))).resolves.toEqual({ ok: false, reason: 'unreachable' })
  })
  it('tells another web server apart', async () => {
    const f404 = fakeFetch({ [`${base}/api/health`]: { status: 404 } })
    await expect(probeServer(base, f404)).resolves.toEqual({ ok: false, reason: 'notQingjian' })
    const other = fakeFetch({ [`${base}/api/health`]: { status: 200, body: { healthy: true } } })
    await expect(probeServer(base, other)).resolves.toEqual({ ok: false, reason: 'notQingjian' })
  })
})
