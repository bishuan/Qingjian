/**
 * Minimal typings for the parts of foliate-js (vendor/foliate-js, pinned
 * submodule) that the adapter uses. Business code never imports these.
 */
export interface FoliateTOCItem {
  label: string
  href: string
  subitems?: FoliateTOCItem[]
}

export interface FoliateBook {
  metadata?: { title?: unknown; author?: unknown; language?: string | string[] }
  toc?: FoliateTOCItem[]
  sections: {
    id?: string | number
    linear?: string
    size?: number
    /** A fresh, unrendered copy of the section (not for PDFs). */
    createDocument?(): Promise<Document>
  }[]
  dir?: string
  transformTarget?: EventTarget
  rendition?: { layout?: string; spread?: string }
  getCover?(): Promise<Blob | null>
  /** PDFs (pdf.ts): the text layer of page `index` ('' for a scan). */
  pageText?(index: number): Promise<string>
}

export interface FoliateLocation {
  fraction?: number
  cfi?: string
  tocItem?: { label?: string; href?: string; id?: number }
  pageItem?: { label?: string }
  section?: { current: number; total: number }
  location?: { current: number; next: number; total: number }
  time?: { section: number; total: number }
}

export interface FoliateRenderer extends HTMLElement {
  setStyles?(css: string): void
  next(): Promise<void>
  prev(): Promise<void>
  getContents?(): { doc: Document; index?: number; overlayer?: { redraw(): void } }[]
}

export interface FoliateView extends HTMLElement {
  book: FoliateBook
  renderer: FoliateRenderer
  lastLocation?: FoliateLocation
  open(book: string | Blob | File): Promise<void>
  init(opts: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>
  goTo(target: string | number): Promise<unknown>
  goToFraction(f: number): Promise<void>
  next(distance?: number): Promise<void>
  prev(distance?: number): Promise<void>
  goLeft(): Promise<void>
  goRight(): Promise<void>
  close(): void
  getCFI?(index: number, range: Range): string
  resolveCFI?(cfi: string): { index: number; anchor?: unknown }
  resolveNavigation?(
    target: string,
  ): { index: number; anchor?: unknown } | Promise<{ index: number } | null> | null
  addAnnotation?(annotation: { value: string }, remove?: boolean): Promise<unknown>
  deleteAnnotation?(annotation: { value: string }): Promise<unknown>
}

/** Loads foliate-js from `base` (served by the `foliate()` Vite plugin). */
export async function loadFoliate(base: string): Promise<void> {
  if (customElements.get('foliate-view')) return
  const url = new URL('view.js', new URL(base, location.href)).href
  await import(/* @vite-ignore */ url)
}
