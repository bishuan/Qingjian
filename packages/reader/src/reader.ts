import { injectCSP, isHTMLType } from './csp'
import { loadFoliate, type FoliateLocation, type FoliateTOCItem, type FoliateView } from './foliate'
import { makePDFBook, openPDF, type PDFTint } from './pdf'
import { DEFAULT_THEME, THEMES, themeCSS, type Flow, type ReaderTheme } from './theme'
import {
  MAX_SENTENCE,
  loadTTS,
  markNames,
  segmentFractions,
  speakable,
  splitPoints,
  startIndex,
  type TTSBatch,
  type TTSRequest,
} from './tts'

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

/** A box in the reader container's coordinates (CSS px). */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Text the reader selected in the book. */
export interface TextSelection {
  text: string
  /** EPUB CFI range of the selection. */
  cfi: string
  /** TOC label where the selection is. */
  chapter: string
  /** 0..1 through the book (orders notes). */
  fraction: number
  /** Where the selection is, for placing a toolbar. */
  rect: Rect
}

/** A highlight drawn in the book (marker style, DRD §7.3.3). */
export interface HighlightMark {
  cfi: string
  /** CSS colour of the marker. */
  color: string
  /** Has a note: also drawn with a dashed reference line. */
  note?: boolean
}

export interface ReaderEvents {
  relocate: Location
  load: { index: number }
  /** A click/tap inside the book, in container coordinates (0..1). */
  tap: { x: number; y: number }
  /** A key pressed while focus is inside the book iframe. */
  key: { key: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }
  /** The selection settled (null: it was cleared). */
  select: TextSelection | null
  /** A drawn highlight was clicked or tapped. */
  mark: { cfi: string; rect: Rect }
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
  /** Highlights to draw, by CFI. */
  #marks = new Map<string, HighlightMark>()
  /** CFI being flashed after a jump (F-NT-04). */
  #flash: string | null = null
  #flashTimer: ReturnType<typeof setTimeout> | undefined
  /** Set when a click hit a highlight, so it is not also a tap. */
  #markHit = false
  #selectTimer: ReturnType<typeof setTimeout> | undefined
  /** Pending overlay redraw (one animation frame after a relayout). */
  #redrawFrame = 0
  /** Rendered section documents, by section index. */
  #docs = new Map<number, Document>()
  /** The sentence being read aloud (听书), drawn on top of everything. */
  #speaking: string | null = null
  /** Sentences of recently read sections (听书 pages through them). */
  #ttsSections = new Map<number, { text: string; cfi: string }[]>()
  /** Section index of each TOC entry, worked out once (听书 chapter names). */
  #tocSections: Promise<{ label: string; index: number }[]> | null = null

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
    // Highlights: foliate asks for each section's annotations when it renders
    // the section, and asks us how to draw each one.
    view.addEventListener('create-overlay', (e: Event) =>
      this.#onOverlay((e as CustomEvent<{ index: number }>).detail.index),
    )
    view.addEventListener('draw-annotation', (e: Event) =>
      this.#onDraw((e as CustomEvent<DrawDetail>).detail),
    )
    view.addEventListener('show-annotation', (e: Event) => {
      const { value, range } = (e as CustomEvent<{ value: string; range: Range }>).detail
      if (!this.#marks.has(value)) return
      this.#markHit = true
      const rect = this.#rectOf(range)
      if (rect) this.#emit('mark', { cfi: value, rect })
    })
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

  /**
   * Replaces the highlights drawn in the book. Sections that are not rendered
   * get theirs when they are (foliate's create-overlay).
   */
  setHighlights(marks: HighlightMark[]): void {
    const next = new Map(marks.map((m) => [m.cfi, m]))
    const view = this.#view
    for (const [cfi, old] of this.#marks) {
      const m = next.get(cfi)
      if (!m) void view?.deleteAnnotation?.({ value: cfi })?.catch(noop)
      else if (m.color === old.color && !!m.note === !!old.note) next.delete(cfi)
    }
    const changed = [...next.values()]
    this.#marks = new Map(marks.map((m) => [m.cfi, m]))
    for (const m of changed) void view?.addAnnotation?.({ value: m.cfi })?.catch(noop)
  }

  get highlights(): HighlightMark[] {
    return [...this.#marks.values()]
  }

  /**
   * Boxes (container coordinates) of the given passages that are on screen
   * now, e.g. to align margin notes with them (DRD §7.3.4).
   */
  rectsOf(cfis: string[]): { cfi: string; rect: Rect }[] {
    const view = this.#view
    if (!view) return []
    const contents = view.renderer?.getContents?.() ?? []
    const box = this.element.getBoundingClientRect()
    const out: { cfi: string; rect: Rect }[] = []
    for (const cfi of cfis) {
      try {
        const r = view.resolveCFI?.(cfi)
        const c = r && contents.find((x) => x.index === r.index)
        const anchor = r?.anchor as ((doc: Document) => Range | Element) | undefined
        if (!c || typeof anchor !== 'function') continue
        const range = anchor(c.doc)
        if (!(range instanceof c.doc.defaultView!.Range)) continue
        const rect = this.#rectOf(range)
        if (rect && inBox(rect, box)) out.push({ cfi, rect })
      } catch {
        // a CFI from another edition of the file: nothing to align
      }
    }
    return out
  }

  /** Goes to a passage and makes it blink for 1.4 s (F-NT-04). */
  async flash(cfi: string): Promise<void> {
    const view = this.#view
    if (!view) return
    await view.goTo(cfi)
    // A flash still running on another passage ends now; its timer would
    // otherwise be cancelled and leave the blink drawn there for good.
    this.#endFlash()
    this.#flash = cfi
    await view.addAnnotation?.({ value: cfi })?.catch(noop)
    if (this.#flash !== cfi) return
    clearTimeout(this.#flashTimer)
    this.#flashTimer = setTimeout(() => {
      if (this.#flash === cfi) this.#endFlash()
    }, FLASH_MS)
  }

  /** Puts the flashed passage back to its highlight (or nothing). */
  #endFlash(): void {
    clearTimeout(this.#flashTimer)
    const cfi = this.#flash
    const view = this.#view
    this.#flash = null
    if (!cfi || !view) return
    const p = this.#marks.has(cfi)
      ? view.addAnnotation?.({ value: cfi })
      : view.deleteAnnotation?.({ value: cfi })
    void p?.catch(noop)
  }

  /**
   * Redraws every highlight from its live range once layout settles. foliate
   * redraws when a page's box changes size, but a font that finishes loading
   * (or a font setting) can re-justify the lines without changing any box,
   * which would leave the marks measured against the old glyph positions.
   */
  #redrawSoon(): void {
    cancelAnimationFrame(this.#redrawFrame)
    this.#redrawFrame = requestAnimationFrame(() => {
      this.#redrawFrame = 0
      for (const c of this.#view?.renderer?.getContents?.() ?? []) c.overlayer?.redraw()
    })
  }

  /** Redraws after the fonts the current styles need have loaded. */
  #redrawAfterFonts(): void {
    // One frame first, so a style just set has been applied and has started
    // the font loads that fonts.ready waits for.
    requestAnimationFrame(() => {
      for (const c of this.#view?.renderer?.getContents?.() ?? [])
        void c.doc?.fonts?.ready?.then(() => this.#redrawSoon())
      this.#redrawSoon()
    })
  }

  /**
   * Text of the section(s) rendered now, at most `max` characters: the
   * chapter excerpt AI 助读 sends when 仅发送选中内容 is turned off.
   */
  sectionText(max = 12000): string {
    let out = ''
    for (const { doc } of this.#view?.renderer?.getContents?.() ?? []) {
      const text = (doc?.body?.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (text) out += (out ? '\n' : '') + text
      if (out.length >= max) break
    }
    return out.slice(0, max)
  }

  /**
   * AI 教学 · 备课 reads the whole book one section at a time: the plain
   * text of section `index` (a paragraph per line, at most `max`
   * characters), its chapter, a CFI at its start ('' for PDFs) and how many
   * sections the book has. Non-linear sections and PDF pages without a
   * text layer (scans) give ''.
   */
  async sectionPlain(index: number, max = 200000): Promise<BookSectionText> {
    const view = this.#view
    const total = view?.book.sections.length ?? 0
    const section = view?.book.sections[index]
    const out: BookSectionText = { index, total, chapter: '', text: '', cfi: '' }
    if (!view || !section || section.linear === 'no') return out
    out.chapter = await this.#chapterOf(index)
    if (view.book.pageText) {
      out.text = (await view.book.pageText(index).catch(() => '')).slice(0, max)
      return out
    }
    let doc: Document | null = this.#docs.get(index) ?? null
    if (!doc?.defaultView) doc = (await section.createDocument?.()) ?? null
    if (!doc?.body) return out
    out.text = plainText(doc.body).slice(0, max)
    try {
      const range = doc.createRange()
      range.selectNodeContents(doc.body)
      range.collapse(true)
      out.cfi = view.getCFI?.(index, range) ?? ''
    } catch {
      // a section foliate cannot address: no link back to it
    }
    return out
  }

  // ---- 听书 (PRD §4.5) ----

  /**
   * Sentences to read aloud from one section, with their CFIs: by default
   * from the sentence the page (or `from`) starts in, else from the start of
   * `section` (skipping `after`). Empty sections are skipped; null at the end
   * of the book, and for fixed-layout books (no text to read).
   */
  async ttsBatch(req: TTSRequest = {}): Promise<TTSBatch | null> {
    const view = this.#view
    if (!view || this.fixedLayout) return null
    const sections = view.book.sections
    const max = Math.max(1, req.max ?? 200)
    let index = req.section ?? this.#raw?.index ?? view.lastLocation?.section?.current ?? 0
    let after = Math.max(0, req.after ?? 0)
    let from = req.section === undefined ? (req.from ?? this.#location?.cfi ?? null) : (req.from ?? null)
    for (; index < sections.length; index++, after = 0, from = null) {
      // A section that cannot be split (broken markup, a document foliate
      // cannot build) is skipped like an empty one, not the end of the book.
      const all = await this.#sentences(index).catch((e: unknown) => {
        console.warn(`[reader] 听书 skips section ${index}: ${e instanceof Error ? e.message : String(e)}`)
        return []
      })
      if (!all.length) continue
      if (from) {
        const { compare, collapse } = await loadTTS(this.#foliateBase)
        const point = collapse(from)
        after = startIndex(
          all.map((s) => collapse(s.cfi)),
          all.map((s) => collapse(s.cfi, true)),
          point,
          compare,
        )
      }
      if (after >= all.length) continue
      const sizes = sections.map((x) => (x.linear !== 'no' && (x.size ?? 0) > 0 ? x.size! : 0))
      const fractions = segmentFractions(
        all.map((s) => s.text.length),
        sizes,
        index,
      )
      const segments = all
        .slice(after, after + max)
        .map((s, i) => ({ text: s.text, cfi: s.cfi, fraction: fractions[after + i] ?? 0 }))
      return {
        section: index,
        after,
        segments,
        done: after + segments.length >= all.length,
        chapter: await this.#chapterOf(index),
      }
    }
    return null
  }

  /** A section's sentences (cached for the last few sections). */
  async #sentences(index: number): Promise<{ text: string; cfi: string }[]> {
    const cached = this.#ttsSections.get(index)
    if (cached) return cached
    const view = this.#view
    const section = view?.book.sections[index]
    if (!view || !section || section.linear === 'no') return []
    // The rendered document when the section is on screen (its CFIs are the
    // ones highlights resolve against), else a fresh copy of it.
    let doc: Document | null = this.#docs.get(index) ?? null
    if (!doc?.defaultView) doc = (await section.createDocument?.()) ?? null
    if (!doc?.body) return []
    const { TTS, textWalker } = await loadTTS(this.#foliateBase)
    // tts.js picks the sentence rules from the nearest lang attribute and has
    // no fallback for a document without one (Intl.Segmenter(null) throws).
    if (!doc.documentElement.lang && !doc.documentElement.getAttribute('xml:lang'))
      doc.documentElement.setAttribute('lang', this.metadata.language || 'zh')
    const marked: { range: Range | null } = { range: null }
    const tts = new TTS(doc, textWalker, (r) => (marked.range = r), 'sentence')
    const out: { text: string; cfi: string }[] = []
    for (let ssml = tts.start(); ssml; ssml = tts.next()) {
      for (const mark of markNames(ssml)) {
        marked.range = null
        tts.setMark(mark)
        const r = marked.range as Range | null
        if (!r) continue
        for (const piece of splitRange(r)) {
          const text = speakable(piece.toString())
          if (!text) continue
          try {
            out.push({ text, cfi: view.getCFI?.(index, piece) ?? '' })
          } catch {
            // a range foliate cannot address: not read
          }
        }
      }
    }
    const kept = out.filter((s) => s.cfi)
    this.#ttsSections.set(index, kept)
    while (this.#ttsSections.size > 3) this.#ttsSections.delete(this.#ttsSections.keys().next().value!)
    return kept
  }

  /** The TOC label of a section (the last entry at or before it). */
  async #chapterOf(index: number): Promise<string> {
    const view = this.#view
    if (!view) return ''
    this.#tocSections ??= (async () => {
      const out: { label: string; index: number }[] = []
      for (const it of this.toc) {
        try {
          const r = await view.resolveNavigation?.(it.href)
          if (typeof r?.index === 'number') out.push({ label: it.label, index: r.index })
        } catch {
          // an entry pointing nowhere
        }
      }
      return out
    })()
    let label = ''
    let best = -1
    for (const t of await this.#tocSections) {
      if (t.index <= index && t.index > best) {
        best = t.index
        label = t.label
      }
    }
    return label
  }

  /**
   * Highlights the sentence being read (null: none) and turns to its page
   * when it is not on screen (F-TT-05). Resolves whether it is shown.
   */
  async speak(cfi: string | null): Promise<boolean> {
    const view = this.#view
    if (!view) return false
    const old = this.#speaking
    this.#speaking = cfi
    if (old && old !== cfi) {
      // Put a user highlight under the old sentence back, or clear it.
      const p = this.#marks.has(old)
        ? view.addAnnotation?.({ value: old })
        : view.deleteAnnotation?.({ value: old })
      await p?.catch(noop)
    }
    if (!cfi) return true
    // Turn to where it starts. The paginator settles its scroll a frame or
    // two after goTo, and right after a section opens its columns may not
    // reach the end of the text yet (they grow as it lays out): try again
    // for a moment.
    const { collapse } = await loadTTS(this.#foliateBase)
    for (let i = 0; i < 6 && !this.rectsOf([cfi]).length; i++) {
      if (i) await new Promise((r) => setTimeout(r, 150))
      await view.goTo(collapse(cfi))
      await nextFrames(2)
      if (this.#speaking !== cfi) return false
    }
    await view.addAnnotation?.({ value: cfi })?.catch(noop)
    return this.rectsOf([cfi]).length > 0
  }

  /**
   * When the sentence 听书 is reading starts on the page on screen and runs
   * onto the next one, its two parts: the text on screen (with the
   * sentence's own CFI), then the rest with its own CFI, so the page can turn
   * (speak(rest)) when the voice gets there. null when it fits on screen,
   * is not on screen at all, or cannot be cut.
   */
  pageBreak(cfi: string): { text: string; cfi: string }[] | null {
    const view = this.#view
    if (!view || this.fixedLayout) return null
    try {
      const r = view.resolveCFI?.(cfi)
      const c = r && view.renderer?.getContents?.()?.find((x) => x.index === r.index)
      const anchor = r?.anchor as ((doc: Document) => Range | Element) | undefined
      if (!r || !c || typeof anchor !== 'function') return null
      const range = anchor(c.doc)
      if (!(range instanceof c.doc.defaultView!.Range)) return null
      const points = textPoints(range)
      if (points.length < 2) return null
      const box = this.element.getBoundingClientRect()
      const shown = (i: number) => {
        const p = points[i]!
        const one = c.doc.createRange()
        one.setStart(p.node, p.offset)
        one.setEnd(p.node, Math.min(p.offset + 1, p.node.length))
        const rect = this.#rectOf(one)
        return !!rect && inBox(rect, box)
      }
      if (!shown(0) || shown(points.length - 1)) return null
      // The text runs in reading order: the first character off screen.
      let lo = 0
      let hi = points.length - 1
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (shown(mid)) lo = mid
        else hi = mid
      }
      const cut = points[hi]!
      const first = c.doc.createRange()
      first.setStart(range.startContainer, range.startOffset)
      first.setEnd(cut.node, cut.offset)
      const rest = c.doc.createRange()
      rest.setStart(cut.node, cut.offset)
      rest.setEnd(range.endContainer, range.endOffset)
      const a = speakable(first.toString())
      const b = speakable(rest.toString())
      const restCfi = view.getCFI?.(r.index, rest) ?? ''
      if (!a || !b || !restCfi) return null
      return [
        { text: a, cfi },
        { text: b, cfi: restCfi },
      ]
    } catch {
      return null
    }
  }

  /** The sentence highlighted for 听书, if any. */
  get speaking(): string | null {
    return this.#speaking
  }

  /** Clears the selection in every rendered section. */
  clearSelection(): void {
    clearTimeout(this.#selectTimer)
    for (const { doc } of this.#view?.renderer?.getContents?.() ?? []) doc.getSelection()?.removeAllRanges()
  }

  close(): void {
    clearTimeout(this.#flashTimer)
    cancelAnimationFrame(this.#redrawFrame)
    this.#flash = null
    this.#speaking = null
    this.#ttsSections.clear()
    this.#tocSections = null
    this.#docs.clear()
    clearTimeout(this.#selectTimer)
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
    // Font, size and spacing changes move the glyphs under the highlights.
    this.#redrawAfterFonts()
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
    for (const [i, d] of this.#docs) if (!d.defaultView) this.#docs.delete(i)
    this.#docs.set(index, doc)
    // Late web fonts re-justify CJK lines without resizing anything.
    doc.fonts?.addEventListener?.('loadingdone', () => this.#redrawSoon())
    void doc.fonts?.ready?.then(() => this.#redrawSoon())
    const frame = doc.defaultView?.frameElement as HTMLElement | null
    doc.addEventListener('click', (e: MouseEvent) => {
      if (e.defaultPrevented || (e.target as Element | null)?.closest?.('a[href]')) return
      const sel = doc.getSelection()
      if (sel && !sel.isCollapsed) return
      const box = this.element.getBoundingClientRect()
      const fr = frame?.getBoundingClientRect()
      const x = (fr ? fr.left : box.left) + e.clientX - box.left
      const y = (fr ? fr.top : box.top) + e.clientY - box.top
      // foliate hit-tests highlights in a click listener added after this one;
      // a click on a highlight opens it instead of turning the page.
      this.#markHit = false
      setTimeout(() => {
        if (this.#markHit) return
        this.#emit('tap', { x: box.width ? x / box.width : 0.5, y: box.height ? y / box.height : 0.5 })
      }, 0)
    })
    doc.addEventListener('keydown', (e: KeyboardEvent) =>
      this.#emit('key', { key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey }),
    )
    // The selection is reported once it settles: when the mouse is released,
    // or a moment after the last change (touch, Android selection handles).
    let down = false
    const settle = (delay: number) => {
      clearTimeout(this.#selectTimer)
      this.#selectTimer = setTimeout(() => {
        if (!down) this.#emitSelection(doc, index)
      }, delay)
    }
    // Only a mouse drag holds the report back: a touch that turns into a
    // long-press selection may never get its pointerup (Android WebView).
    doc.addEventListener('pointerdown', (e: PointerEvent) => {
      down = e.pointerType === 'mouse'
    })
    doc.addEventListener('pointerup', () => {
      down = false
      settle(10)
    })
    doc.addEventListener('pointercancel', () => {
      down = false
      settle(SELECT_SETTLE_MS)
    })
    doc.addEventListener('selectionchange', () => settle(SELECT_SETTLE_MS))
    this.#emit('load', { index })
  }

  #emitSelection(doc: Document, index: number): void {
    const sel = doc.getSelection()
    const range = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null
    const text = range ? normalizeQuote(sel!.toString()) : ''
    if (!range || !text) {
      this.#emit('select', null)
      return
    }
    let cfi = ''
    try {
      cfi = this.#view?.getCFI?.(index, range) ?? ''
    } catch (e) {
      console.warn('selection cfi', e)
    }
    const rect = this.#rectOf(range)
    if (!cfi || !rect) return
    this.#emit('select', {
      text,
      cfi,
      chapter: this.#location?.chapter ?? '',
      fraction: this.#location?.fraction ?? 0,
      rect,
    })
  }

  /** A range's bounding box in the container's coordinates. */
  #rectOf(range: Range): Rect | null {
    const doc = range.startContainer.ownerDocument
    const frame = doc?.defaultView?.frameElement as HTMLElement | null | undefined
    const r = range.getBoundingClientRect()
    if (!frame || (!r.width && !r.height)) return null
    const box = this.element.getBoundingClientRect()
    const fr = frame.getBoundingClientRect()
    // Pages inside a scaled frame (zoomed PDF) report unscaled boxes.
    const scale = frame.offsetWidth ? fr.width / frame.offsetWidth : 1
    return {
      x: fr.left - box.left + r.left * scale,
      y: fr.top - box.top + r.top * scale,
      width: r.width * scale,
      height: r.height * scale,
    }
  }

  #onOverlay(index: number): void {
    const view = this.#view
    if (!view) return
    // Measure once the section's fonts are in, not against fallback metrics.
    const ready = this.#docs.get(index)?.fonts?.ready ?? Promise.resolve()
    void ready.then(() => {
      if (this.#view !== view) return
      const cfis = new Set(this.#marks.keys())
      if (this.#flash) cfis.add(this.#flash)
      if (this.#speaking) cfis.add(this.#speaking)
      for (const cfi of cfis) {
        if (sectionOf(view, cfi) === index) void view.addAnnotation?.({ value: cfi })?.catch(noop)
      }
    }, noop)
  }

  #onDraw({ draw, annotation }: DrawDetail): void {
    const cfi = annotation.value
    if (this.#speaking === cfi) {
      draw(drawSpeaking, { color: SPEAK_COLOR, cfi })
      return
    }
    if (this.#flash === cfi) {
      draw(drawFlash, { color: this.#marks.get(cfi)?.color ?? FLASH_COLOR, cfi })
      return
    }
    const m = this.#marks.get(cfi)
    if (m) draw(drawMarker, { color: m.color, note: !!m.note, cfi })
  }
}

interface DrawDetail {
  draw(
    fn: (rects: DOMRectList, opts: Record<string, unknown>) => SVGElement,
    opts: Record<string, unknown>,
  ): void
  annotation: { value: string }
}

const noop = () => {}

/** Whether a rect in the container's coordinates is (partly) inside the container's box. */
const inBox = (rect: Rect, box: DOMRect): boolean =>
  rect.x + rect.width > 0 && rect.x < box.width && rect.y + rect.height > 0 && rect.y < box.height

/** Every non-blank character of a range, in document order, as (text node, offset). */
function textPoints(range: Range): { node: Text; offset: number }[] {
  const doc = range.startContainer.ownerDocument ?? document
  const root = range.commonAncestorContainer
  const texts: Text[] = []
  if (root.nodeType === 3) texts.push(root as Text)
  else {
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode())
      if (range.intersectsNode(n)) texts.push(n as Text)
  }
  const out: { node: Text; offset: number }[] = []
  for (const t of texts) {
    const from = t === range.startContainer ? range.startOffset : 0
    const to = t === range.endContainer ? range.endOffset : t.length
    for (let i = from; i < to; i++) {
      const code = t.data.charCodeAt(i)
      // the low half of a surrogate pair belongs to the character before it
      if (code >= 0xdc00 && code <= 0xdfff) continue
      if (!/\s/.test(t.data[i]!)) out.push({ node: t, offset: i })
    }
  }
  return out
}
/** Resolves after `n` animation frames. */
const nextFrames = (n: number): Promise<void> =>
  new Promise((resolve) => {
    const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)))
    step(n)
  })
const FLASH_MS = 1400
const FLASH_COLOR = '#5A9E96'
/** 听书: the sentence being read (青瓷, a soft full-line wash). */
const SPEAK_COLOR = '#5A9E96'
const SELECT_SETTLE_MS = 350
const SVG = 'http://www.w3.org/2000/svg'

/** The section index a CFI points into, or -1. */
function sectionOf(view: FoliateView, cfi: string): number {
  try {
    return view.resolveCFI?.(cfi)?.index ?? -1
  } catch {
    return -1
  }
}

/**
 * Collapses runs of whitespace in selected text (line breaks inside a
 * paragraph come from the markup) but keeps paragraph breaks.
 */
export function normalizeQuote(text: string): string {
  return text
    .split(/\n\s*\n+/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 8000)
}

/**
 * The <g> one annotation draws into, tagged with its CFI and style so the
 * overlay of a passage can be found (and counted) again.
 */
function annotationGroup(kind: string, opts: Record<string, unknown>): SVGGElement {
  const g = document.createElementNS(SVG, 'g')
  if (opts.cfi) g.setAttribute('data-qj-annotation', String(opts.cfi))
  g.setAttribute('data-qj-kind', kind)
  return g
}

/**
 * Marker highlight: the lower 45% of each line box is filled (DRD §7.3.3),
 * plus a dashed reference line under passages that carry a note.
 */
export function drawMarker(
  rects: ArrayLike<DOMRectReadOnly>,
  opts: Record<string, unknown> = {},
): SVGElement {
  const color = String(opts.color ?? FLASH_COLOR)
  const g = annotationGroup('marker', opts)
  g.setAttribute('fill', color)
  for (const { left, top, width, height } of markerRects(rects)) {
    const el = document.createElementNS(SVG, 'rect')
    el.setAttribute('x', String(left))
    el.setAttribute('y', String(top))
    el.setAttribute('width', String(width))
    el.setAttribute('height', String(height))
    el.setAttribute('fill-opacity', '0.38')
    g.append(el)
  }
  if (opts.note) {
    for (const { left, top, width, height } of Array.from(rects)) {
      if (!width || !height) continue
      const line = document.createElementNS(SVG, 'line')
      const y = String(top + height - 0.75)
      line.setAttribute('x1', String(left))
      line.setAttribute('x2', String(left + width))
      line.setAttribute('y1', y)
      line.setAttribute('y2', y)
      line.setAttribute('stroke', color)
      line.setAttribute('stroke-width', '1.5')
      line.setAttribute('stroke-dasharray', '3 3')
      g.append(line)
    }
  }
  return g
}

/** The lower 45% of every non-empty line box. */
export function markerRects(
  rects: ArrayLike<DOMRectReadOnly>,
): { left: number; top: number; width: number; height: number }[] {
  return Array.from(rects)
    .filter((r) => r.width > 0 && r.height > 0)
    .map(({ left, top, width, height }) => ({
      left,
      top: top + height * 0.55,
      width,
      height: height * 0.45,
    }))
}

/** A full-height block that blinks for FLASH_MS, then fades out. */
function drawFlash(rects: ArrayLike<DOMRectReadOnly>, opts: Record<string, unknown> = {}): SVGElement {
  const g = annotationGroup('flash', opts)
  g.setAttribute('fill', String(opts.color ?? FLASH_COLOR))
  for (const { left, top, width, height } of Array.from(rects)) {
    if (!width || !height) continue
    const el = document.createElementNS(SVG, 'rect')
    el.setAttribute('x', String(left))
    el.setAttribute('y', String(top))
    el.setAttribute('width', String(width))
    el.setAttribute('height', String(height))
    el.setAttribute('rx', '2')
    g.append(el)
  }
  const anim = document.createElementNS(SVG, 'animate')
  anim.setAttribute('attributeName', 'opacity')
  anim.setAttribute('values', '0.5;0.12;0.5;0.12;0.45')
  anim.setAttribute('dur', `${FLASH_MS}ms`)
  anim.setAttribute('fill', 'freeze')
  g.append(anim)
  return g
}

/** The sentence being read aloud: a soft wash over its line boxes. */
export function drawSpeaking(
  rects: ArrayLike<DOMRectReadOnly>,
  opts: Record<string, unknown> = {},
): SVGElement {
  const g = annotationGroup('speaking', opts)
  g.setAttribute('fill', String(opts.color ?? SPEAK_COLOR))
  g.setAttribute('fill-opacity', '0.2')
  for (const { left, top, width, height } of Array.from(rects)) {
    if (!width || !height) continue
    const el = document.createElementNS(SVG, 'rect')
    el.setAttribute('x', String(left))
    el.setAttribute('y', String(top))
    el.setAttribute('width', String(width))
    el.setAttribute('height', String(height))
    el.setAttribute('rx', '3')
    g.append(el)
  }
  return g
}

/**
 * A sentence range cut at commas and the like into pieces of at most
 * MAX_SENTENCE characters (one piece when it is short).
 */
function splitRange(range: Range): Range[] {
  const text = range.toString()
  const points = splitPoints(text, MAX_SENTENCE)
  if (!points.length) return [range]
  const doc = range.startContainer.ownerDocument ?? document
  const root = range.commonAncestorContainer
  const texts: Text[] = []
  if (root.nodeType === 3) texts.push(root as Text)
  else {
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n; n = walker.nextNode())
      if (range.intersectsNode(n)) texts.push(n as Text)
  }
  // Text nodes inside the range with their offsets into range.toString().
  const nodes: { node: Text; start: number; from: number; to: number }[] = []
  let pos = 0
  for (const t of texts) {
    const from = t === range.startContainer ? range.startOffset : 0
    const to = t === range.endContainer ? range.endOffset : t.length
    if (to > from) {
      nodes.push({ node: t, start: pos, from, to })
      pos += to - from
    }
  }
  if (pos !== text.length) return [range]
  const at = (offset: number): [Text, number] => {
    for (const x of nodes) if (offset <= x.start + (x.to - x.from)) return [x.node, x.from + offset - x.start]
    const last = nodes[nodes.length - 1]!
    return [last.node, last.to]
  }
  const out: Range[] = []
  let start = 0
  for (const end of [...points, text.length]) {
    const r = doc.createRange()
    const [sn, so] = at(start)
    const [en, eo] = at(end)
    r.setStart(sn, so)
    r.setEnd(en, eo)
    out.push(r)
    start = end
  }
  return out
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

/** A section's text for AI 教学 (Reader.sectionPlain). */
export interface BookSectionText {
  index: number
  /** Sections in the book. */
  total: number
  chapter: string
  text: string
  /** CFI at the start of the section ('' when there is none, e.g. PDFs). */
  cfi: string
}

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'br',
  'tr',
  'section',
  'article',
  'blockquote',
  'pre',
  'dd',
  'dt',
  'table',
  'ul',
  'ol',
  'hr',
  'figure',
  'figcaption',
  'aside',
  'header',
  'footer',
  'td',
  'th',
])

/** Text of an element with a line per block (paragraph, heading, list item…). */
export function plainText(root: Node): string {
  let out = ''
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      out += (n.nodeValue ?? '').replace(/\s+/g, ' ')
      return
    }
    if (n.nodeType !== 1) return
    const tag = (n as Element).localName.toLowerCase()
    if (tag === 'script' || tag === 'style' || tag === 'rt' || tag === 'rp') return
    const block = BLOCK_TAGS.has(tag)
    if (block) out += '\n'
    for (let c = n.firstChild; c; c = c.nextSibling) walk(c)
    if (block) out += '\n'
  }
  walk(root)
  return out
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n')
}
