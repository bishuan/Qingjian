import createClient, { type Middleware } from 'openapi-fetch'
import type { components, paths } from './schema'

export type { components, paths }
export type Schemas = components['schemas']
export type Book = Schemas['Book']
export type BookDetail = Schemas['BookDetail']
export type Chapter = Schemas['Chapter']
export type Library = Schemas['Library']
export type PageView = Schemas['PageView']
export type ProgressView = Schemas['ProgressView']
export type User = Schemas['User']
export type BookType = Book['type']

/** Error thrown for non-2xx responses, carrying huma's problem detail. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export interface ClientOptions {
  /** Server origin; empty for same-origin (the embedded Web UI). */
  baseUrl?: string
  /** Bearer token for non-browser clients; browsers use the session cookie. */
  token?: string
  /** Called on 401 so the app can redirect to the login page. */
  onUnauthorized?: () => void
  fetch?: typeof fetch
}

/** Creates a typed client. Every call returns data or throws ApiError. */
export function createApi(opts: ClientOptions = {}) {
  const client = createClient<paths>({
    baseUrl: opts.baseUrl ?? '',
    credentials: 'same-origin',
    fetch: opts.fetch,
  })
  const mw: Middleware = {
    onRequest({ request }) {
      if (opts.token) request.headers.set('Authorization', `Bearer ${opts.token}`)
      return request
    },
    onResponse({ response }) {
      if (response.status === 401) opts.onUnauthorized?.()
      return response
    },
  }
  client.use(mw)
  return client
}

export type ApiClient = ReturnType<typeof createApi>

/** Unwraps an openapi-fetch result into data, throwing ApiError on failure. */
export async function unwrap<T>(p: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  const { data, error, response } = await p
  if (error !== undefined || !response.ok) {
    const e = error as { detail?: string; title?: string } | undefined
    throw new ApiError(response.status, e?.detail || e?.title || response.statusText || '请求失败', error)
  }
  return data as T
}

/** URL helpers for binary endpoints used directly by <img> and the reader. */
export const urls = {
  cover: (id: string, base = '') => `${base}/api/books/${encodeURIComponent(id)}/cover`,
  file: (id: string, base = '') => `${base}/api/books/${encodeURIComponent(id)}/file`,
  page: (id: string, n: number, width?: number, base = '') =>
    `${base}/api/books/${encodeURIComponent(id)}/pages/${n}${width ? `?w=${width}` : ''}`,
}
