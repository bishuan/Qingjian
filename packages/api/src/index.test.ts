import { describe, expect, it, vi } from 'vitest'
import spec from '../openapi.json' with { type: 'json' }
import { ApiError, UploadAbortedError, createApi, unwrap, uploadBook, urls } from './index'

describe('generated API', () => {
  it('exposes the M1 endpoints', () => {
    const paths = Object.keys(spec.paths)
    for (const p of [
      '/api/setup',
      '/api/auth/login',
      '/api/books',
      '/api/books/{id}/file',
      '/api/books/{id}/pages/{n}',
      '/api/books/{id}/progress',
      '/api/libraries',
      '/api/books/upload',
      '/api/uploads/settings',
      '/api/fs/dirs',
      '/api/annotations',
      '/api/annotations/{id}',
      '/api/annotations/export',
      '/api/books/{id}/annotations',
      '/api/ideas',
      '/api/ideas/{id}',
      '/api/ideas/export',
    ]) {
      expect(paths).toContain(p)
    }
  })

  it('builds binary URLs', () => {
    expect(urls.page('a b', 3, 1080)).toBe('/api/books/a%20b/pages/3?w=1080')
    expect(urls.cover('x')).toBe('/api/books/x/cover')
    expect(urls.exportAnnotations({ bookId: 'b 1', lang: 'en', tzOffset: 480 })).toBe(
      '/api/annotations/export?bookId=b+1&lang=en&tzOffset=480',
    )
    expect(urls.exportIdeas({ tzOffset: -300 }, 'http://h')).toBe('http://h/api/ideas/export?tzOffset=-300')
  })

  it('sends the bearer token and reports 401', async () => {
    const onUnauthorized = vi.fn()
    const fetchMock = vi.fn(async (req: Request) => {
      expect(req.headers.get('Authorization')).toBe('Bearer t0k')
      return new Response(JSON.stringify({ title: 'Unauthorized', detail: '请先登录' }), {
        status: 401,
        headers: { 'Content-Type': 'application/problem+json' },
      })
    })
    const api = createApi({
      baseUrl: 'http://x',
      token: 't0k',
      onUnauthorized,
      fetch: fetchMock as unknown as typeof fetch,
    })
    const err = await unwrap(api.GET('/api/auth/me')).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(401)
    expect((err as ApiError).message).toBe('请先登录')
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })
})

describe('non-standard fetch', () => {
  it('accepts a Response that is not the global class (React Native)', async () => {
    class OtherResponse {
      status = 200
      ok = true
      statusText = 'OK'
      headers = new Headers({ 'Content-Type': 'application/json', 'Content-Length': '17' })
      body = {}
      clone() {
        return this
      }
      async json() {
        return { needsSetup: true }
      }
      async text() {
        return '{"needsSetup":true}'
      }
    }
    const api = createApi({
      baseUrl: 'http://x',
      fetch: (async () => new OtherResponse()) as unknown as typeof fetch,
    })
    const data = await unwrap(api.GET('/api/setup'))
    expect(data).toMatchObject({ needsSetup: true })
  })
})

/** Minimal XMLHttpRequest stand-in driven by the test. */
class FakeXHR {
  status = 0
  statusText = ''
  responseText = ''
  responseType = ''
  withCredentials = false
  method = ''
  url = ''
  headers: Record<string, string> = {}
  body: unknown
  upload: { onprogress: ((e: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } =
    {
      onprogress: null,
    }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  open(method: string, url: string) {
    this.method = method
    this.url = url
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v
  }
  send(body: unknown) {
    this.body = body
  }
  abort() {
    this.onabort?.()
  }
  respond(status: number, body: unknown) {
    this.status = status
    this.responseText = JSON.stringify(body)
    this.onload?.()
  }
}

describe('uploadBook', () => {
  it('posts multipart, reports progress and resolves the book', async () => {
    const x = new FakeXHR()
    const progress = vi.fn()
    const p = uploadBook(new Blob(['PK']), '呐喊.epub', {
      token: 't',
      onProgress: progress,
      xhr: () => x as unknown as XMLHttpRequest,
    })
    expect(x.method).toBe('POST')
    expect(x.url).toBe('/api/books/upload')
    expect(x.headers.Authorization).toBe('Bearer t')
    expect((x.body as FormData).get('file')).toBeInstanceOf(Blob)
    x.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 })
    expect(progress).toHaveBeenCalledWith(5, 10)
    x.respond(201, { status: 'created', book: { id: 'b1' } })
    await expect(p).resolves.toMatchObject({ status: 'created', book: { id: 'b1' } })
  })

  it('sends the series before the file', () => {
    const x = new FakeXHR()
    void uploadBook(new Blob(['PK']), '本子.cbz', {
      series: '青鸾殇',
      volume: '秦璐',
      xhr: () => x as unknown as XMLHttpRequest,
    })
    const keys = [...(x.body as FormData).keys()]
    expect(keys).toEqual(['series', 'volume', 'file'])
    expect((x.body as FormData).get('series')).toBe('青鸾殇')
  })

  it('rejects with the server detail and status', async () => {
    const x = new FakeXHR()
    const p = uploadBook(new Blob(['MZ']), 'fake.epub', { xhr: () => x as unknown as XMLHttpRequest })
    x.respond(422, { title: 'Unprocessable Entity', detail: '文件内容与扩展名 .epub 不符' })
    const err = (await p.catch((e: unknown) => e)) as ApiError
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(422)
    expect(err.message).toContain('.epub')
  })

  it('aborts through the signal and reports network errors as status 0', async () => {
    const x = new FakeXHR()
    const ctl = new AbortController()
    const p = uploadBook(new Blob(['x']), 'a.txt', {
      signal: ctl.signal,
      xhr: () => x as unknown as XMLHttpRequest,
    })
    ctl.abort()
    await expect(p).rejects.toBeInstanceOf(UploadAbortedError)

    const y = new FakeXHR()
    const q = uploadBook(new Blob(['x']), 'a.txt', { xhr: () => y as unknown as XMLHttpRequest })
    y.onerror?.()
    await expect(q).rejects.toMatchObject({ status: 0 })
  })
})
