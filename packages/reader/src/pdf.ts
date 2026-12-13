/**
 * PDF books for foliate-js, built on the pdf.js that foliate-js vendors.
 *
 * Adapted from foliate-js `pdf.js` (MIT, John Factotum) so that we can:
 * - stream large files with HTTP Range requests instead of downloading them
 *   whole before the first page shows;
 * - point pdf.js at its WebAssembly decoders (JPEG 2000 / JBIG2 scans) and
 *   colour profiles, which foliate-js does not ship (see vite-plugin.js);
 * - tint pages for the reading themes and render covers at a fixed width.
 */

/* Minimal typings for the parts of pdf.js used here. */
interface Viewport {
  width: number
  height: number
}
interface PDFPage {
  getViewport(opts: { scale: number }): Viewport
  render(opts: { canvasContext: CanvasRenderingContext2D; viewport: Viewport }): { promise: Promise<void> }
  streamTextContent(): ReadableStream
  getTextContent(): Promise<{ items: { str?: string; hasEOL?: boolean }[] }>
  getAnnotations(): Promise<unknown[]>
  cleanup?(): void
}
interface OutlineItem {
  title: string
  dest: unknown
  items: OutlineItem[]
}
export interface PDFDocument {
  numPages: number
  getPage(n: number): Promise<PDFPage>
  getMetadata(): Promise<{ info?: Record<string, unknown>; metadata?: { get(k: string): unknown } } | null>
  getOutline(): Promise<OutlineItem[] | null>
  getDestination(id: string): Promise<unknown[] | null>
  getPageIndex(ref: unknown): Promise<number>
  destroy(): Promise<void>
}
interface RangeTransport {
  requestDataRange(begin: number, end: number): void
  onDataRange(begin: number, chunk: ArrayBuffer): void
}
interface PDFJSLib {
  GlobalWorkerOptions: { workerSrc: string }
  getDocument(params: Record<string, unknown>): { promise: Promise<PDFDocument>; destroy(): Promise<void> }
  PDFDataRangeTransport: new (length: number, initial: ArrayBuffer[]) => RangeTransport
  TextLayer: new (opts: { textContentSource: ReadableStream; container: Element; viewport: Viewport }) => {
    render(): Promise<void>
  }
  AnnotationLayer: new (opts: { page: PDFPage; viewport: Viewport; div: Element; linkService: unknown }) => {
    render(opts: { annotations: unknown[] }): Promise<void>
  }
}

interface Assets {
  lib: PDFJSLib
  /** Shared data: CMaps, fonts, wasm decoders, ICC profiles, layer CSS. */
  root: URL
  css: string
}

/**
 * The pdf.js build foliate-js vendors targets current engines (it calls
 * Promise.withResolvers and Map#getOrInsertComputed without fallbacks).
 * Older engines, such as an Android System WebView that is not updated
 * through the Play Store, get the pdfjs-dist legacy build instead.
 */
export function needsLegacyPDFJS(): boolean {
  const p = Promise as unknown as { withResolvers?: unknown }
  const m = Map.prototype as unknown as { getOrInsertComputed?: unknown }
  return typeof p.withResolvers !== 'function' || typeof m.getOrInsertComputed !== 'function'
}

const assets = new Map<string, Promise<Assets>>()

/** Loads pdf.js (once per base) from the foliate-js copy served at `base`. */
export function loadPDFJS(base = '/foliate/'): Promise<Assets> {
  const root = new URL('vendor/pdfjs/', new URL(base, location.href))
  const code = needsLegacyPDFJS() ? new URL('../pdfjs-legacy/', root) : root
  let p = assets.get(root.href)
  if (!p) {
    p = (async () => {
      await import(/* @vite-ignore */ new URL('pdf.mjs', code).href)
      const lib = (globalThis as unknown as { pdfjsLib: PDFJSLib }).pdfjsLib
      lib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.mjs', code).href
      const text = async (f: string) => (await fetch(new URL(f, root))).text()
      const css = (
        await Promise.all([text('text_layer_builder.css'), text('annotation_layer_builder.css')])
      ).join('\n')
      return { lib, root, css }
    })()
    p.catch(() => assets.delete(root.href))
    assets.set(root.href, p)
  }
  return p
}

/**
 * Registers a pdf.js that is already loaded for the foliate base `base`:
 * the App bundles pdf.js (with its worker running on the main thread) into
 * its offline reading page and ships the shared data (CMaps, fonts, wasm
 * decoders, colour profiles) at `base`vendor/pdfjs/, so nothing is fetched
 * as a module. `css` is the text and annotation layer CSS.
 */
export function providePDFJS(base: string, lib: unknown, css: string): void {
  const root = new URL('vendor/pdfjs/', new URL(base, location.href))
  assets.set(root.href, Promise.resolve({ lib: lib as PDFJSLib, root, css }))
}

/** Common getDocument() options: decoders, fonts and CMaps from our origin. */
const docParams = (a: Assets): Record<string, unknown> => ({
  cMapUrl: new URL('cmaps/', a.root).href,
  cMapPacked: true,
  standardFontDataUrl: new URL('standard_fonts/', a.root).href,
  wasmUrl: new URL('wasm/', a.root).href,
  iccUrl: new URL('iccs/', a.root).href,
  isEvalSupported: false,
  enableXfa: false,
})

/**
 * Opens a PDF. A URL is read with Range requests (the server supports them),
 * so only the pages being viewed are downloaded; a Blob is read by slices.
 */
export async function openPDF(
  source: string | Blob,
  base?: string,
  headers?: Record<string, string>,
): Promise<PDFDocument> {
  const a = await loadPDFJS(base)
  if (typeof source === 'string') {
    return a.lib.getDocument({
      ...docParams(a),
      url: new URL(source, location.href).href,
      withCredentials: false, // same-origin requests send the session cookie anyway
      httpHeaders: headers,
      rangeChunkSize: 256 * 1024,
      disableAutoFetch: true,
      disableStream: true,
    }).promise
  }
  const transport = new a.lib.PDFDataRangeTransport(source.size, [])
  transport.requestDataRange = (begin, end) => {
    void source
      .slice(begin, end)
      .arrayBuffer()
      .then((chunk) => transport.onDataRange(begin, chunk))
  }
  return a.lib.getDocument({ ...docParams(a), range: transport }).promise
}

/** Renders page 1 as a JPEG `width` px wide (for shelf covers). */
export async function renderPDFCover(pdf: PDFDocument, width = 600): Promise<Blob | null> {
  const page = await pdf.getPage(1)
  const vp1 = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: width / vp1.width })
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(viewport.width)
  canvas.height = Math.round(viewport.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  await page.render({ canvasContext: ctx, viewport }).promise
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85))
}

/** Renders the cover of a local PDF file and closes it. */
export async function coverFromPDFFile(file: Blob, base?: string): Promise<Blob | null> {
  const pdf = await openPDF(file, base)
  try {
    return await renderPDFCover(pdf)
  } finally {
    void pdf.destroy()
  }
}

/** How a page is tinted for a reading theme (set on each page document). */
export type PDFTint = 'none' | 'paper' | 'sepia' | 'green' | 'night'

// Pages are white paper: multiply them onto the theme background for the
// light tints, invert (keeping hues) for night.
const tintCSS = `
:root { background: var(--qj-bg, #fff); }
#canvas canvas { display: block; }
:root[data-tint="sepia"] #canvas canvas, :root[data-tint="green"] #canvas canvas { mix-blend-mode: multiply; }
:root[data-tint="night"] #canvas canvas { filter: invert(0.9) hue-rotate(180deg) brightness(0.95); }
`

const pageHTML = (a: Assets, viewport: Viewport) => `<!DOCTYPE html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=${viewport.width}, height=${viewport.height}">
<style>
html, body { margin: 0; padding: 0; }
:root {
  --user-unit: 1;
  --total-scale-factor: calc(var(--scale-factor) * var(--user-unit));
  --scale-round-x: 1px;
  --scale-round-y: 1px;
}
${a.css}
${tintCSS}
</style>
<div id="canvas"></div>
<div class="textLayer"></div>
<div class="annotationLayer"></div>`

async function renderInto(a: Assets, page: PDFPage, doc: Document, zoom: number): Promise<void> {
  const dpr = globalThis.devicePixelRatio || 1
  const scale = zoom * dpr
  const root = doc.documentElement
  root.style.transform = `scale(${1 / dpr})`
  root.style.transformOrigin = 'top left'
  root.style.setProperty('--scale-factor', String(scale))
  const viewport = page.getViewport({ scale })
  // The canvas must belong to the main document, where pdf.js loads fonts.
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  await page.render({ canvasContext: ctx, viewport }).promise
  doc.querySelector('#canvas')?.replaceChildren(doc.adoptNode(canvas))

  const container = doc.querySelector('.textLayer')
  if (container) {
    container.replaceChildren()
    await new a.lib.TextLayer({ textContentSource: page.streamTextContent(), container, viewport }).render()
    // pdf.js appends hidden measuring canvases to the main document.
    for (const c of document.querySelectorAll<HTMLElement>('.hiddenCanvasElement'))
      Object.assign(c.style, {
        position: 'absolute',
        top: '0',
        left: '0',
        width: '0',
        height: '0',
        display: 'none',
      })
    const end = doc.createElement('div')
    end.className = 'endOfContent'
    container.append(end)
  }
  const div = doc.querySelector('.annotationLayer')
  if (div) {
    div.replaceChildren()
    const linkService = {
      goToDestination: () => {},
      getDestinationHash: (dest: unknown) => JSON.stringify(dest),
      addLinkAttributes: (link: HTMLAnchorElement, url: string) => {
        link.href = url
        link.target = '_blank'
        link.rel = 'noopener noreferrer'
      },
    }
    await new a.lib.AnnotationLayer({ page, viewport, div, linkService }).render({
      annotations: await page.getAnnotations(),
    })
  }
}

const tocItem = (item: OutlineItem): Record<string, unknown> => ({
  label: item.title,
  href: JSON.stringify(item.dest),
  subitems: item.items?.length ? item.items.map(tocItem) : null,
})

/** A foliate-js book object for a PDF (fixed layout, one section per page). */
export async function makePDFBook(pdf: PDFDocument, base?: string): Promise<Record<string, unknown>> {
  const a = await loadPDFJS(base)
  const meta = (await pdf.getMetadata().catch(() => null)) ?? {}
  const md = meta.metadata
  const info = meta.info ?? {}
  const outline = await pdf.getOutline().catch(() => null)
  const urls = new Map<
    number,
    Promise<{ src: string; onZoom: (o: { doc: Document; scale: number }) => void }>
  >()

  const load = (i: number) => {
    let p = urls.get(i)
    if (!p) {
      p = pdf.getPage(i + 1).then((page) => {
        const vp = page.getViewport({ scale: 1 })
        const src = URL.createObjectURL(new Blob([pageHTML(a, vp)], { type: 'text/html' }))
        // fxl calls onZoom on every layout pass; skip repeats at the same scale.
        const rendered = new WeakMap<Document, number>()
        const onZoom = ({ doc, scale }: { doc: Document; scale: number }) => {
          if (rendered.get(doc) === scale) return
          rendered.set(doc, scale)
          void renderInto(a, page, doc, scale).catch((e: unknown) => console.warn('pdf render', e))
        }
        return { src, onZoom }
      })
      urls.set(i, p)
    }
    return p
  }

  const resolve = async (href: string) => {
    const parsed: unknown = JSON.parse(href)
    const dest = typeof parsed === 'string' ? await pdf.getDestination(parsed) : (parsed as unknown[])
    return pdf.getPageIndex(dest?.[0])
  }

  return {
    rendition: { layout: 'pre-paginated' },
    metadata: {
      title: md?.get('dc:title') ?? info.Title,
      author: md?.get('dc:creator') ?? info.Author,
      language: md?.get('dc:language'),
    },
    toc: outline?.map(tocItem) ?? [],
    sections: Array.from({ length: pdf.numPages }, (_, i) => ({ id: i, load: () => load(i), size: 1000 })),
    isExternal: (uri: string) => /^\w+:/i.test(uri),
    resolveHref: async (href: string) => ({ index: await resolve(href) }),
    splitTOCHref: async (href: string) => [await resolve(href), null],
    getTOCFragment: (doc: Document) => doc.documentElement,
    getCover: () => renderPDFCover(pdf),
    // AI 教学 reads the book's text page by page (scans have none).
    pageText: async (i: number) => {
      const page = await pdf.getPage(i + 1)
      const { items } = await page.getTextContent()
      return items
        .map((it) => (it.str ?? '') + (it.hasEOL ? '\n' : ''))
        .join('')
        .replace(/[ \t]+/g, ' ')
        .trim()
    },
    destroy: () => {
      for (const p of urls.values()) void p.then(({ src }) => URL.revokeObjectURL(src))
      void pdf.destroy()
    },
  }
}
