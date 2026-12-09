import { describe, expect, it, vi } from 'vitest'
import spec from '../openapi.json' with { type: 'json' }
import { ApiError, createApi, unwrap, urls } from './index'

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
    ]) {
      expect(paths).toContain(p)
    }
  })

  it('builds binary URLs', () => {
    expect(urls.page('a b', 3, 1080)).toBe('/api/books/a%20b/pages/3?w=1080')
    expect(urls.cover('x')).toBe('/api/books/x/cover')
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
