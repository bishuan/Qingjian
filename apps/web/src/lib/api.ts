import { ApiError, createApi, unwrap, urls } from '@qingjian/api'

let onUnauthorized: () => void = () => {}

/** Registers what happens when the session expires (set by the router). */
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn
}

/** Same-origin client: the Go server serves both the Web UI and /api. */
export const api = createApi({ onUnauthorized: () => onUnauthorized() })

export { ApiError, unwrap }

/** Uploads a client-rendered cover for a book that has none (PDF). */
export async function putCover(bookId: string, image: Blob): Promise<void> {
  const res = await fetch(urls.cover(bookId), {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': image.type || 'image/jpeg' },
    body: image,
  })
  // 409: another device already provided one.
  if (!res.ok && res.status !== 409) throw new ApiError(res.status, res.statusText || 'cover upload failed')
}

export const isUnauthorized = (e: unknown): boolean => e instanceof ApiError && e.status === 401

export const errorMessage = (e: unknown, fallback = '出了点问题，请重试'): string =>
  e instanceof ApiError ? e.message : e instanceof Error && e.message ? e.message : fallback
