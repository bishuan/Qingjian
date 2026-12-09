/**
 * Messages between the native reader screen and the standalone reader page
 * (reader-web/, the shared @qingjian/reader engine running in a WebView).
 * Page turning happens inside the page; it only reports where the reader is.
 */
import type { Location, ReaderTheme, TOCItem } from '@qingjian/reader'

/** Injected into the page before its script runs (window.__QJ__). */
export interface ReaderConfig {
  /** Book file, relative to the page origin (the server). */
  fileUrl: string
  /** Bearer token for the file request. */
  token: string
  format: string
  lastLocation: string | null
  theme: ReaderTheme
}

export type FromReader =
  | { type: 'ready'; toc: TOCItem[]; fixed: boolean }
  | { type: 'relocate'; loc: Location }
  /** A tap in the middle of the page: toggle the menu. */
  | { type: 'menu' }
  | { type: 'error'; message: string }

export type ToReader =
  | { type: 'next' }
  | { type: 'prev' }
  | { type: 'goTo'; target: string }
  | { type: 'theme'; theme: ReaderTheme }

/** JavaScript that delivers a command to the page (WebView.injectJavaScript). */
export const commandScript = (cmd: ToReader): string =>
  `window.__qjCommand && window.__qjCommand(${JSON.stringify(cmd)}); true;`

/** Parses a WebView message; null for anything that is not ours. */
export function parseMessage(data: string): FromReader | null {
  try {
    const m = JSON.parse(data) as { type?: unknown }
    return m && typeof m.type === 'string' ? (m as FromReader) : null
  } catch {
    return null
  }
}

/**
 * The reader page with its configuration filled in. JSON is made safe for an
 * inline <script> (no "</script>" or HTML comment openers can end it early).
 */
export function readerDocument(template: string, cfg: ReaderConfig): string {
  const json = JSON.stringify(cfg)
    .replace(/</g, '\\u003c')
    .replace(/\u2028|\u2029/g, '')
  return template.replace('/*__QJ_CONFIG__*/', () => `window.__QJ__ = ${json};`)
}
