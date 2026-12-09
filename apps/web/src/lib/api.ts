import { ApiError, createApi, unwrap } from '@qingjian/api'

let onUnauthorized: () => void = () => {}

/** Registers what happens when the session expires (set by the router). */
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorized = fn
}

/** Same-origin client: the Go server serves both the Web UI and /api. */
export const api = createApi({ onUnauthorized: () => onUnauthorized() })

export { ApiError, unwrap }

export const isUnauthorized = (e: unknown): boolean => e instanceof ApiError && e.status === 401

export const errorMessage = (e: unknown, fallback = '出了点问题，请重试'): string =>
  e instanceof ApiError ? e.message : e instanceof Error && e.message ? e.message : fallback
