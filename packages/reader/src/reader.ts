import { injectCSP, isHTMLType } from './csp'
import { loadFoliate, type FoliateLocation, type FoliateTOCItem, type FoliateView } from './foliate'
import { makePDFBook, openPDF, type PDFTint } from './pdf'
import { DEFAULT_THEME, THEMES, themeCSS, type Flow, type ReaderTheme } from './theme'

export interface TOCItem {
  label: string
  href: string
  depth: number
}

export interface Location {
  /** EPUB CFI of the first visible position — the canonical locator. */
  cfi: string
  /** 0..1 through the whole book. */
  fraction: number
  /** Current TOC entry label, if any. */
  chapter: string
  /** Current TOC entry href, if any. */
  chapterHref: string
  /**
   * Page numbers: real pages for fixed-layout books (PDF), otherwise
   * foliate "locations" of 1500 characters each.
   */
  page: number
  totalPages: number
  /** Estimated minutes left in the section / book (at foliate's default speed). */
  minutesLeftInSection: number
}

export interface ReaderEvents {
  relocate: Location
  load: { index: number }
  /** A click/tap inside the book, in container coordinates (0..1). */
  tap: { x: number; y: number }
  /** A key pressed while focus is inside the book iframe. */
  key: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }
  select: { text: string; cfi: string | null }
}

export interface OpenOptions {
  /** CFI to resume from. */
  lastLocation?: string | null
  /** Book format from the server (`pdf` opens through pdf.js with Range requests). */
  format?: string
  /**
   * Extra request headers for a URL source, e.g. `Authorization: Bearer …`
   * for clients without the session cookie (the App's WebView).
   */
  headers?: Record<string, string>
}

/** Zoom of a fixed-layout (PDF) book: fit modes or an absolute scale (1 = 100%). */
export type Zoom = 'fit-page' | 'fit-width' | number
/** Two pages side by side when the window is wide enough, or always one. */
export type Spread = 'auto' | 'none'

const ZOOM_MIN = 0.25
const ZOOM_MAX = 5

export interface ReaderOptions {
  /** Where the foliate-js files are served (default `/foliate/`). */
  foliateBase?: string
  theme?: ReaderTheme
  flow?: Flow
  /** Max column width in px (DRD: 680 on the Web). */
  maxInlineSize?: number
}

type Listener<K extends keyof ReaderEvents> = (detail: ReaderEvents[K]) => void

/**
 * The reading engine. Wraps foliate-js behind a small, stable API so the app
 * never depends on foliate-js internals (技术方案 §6.1, §16).
 */
export class Reader {
  readonly element: HTMLElement
  #view: FoliateView | null = null
  #theme: ReaderTheme
  #flow: Flow
  #maxInlineSize: number
  #foliateBase: string
  #listeners = new Map<keyof ReaderEvents, Set<Listener<never>>>()
  #location: Location | null = null
  /** The renderer's own relocate detail, seen before foliate's summary. */
  #raw: { index: number; fraction?: number; size?: number } | null = null
  #zoom: Zoom = 'fit-page'
  #spread: Spread = 'auto'

  constructor(container: HTMLElement, opts: ReaderOptions = {}) {
    this.element = container
    this.#theme = opts.theme ?? DEFAULT_THEME
    this.#flow = opts.flow ?? 'paginated'
    this.#maxInlineSize = opts.maxInlineSize ?? 680
    this.#foliateBase = opts.foliateBase ?? '/foliate/'
  }

  on<K extends keyof ReaderEvents>(event: K, fn: Listener<K>): () => void {
    let set = this.#listeners.get(event)
    if (!set) this.#listeners.set(event, (set = new Set()))
    set.add(fn as Listener<never>)
    return () => set.delete(fn as Listener<never>)
  }

  #emit<K extends keyof ReaderEvents>(event: K, detail: ReaderEvents[K]): void {
    this.#listeners.get(event)?.forEach((fn) => (fn as Listener<K>)(detail))
  }

  /** Opens a book from a URL, Blob or File and resumes at lastLocation. */
  async open(source: string | Blob | File, opts: OpenOptions = {}): Promise<void> {
    await loadFoliate(this.#foliateBase)
    this.close()
    const view = document.createElement('foliate-view') as FoliateView
    view.style.cssText = 'display:block;width:100%;height:100%'
    this.element.append(view)
    this.#view = view

    let input: string | Blob | File | Record<string, unknown> = source
    if (opts.format === 'pdf') {
      input = await makePDFBook(await openPDF(source, this.#foliateBase, opts.headers), this.#foliateBase)
      if (this.#spread === 'none') (input.rendition as Record<string, unknown>).spread = 'none'
    } else if (typeof source === 'string') {
      // Fetch ourselves (same-origin, with the session cookie) and pass a File
      // so foliate-js picks the right parser from the name/type.
      const res = await fetch(source, { credentials: 'same-origin', headers: opts.headers })
      if (!res.ok) throw new Error(`无法下载书籍（${res.status}）`)
      const type = res.headers.get('Content-Type')?.split(';')[0] ?? ''
      const name = /\.\w+$/.test(source) ? source : `book${extForType(type)}`
      input = new File([await res.blob()], name, { type })
    }

    await view.open(input as Blob)
    // Inject the book CSP into every (X)HTML resource before it is rendered.
    view.book.transformTarget?.addEventListener('data', (e: Event) => {
      const detail = (e as CustomEvent<{ data: unknown; type: string }>).detail
      if (!isHTMLType(detail.type)) return
      detail.data = Promise.resolve(detail.data).then((d) =>
        typeof d === 'string' ? injectCSP(d, detail.type) : d,
      )
    })
    // foliate's progress is the END of the visible page; keep the renderer's
    // detail (a capture listener on the target runs before foliate's) so the
    // position can be reported from the start of the page instead.
    view.renderer.addEventListener(
      'relocate',
      (e: Event) => {
        this.#raw = (e as CustomEvent<{ index: number; fraction?: number; size?: number }>).detail
      },
      { capture: true },
    )
    view.addEventListener('relocate', (e: Event) =>
      this.#onRelocate((e as CustomEvent<FoliateLocation>).detail),
    )
    view.addEventListener('load', (e: Event) =>
      this.#onLoad((e as CustomEvent<{ doc: Document; index: number }>).detail),
    )
    this.#applyLayout()
    this.#applyTheme()
    this.#applyZoom()
    await view.init({ lastLocation: opts.lastLocation ?? null, showTextStart: !opts.lastLocation })
  }

  get metadata(): { title: string; language: string } {
    const m = this.#view?.book.metadata
    return { title: langString(m?.title), language: [m?.language].flat()[0] ?? '' }
  }

  /** Flattened table of contents. */
  get toc(): TOCItem[] {
    const out: TOCItem[] = []
    const walk = (items: FoliateTOCItem[] | undefined, depth: number) => {
      for (const it of items ?? []) {
        out.push({ label: (it.label ?? '').trim(), href: it.href, depth })
        walk(it.subitems, depth + 1)
      }
    }
    walk(this.#view?.book.toc, 0)
    return out
  }

  get location(): Location | null {
    return this.#location
  }

  /** Whether pages have a fixed layout (PDF, fixed-layout EPUB, comics). */
  get fixedLayout(): boolean {
    return this.#view?.book.rendition?.layout === 'pre-paginated'
  }

  /** Renders the first page or the book's cover image, if the format can. */
  async cover(): Promise<Blob | null> {
    return (await this.#view?.book.getCover?.()) ?? null
  }

  get zoom(): Zoom {
    return this.#zoom
  }

  /** Sets the zoom of a fixed-layout book. */
  setZoom(zoom: Zoom): void {
    this.#zoom = typeof zoom === 'number' ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom)) : zoom
    this.#applyZoom()
  }

  /** Zooms in (> 1) or out (< 1) relative to the current scale. */
  zoomBy(factor: number): void {
    this.setZoom(this.#currentScale() * factor)
  }

  /** The scale currently in effect, measured from the rendered page. */
  #currentScale(): number {
    if (typeof this.#zoom === 'number') return this.#zoom
    const doc = this.#view?.renderer?.getContents?.()[0]?.doc
    const frame = doc?.defaultView?.frameElement as HTMLElement | null | undefined
    const meta = doc?.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? ''
    const width = Number(/width=([\d.]+)/.exec(meta)?.[1])
    const shown = frame?.getBoundingClientRect().width
    return width && shown ? shown / width : 1
  }

  get spread(): Spread {
    return this.#spread
  }

  /** Shows one page or two side by side (fixed layout only). */
  async setSpread(spread: Spread): Promise<void> {
    if (spread === this.#spread) return
    this.#spread = spread
    const view = this.#view
    if (!view || !this.fixedLayout) return
    const rendition = (view.book.rendition ??= {}) as { spread?: string }
    rendition.spread = spread === 'none' ? 'none' : undefined
    const index = view.lastLocation?.section?.current ?? 0
    // Re-split the pages into spreads, then force a fresh render: the renderer
    // skips a jump to the spread number it already shows.
    const r = view.renderer as unknown as {
      open(b: unknown): void
      goToSpread(i: number, side: string, reason?: string): Promise<void>
    }
    r.open(view.book)
    const other = index > 0 ? 0 : Math.min(1, view.book.sections.length - 1)
    await r.goToSpread(other, 'left')
    await view.goTo(index)
  }

  /** Goes to a CFI, an href or a section index. */
  async goTo(target: string | number): Promise<void> {
    await this.#view?.goTo(target)
  }

  async goToFraction(fraction: number): Promise<void> {
    await this.#view?.goToFraction(Math.min(Math.max(fraction, 0), 1))
  }

  async next(): Promise<void> {
    await this.#view?.next()
  }

  async prev(): Promise<void> {
    await this.#view?.prev()
  }

  setTheme(theme: ReaderTheme): void {
    this.#theme = theme
    this.#applyTheme()
  }

  setLayout(opts: { flow?: Flow; maxInlineSize?: number }): void {
    if (opts.flow) this.#flow = opts.flow
    if (opts.maxInlineSize) this.#maxInlineSize = opts.maxInlineSize
    this.#applyLayout()
  }

  close(): void {
    this.#view?.close()
    this.#view?.remove()
    this.#view = null
    this.#location = null
  }

  destroy(): void {
    this.close()
    this.#listeners.clear()
  }

  #applyTheme(): void {
    const r = this.#view?.renderer
    r?.setStyles?.(themeCSS(this.#theme))
    this.element.style.setProperty('--rd-bg', THEMES[this.#theme.name].bg)
    for (const { doc } of r?.getContents?.() ?? []) this.#tint(doc)
  }

  /** Tints a fixed-layout page for the reading theme (PDF pages are white). */
  #tint(doc: Document | undefined): void {
    if (!doc?.documentElement || !this.fixedLayout) return
    const tint: PDFTint = this.#theme.name
    doc.documentElement.dataset.tint = tint
    doc.documentElement.style.setProperty('--qj-bg', THEMES[this.#theme.name].bg)
  }

  #applyZoom(): void {
    const r = this.#view?.renderer
    if (!r || !this.fixedLayout) return
    r.setAttribute('zoom', String(this.#zoom))
    // Keep zoomed-in pages scrollable to their left/top edges.
    r.style.justifyContent = 'safe center'
    r.style.alignItems = 'safe center'
  }

  #applyLayout(): void {
    const r = this.#view?.renderer
    if (!r) return
    r.setAttribute('flow', this.#flow)
    r.setAttribute('max-inline-size', `${this.#maxInlineSize}px`)
    r.setAttribute('max-column-count', '1')
    r.setAttribute('gap', '6%')
    r.setAttribute('margin', '40px')
  }

  #onRelocate(d: FoliateLocation): void {
    const fixed = this.fixedLayout && !!d.section
    const raw = this.#raw
    const sizes = this.#view?.book.sections.map((x) => (x.linear !== 'no' && (x.size ?? 0) > 0 ? x.size! : 0))
    const fraction = fixed
      ? pageFraction(d.section!.current, d.section!.total)
      : raw && sizes
        ? startFraction(sizes, raw.index, raw.fraction ?? 0, raw.size ?? 0)
        : (d.fraction ?? 0)
    const loc: Location = {
      cfi: d.cfi ?? '',
      fraction,
      chapter: (d.tocItem?.label ?? '').trim(),
      chapterHref: d.tocItem?.href ?? '',
      page: (fixed ? d.section!.current : (d.location?.current ?? 0)) + 1,
      totalPages: fixed ? d.section!.total : (d.location?.total ?? 0),
      minutesLeftInSection: Math.max(0, Math.round(d.time?.section ?? 0)),
    }
    this.#location = loc
    this.#emit('relocate', loc)
  }

  #onLoad({ doc, index }: { doc: Document; index: number }): void {
    this.#tint(doc)
    const frame = doc.defaultView?.frameElement as HTMLElement | null
    doc.addEventListener('click', (e: MouseEvent) => {
      if (e.defaultPrevented || (e.target as Element | null)?.closest?.('a[href]')) return
      const sel = doc.getSelection()
      if (sel && !sel.isCollapsed) return
      const box = this.element.getBoundingClientRect()
      const fr = frame?.getBoundingClientRect()
      const x = (fr ? fr.left : box.left) + e.clientX - box.left
      const y = (fr ? fr.top : box.top) + e.clientY - box.top
      this.#emit('tap', { x: box.width ? x / box.width : 0.5, y: box.height ? y / box.height : 0.5 })
    })
    doc.addEventListener('keydown', (e: KeyboardEvent) =>
      this.#emit('key', { key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey }),
    )
    doc.addEventListener('selectionchange', () => {
      const sel = doc.getSelection()
      const text = sel?.toString().trim() ?? ''
      if (text) this.#emit('select', { text, cfi: null })
    })
    this.#emit('load', { index })
  }
}

/**
 * Progress at the start of page `index` (0-based) of `total`; the last page
 * counts as finished.
 */
export const pageFraction = (index: number, total: number): number =>
  total <= 1 || index >= total - 1 ? 1 : Math.max(0, index) / total

/**
 * Progress through a reflowable book at the START of what is visible: the
 * characters before the current section plus the visible page's start within
 * it, over the whole book. `sizes` are section sizes (0 for non-linear
 * sections), `fraction` the page start within section `index`, `size` the
 * page's share of the section. Seeing the end of the last section is 100%.
 * foliate-js reports the end of the page instead, which on long sections
 * (converted TXT) is visibly ahead of the reader.
 */
export function startFraction(sizes: number[], index: number, fraction: number, size = 0): number {
  const total = sizes.reduce((a, b) => a + b, 0)
  if (total <= 0 || index < 0 || index >= sizes.length) return 0
  const last = sizes.findLastIndex((x) => x > 0)
  if (index >= last && fraction + size >= 1 - 1e-6) return 1
  const before = sizes.slice(0, index).reduce((a, b) => a + b, 0)
  const f = (before + Math.min(Math.max(fraction, 0), 1) * (sizes[index] ?? 0)) / total
  return Math.min(Math.max(f, 0), 1)
}

const langString = (x: unknown): string => {
  if (!x) return ''
  if (typeof x === 'string') return x
  if (typeof x === 'object') return String(Object.values(x as Record<string, unknown>)[0] ?? '')
  return String(x)
}

const extForType = (type: string): string =>
  ({
    'application/epub+zip': '.epub',
    'application/pdf': '.pdf',
    'application/vnd.comicbook+zip': '.cbz',
    'application/x-mobipocket-ebook': '.mobi',
  })[type] ?? '.epub'
