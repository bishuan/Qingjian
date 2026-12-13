/**
 * The App's reading page: the same engine as the Web (@qingjian/reader over
 * the pinned, patched foliate-js) plus pdf.js, bundled into one HTML file
 * that ships in the APK as an Android asset. It works offline: the book is
 * read from the phone's storage (file:// XMLHttpRequest, or streamed in by
 * the native side when that is not allowed; see frames.ts for the book's
 * own frames when the page has no usable origin), TXT books are converted to
 * EPUB here (GBK / Big5 decoding needs the WebView's TextDecoder) and PDFs
 * render through the bundled pdf.js. Page turns, swipes and layout all
 * happen here; the native side only hears where the reader is.
 */
// Must run before foliate-js evaluates (older Android WebViews).
import '@qingjian/reader/polyfills'
import 'foliate-js/view.js'
import { TTS } from 'foliate-js/tts.js'
import { textWalker } from 'foliate-js/text-walker.js'
import { collapse, compare } from 'foliate-js/epubcfi.js'
import { txtToEPUB } from '@qingjian/core/formats'
import { Reader, THEMES, providePDFJS, provideTTS, type ReaderTheme, type TTSModules } from '@qingjian/reader'
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'
// Defines globalThis.pdfjsWorker: pdf.js then runs its worker on this thread
// (no module worker has to be loaded from a file:// page).
import 'pdfjs-dist/legacy/build/pdf.worker.mjs'
import annotationCSS from 'foliate-js/vendor/pdfjs/annotation_layer_builder.css?raw'
import textCSS from 'foliate-js/vendor/pdfjs/text_layer_builder.css?raw'
import {
  fromBase64,
  FOLIATE_BASE,
  type FromReader,
  type ReaderConfig,
  type ToReader,
} from '../src/reader/protocol'
import { probeBlobFrames, useSrcdocFrames } from './frames'

declare global {
  interface Window {
    __qjCommand?: (cmd: ToReader) => void
    ReactNativeWebView?: { postMessage(data: string): void }
  }
}

providePDFJS(FOLIATE_BASE, pdfjsLib, `${textCSS}\n${annotationCSS}`)
// 听书: foliate's sentence splitting is bundled in (no module is fetched from file://).
provideTTS({ TTS, textWalker, compare, collapse } as TTSModules)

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

/** Reads a file:// URI (allowed for this page: it is a file:// page with file access). */
function readFile(uri: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('GET', uri)
    xhr.responseType = 'blob'
    // A file:// request reports status 0 on success.
    xhr.onload = () =>
      (xhr.status === 0 || xhr.status === 200) && xhr.response instanceof Blob && xhr.response.size > 0
        ? resolve(xhr.response)
        : reject(new Error(`cannot read the book file (status ${xhr.status})`))
    xhr.onerror = () => reject(new Error('cannot read the book file'))
    xhr.send()
  })
}

/** The file as streamed by the native side (`chunk` commands after `needFile`). */
let streamed: { parts: Uint8Array[]; done: (b: Blob) => void } | null = null
function receiveFile(): Promise<Blob> {
  return new Promise((done) => {
    streamed = { parts: [], done }
    post({ type: 'needFile' })
  })
}

const MIME: Record<string, string> = {
  epub: 'application/epub+zip',
  pdf: 'application/pdf',
  mobi: 'application/x-mobipocket-ebook',
  azw3: 'application/vnd.amazon.ebook',
  fb2: 'application/x-fictionbook+xml',
  cbz: 'application/vnd.comicbook+zip',
}

const blobToBase64 = (b: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''))
    r.onerror = () => reject(r.error ?? new Error('cover'))
    r.readAsDataURL(b)
  })

let reader: Reader | null = null

async function open(cfg: ReaderConfig) {
  const host = document.getElementById('book')!
  const r = new Reader(host, {
    theme: cfg.theme,
    flow: 'paginated',
    maxInlineSize: 720,
    foliateBase: FOLIATE_BASE,
  })
  reader = r
  paintBackground(cfg.theme)
  r.on('relocate', (loc) => post({ type: 'relocate', loc }))
  // Left quarter / right quarter turn pages, the middle opens the menu (as on the Web).
  r.on('tap', ({ x, y }) => {
    if (x < 0.25) void r.prev()
    else if (x > 0.75) void r.next()
    else if (y > 0.2 && y < 0.8) post({ type: 'menu' })
  })
  // Long-press selections and taps on highlights go to the native toolbar.
  r.on('select', (selection) => post({ type: 'select', selection }))
  r.on('mark', ({ cfi, rect }) => post({ type: 'mark', cfi, rect }))

  const t0 = performance.now()
  // Safe mode (the native side's retry after a failed open): no file:// read,
  // no blob: frames — the two things a WebView without file access breaks.
  const blobFrames = !cfg.safe && (await probeBlobFrames())
  if (!blobFrames) useSrcdocFrames(fail)
  let blob: Blob
  let via: 'xhr' | 'bridge' = 'xhr'
  try {
    if (cfg.safe) throw new Error('safe mode')
    blob = await readFile(cfg.file)
  } catch {
    via = 'bridge'
    blob = await receiveFile()
  }
  post({
    type: 'loaded',
    bytes: blob.size,
    via,
    frames: blobFrames ? 'blob' : 'srcdoc',
    ms: Math.round(performance.now() - t0),
  })

  let book: File
  if (cfg.format === 'txt') {
    const epub = txtToEPUB(new Uint8Array(await blob.arrayBuffer()), cfg.name)
    book = new File([epub as BlobPart], 'book.epub', { type: MIME.epub })
  } else {
    book = new File([blob], `book.${cfg.format}`, { type: MIME[cfg.format] ?? '' })
  }
  await r.open(book, { lastLocation: cfg.lastLocation, format: cfg.format === 'pdf' ? 'pdf' : undefined })
  post({ type: 'ready', toc: r.toc, fixed: r.fixedLayout })
  if (cfg.flash) void r.flash(cfg.flash)
  if (cfg.wantCover) {
    const cover = await r.cover().catch(() => null)
    if (cover) post({ type: 'cover', data: await blobToBase64(cover) })
  }
}

window.__qjCommand = (cmd) => {
  if (cmd.type === 'open') {
    if (!reader) open(cmd.config).catch(fail)
    return
  }
  if (cmd.type === 'chunk') {
    if (!streamed) return
    streamed.parts.push(fromBase64(cmd.data))
    if (cmd.last) {
      const s = streamed
      streamed = null
      s.done(new Blob(s.parts as BlobPart[]))
    }
    return
  }
  const r = reader
  if (!r) return
  switch (cmd.type) {
    case 'next':
      return void r.next()
    case 'prev':
      return void r.prev()
    case 'goTo':
      return void r.goTo(cmd.target)
    case 'theme':
      paintBackground(cmd.theme)
      return r.setTheme(cmd.theme)
    case 'highlights':
      return r.setHighlights(cmd.marks)
    case 'flash':
      return void r.flash(cmd.cfi)
    case 'clearSelection':
      return r.clearSelection()
    case 'sectionText':
      return post({ type: 'sectionText', id: cmd.id, text: r.sectionText(cmd.max) })
    case 'bookSection': {
      const { id, index } = cmd
      void r.sectionPlain(index).then(
        (s) => post({ type: 'bookSection', id, ...s }),
        (e: unknown) => {
          // Not a page error: the App counts the section as empty.
          console.warn('bookSection', e)
          post({ type: 'bookSection', id, index, total: 0, chapter: '', text: '', cfi: '' })
        },
      )
      return
    }
    case 'ttsSegments': {
      const { id, section, from, after, max } = cmd
      void r.ttsBatch({ section, from, after, max }).then(
        (batch) => post({ type: 'ttsSegments', id, batch }),
        (e: unknown) => {
          // Not a page error: the App falls back to "nothing to read".
          console.warn('ttsSegments', e)
          post({ type: 'ttsSegments', id, batch: null })
        },
      )
      return
    }
    case 'ttsMark':
      void r.speak(cmd.cfi).then(
        (shown) => post({ type: 'ttsMarked', cfi: cmd.cfi, shown }),
        () => post({ type: 'ttsMarked', cfi: cmd.cfi, shown: false }),
      )
      return
  }
}

post({ type: 'boot' })
