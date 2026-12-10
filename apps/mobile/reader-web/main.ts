/**
 * The App's reading page: the same engine as the Web (@qingjian/reader over
 * the pinned, patched foliate-js), bundled into one HTML file that the native
 * reader loads in a WebView with the server as its origin. Page turns, swipes
 * and layout all happen here; the native side only hears where the reader is.
 */
// Must run before foliate-js evaluates (older Android WebViews).
import '@qingjian/reader/polyfills'
import 'foliate-js/view.js'
import { Reader, THEMES, type ReaderTheme } from '@qingjian/reader'
import type { FromReader, ReaderConfig, ToReader } from '../src/reader/protocol'

declare global {
  interface Window {
    __QJ__?: ReaderConfig
    __qjCommand?: (cmd: ToReader) => void
    ReactNativeWebView?: { postMessage(data: string): void }
  }
}

const post = (msg: FromReader) => window.ReactNativeWebView?.postMessage(JSON.stringify(msg))
const fail = (e: unknown) =>
  post({ type: 'error', message: e instanceof Error ? `${e.name}: ${e.message}` : String(e) })

// Chromium reports a ResizeObserver that settles in the next frame as an
// error event; it is benign (foliate re-lays out on resize), so drop it.
const benign = (m: unknown) => typeof m === 'string' && m.startsWith('ResizeObserver loop')
window.addEventListener('error', (e) => {
  if (!e.error && benign(e.message)) return
  fail(e.error ?? e.message)
})
window.addEventListener('unhandledrejection', (e) => fail(e.reason))

/**
 * The page behind the book follows the reading theme too, colour scheme
 * included: book iframes get an opaque canvas when their color-scheme differs
 * from the page's (the Web reader does the same).
 */
const paintBackground = (theme: ReaderTheme) => {
  const root = document.documentElement
  root.style.setProperty('--rd-bg', THEMES[theme.name]?.bg ?? THEMES.paper.bg)
  root.style.colorScheme = theme.name === 'night' ? 'dark' : 'light'
}

async function main(cfg: ReaderConfig) {
  const host = document.getElementById('book')!
  const reader = new Reader(host, { theme: cfg.theme, flow: 'paginated', maxInlineSize: 720 })
  paintBackground(cfg.theme)
  reader.on('relocate', (loc) => post({ type: 'relocate', loc }))
  // Left quarter / right quarter turn pages, the middle opens the menu (as on the Web).
  reader.on('tap', ({ x, y }) => {
    if (x < 0.25) void reader.prev()
    else if (x > 0.75) void reader.next()
    else if (y > 0.2 && y < 0.8) post({ type: 'menu' })
  })
  window.__qjCommand = (cmd) => {
    switch (cmd.type) {
      case 'next':
        return void reader.next()
      case 'prev':
        return void reader.prev()
      case 'goTo':
        return void reader.goTo(cmd.target)
      case 'theme':
        paintBackground(cmd.theme)
        return reader.setTheme(cmd.theme)
      case 'highlights':
        return reader.setHighlights(cmd.marks)
      case 'flash':
        return void reader.flash(cmd.cfi)
      case 'clearSelection':
        return reader.clearSelection()
    }
  }
  // Long-press selections and taps on highlights go to the native toolbar.
  reader.on('select', (selection) => post({ type: 'select', selection }))
  reader.on('mark', ({ cfi, rect }) => post({ type: 'mark', cfi, rect }))
  await reader.open(cfg.fileUrl, {
    lastLocation: cfg.lastLocation,
    format: cfg.format,
    headers: { Authorization: `Bearer ${cfg.token}` },
  })
  post({ type: 'ready', toc: reader.toc, fixed: reader.fixedLayout })
  if (cfg.flash) void reader.flash(cfg.flash)
}

if (window.__QJ__) main(window.__QJ__).catch(fail)
else fail(new Error('reader page opened without a configuration'))
