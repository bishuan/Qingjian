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
export type BookFormat = Book['format']
export type UploadResult = Schemas['UploadOutputBody']
export type UploadSettings = Schemas['UploadSettingsOutputBody']
export type UploadTarget = Schemas['UploadTarget']
export type DirListing = Schemas['DirListingOutputBody']
export type DirEntry = Schemas['DirEntry']
export type Annotation = Schemas['Annotation']
export type AnnotationKind = Annotation['kind']
export type HighlightColor = Annotation['color']
export type AnnotationInput = Schemas['AnnotationInput']
export type Idea = Schemas['Idea']
export type IdeaInput = Schemas['IdeaInput']
export type AISettings = Schemas['AISettings']
export type AIMessage = Schemas['AIMessage']
export type AITestResult = Schemas['AITestOutputBody']
export type TTSSettings = Schemas['TTSSettings']
export type TTSTestResult = Schemas['TTSTestOutputBody']
export type SyncChange = Schemas['SyncChange']
export type SyncPull = Schemas['SyncPullOutputBody']
export type SyncPushItem = Schemas['SyncPushItem']
export type SyncPushResult = Schemas['SyncPushResult']
export type SyncPush = Schemas['SyncPushOutputBody']
export type SyncEntity = SyncChange['entity']
export type ShelfGroup = Schemas['Group']
export type PrefValue = Schemas['PrefValue']
export type SyncReading = Schemas['SyncReading']

/** Options of the Markdown exports (F-NT-05). */
export interface ExportOptions {
  /** One book; omit for all books. */
  bookId?: string
  lang?: 'zh-CN' | 'en'
  /** Minutes east of UTC for the dates; defaults to this device's zone. */
  tzOffset?: number
}

const exportQuery = (o: ExportOptions = {}): string => {
  const q = new URLSearchParams()
  if (o.bookId) q.set('bookId', o.bookId)
  if (o.lang) q.set('lang', o.lang)
  q.set('tzOffset', String(o.tzOffset ?? -new Date().getTimezoneOffset()))
  return q.toString()
}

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
    // Neither hook returns its argument: openapi-fetch checks a returned value
    // with `instanceof Response`, which fails for fetch implementations whose
    // Response is another class (React Native / expo/fetch). Returning nothing
    // keeps the original (mutated) request and response.
    onRequest({ request }) {
      if (opts.token) request.headers.set('Authorization', `Bearer ${opts.token}`)
    },
    onResponse({ response }) {
      if (response.status === 401) opts.onUnauthorized?.()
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
  /** AI 助读 stream (POST, Server-Sent Events). */
  aiChat: (base = '') => `${base}/api/ai/chat`,
  /** 听书 cloud voice: one sentence in, audio out (POST). */
  ttsSpeak: (base = '') => `${base}/api/tts/speak`,
  page: (id: string, n: number, width?: number, base = '') =>
    `${base}/api/books/${encodeURIComponent(id)}/pages/${n}${width ? `?w=${width}` : ''}`,
  upload: (base = '') => `${base}/api/books/upload`,
  /** Highlights and notes as Markdown (one book or all). */
  exportAnnotations: (o: ExportOptions = {}, base = '') => `${base}/api/annotations/export?${exportQuery(o)}`,
  /** Ideas as Markdown. */
  exportIdeas: (o: ExportOptions = {}, base = '') => `${base}/api/ideas/export?${exportQuery(o)}`,
}

export interface UploadOptions {
  baseUrl?: string
  token?: string
  /** Bytes of the request body sent so far, and its total size. */
  onProgress?: (loaded: number, total: number) => void
  signal?: AbortSignal
  /** Injectable for tests and non-browser runtimes. */
  xhr?: () => XMLHttpRequest
  /**
   * 系列导入: file the book in this series of the import library, under the
   * middle level the user named (a 卷, a 季, a character), as
   * <series>/<volume>/<file>. Omitted: a standalone book.
   */
  series?: string
  volume?: string
}

/** Thrown when an upload is cancelled through its AbortSignal. */
export class UploadAbortedError extends Error {
  constructor() {
    super('upload aborted')
    this.name = 'UploadAbortedError'
  }
}

/**
 * Uploads one book file as multipart/form-data. Uses XMLHttpRequest because
 * fetch() cannot report upload progress. Resolves with the indexed book and
 * whether it was newly created or already on the shelf; rejects with ApiError
 * (status 0 for network failures) or UploadAbortedError.
 */
export function uploadBook(file: Blob, filename: string, opts: UploadOptions = {}): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new UploadAbortedError())
    const xhr = opts.xhr ? opts.xhr() : new XMLHttpRequest()
    xhr.open('POST', urls.upload(opts.baseUrl ?? ''))
    xhr.withCredentials = !!opts.baseUrl
    xhr.responseType = 'text'
    xhr.setRequestHeader('Accept', 'application/json')
    if (opts.token) xhr.setRequestHeader('Authorization', `Bearer ${opts.token}`)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(e.loaded, e.total)
    }
    const onAbort = () => xhr.abort()
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    const done = () => opts.signal?.removeEventListener('abort', onAbort)
    xhr.onload = () => {
      done()
      let body: unknown
      try {
        body = xhr.responseText ? JSON.parse(xhr.responseText) : undefined
      } catch {
        body = undefined
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body as UploadResult)
      const e = body as { detail?: string; title?: string } | undefined
      reject(new ApiError(xhr.status, e?.detail || e?.title || xhr.statusText || '上传失败', body))
    }
    xhr.onerror = () => {
      done()
      reject(new ApiError(0, '网络连接失败'))
    }
    xhr.onabort = () => {
      done()
      reject(new UploadAbortedError())
    }
    const form = new FormData()
    // The server reads the fields that come before the file.
    if (opts.series) {
      form.append('series', opts.series)
      if (opts.volume) form.append('volume', opts.volume)
    }
    form.append('file', file, filename)
    xhr.send(form)
  })
}
