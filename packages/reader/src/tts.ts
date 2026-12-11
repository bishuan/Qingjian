/**
 * 听书 (PRD §4.5, 技术方案 §10): splitting a section into sentences with
 * their positions, using foliate-js' own TTS module (tts.js: block elements,
 * then Intl.Segmenter sentences, each with a live Range) so every sentence
 * carries an EPUB CFI the reader can highlight and turn the page to.
 *
 * The pure helpers here are unit-tested; Reader.ttsBatch() drives them over
 * a section document.
 */

/** One sentence to read aloud. */
export interface TTSSegment {
  /** The text to speak (whitespace collapsed). */
  text: string
  /** EPUB CFI range of the sentence. */
  cfi: string
  /** 0..1 through the whole book at the start of the sentence (progress while listening). */
  fraction: number
}

/** A run of sentences from one section. */
export interface TTSBatch {
  /** Section (spine) index. */
  section: number
  /** Index of the first returned sentence within the section's sentences. */
  after: number
  segments: TTSSegment[]
  /** No more sentences in this section after these. */
  done: boolean
  /** TOC label of the section, if any. */
  chapter: string
}

/** What Reader.ttsBatch() reads. */
export interface TTSRequest {
  /** Section index; default: the section on screen. */
  section?: number
  /** Start at the sentence containing this CFI (a selection, or the page start). */
  from?: string | null
  /** Skip this many sentences of the section (paging through a long one). */
  after?: number
  /** At most this many sentences (default 200). */
  max?: number
}

/** The parts of foliate-js' tts.js / text-walker.js / epubcfi.js the reader uses. */
export interface TTSModules {
  TTS: new (
    doc: Document,
    textWalker: unknown,
    highlight: (range: Range) => void,
    granularity: 'word' | 'sentence',
  ) => { start(): string | undefined; next(): string | undefined; setMark(mark: string): void }
  textWalker: unknown
  /** epubcfi.js compare(): <0, 0, >0. */
  compare(a: string, b: string): number
  /** epubcfi.js collapse(): the start (or end) point of a range CFI. */
  collapse(cfi: string, toEnd?: boolean): string
}

let provided: TTSModules | null = null

/**
 * Hands the reader foliate-js' TTS modules when they are bundled into the
 * page (the App's offline reading page); otherwise they are imported from
 * the foliate base URL like view.js.
 */
export function provideTTS(m: TTSModules): void {
  provided = m
}

/** foliate-js' TTS modules, from provideTTS() or the foliate base URL. */
export async function loadTTS(base: string): Promise<TTSModules> {
  if (provided) return provided
  const at = (f: string) => new URL(f, new URL(base, location.href)).href
  const [tts, walker, cfi] = await Promise.all([
    import(/* @vite-ignore */ at('tts.js')) as Promise<{ TTS: TTSModules['TTS'] }>,
    import(/* @vite-ignore */ at('text-walker.js')) as Promise<{ textWalker: unknown }>,
    import(/* @vite-ignore */ at('epubcfi.js')) as Promise<Pick<TTSModules, 'compare' | 'collapse'>>,
  ])
  provided = { TTS: tts.TTS, textWalker: walker.textWalker, compare: cfi.compare, collapse: cfi.collapse }
  return provided
}

/** Sentences longer than this are split at commas and the like (first audio comes sooner). */
export const MAX_SENTENCE = 120

/** Collapses whitespace; '' for text with nothing to say (lone punctuation, ornaments). */
export function speakable(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return /[\p{L}\p{N}]/u.test(t) ? t : ''
}

/** The <mark name="…"> names in one block's SSML, in order. */
export function markNames(ssml: string): string[] {
  const out: string[] = []
  const re = /<mark\b[^>]*\bname="([^"]*)"/g
  for (let m = re.exec(ssml); m; m = re.exec(ssml)) out.push(m[1]!)
  return out
}

/**
 * Where a long sentence may be split: after a comma, semicolon, colon or
 * dash, so each piece stays under `max` characters (character offsets into
 * `text`, ascending, excluding 0 and text.length).
 */
export function splitPoints(text: string, max = MAX_SENTENCE): number[] {
  if (text.length <= max) return []
  const out: number[] = []
  let start = 0
  while (text.length - start > max) {
    const window = text.slice(start, start + max)
    let cut = -1
    for (let i = window.length - 1; i > max / 3; i--) {
      if (/[，,；;：:、—]/.test(window[i]!)) {
        cut = i + 1
        break
      }
    }
    if (cut < 0) cut = max
    start += cut
    if (start < text.length) out.push(start)
  }
  return out
}

/**
 * Index of the sentence to start at for `from` (a selection, or the start
 * of the page on screen): the sentence it falls in, or the first one after
 * it. `starts` / `ends` are the sentences' start and end points. 0 when
 * nothing can be compared.
 */
export function startIndex(
  starts: string[],
  ends: string[],
  from: string,
  compare: (a: string, b: string) => number,
): number {
  try {
    let at = -1
    for (let i = 0; i < starts.length; i++) {
      if (compare(starts[i]!, from) <= 0) at = i
      else break
    }
    if (at < 0) return 0
    // Ended before `from` (the page starts with the next one): skip it.
    return compare(ends[at]!, from) <= 0 ? Math.min(at + 1, starts.length - 1) : at
  } catch {
    return 0
  }
}

/**
 * Book fraction at the start of each sentence of section `index`: the
 * characters before it in the section over the section's share of the book
 * (`sizes`: section sizes, 0 for non-linear ones).
 */
export function segmentFractions(lengths: number[], sizes: number[], index: number): number[] {
  const total = sizes.reduce((a, b) => a + b, 0)
  const all = lengths.reduce((a, b) => a + b, 0)
  if (total <= 0 || index < 0 || index >= sizes.length) return lengths.map(() => 0)
  const before = sizes.slice(0, index).reduce((a, b) => a + b, 0)
  const own = sizes[index] ?? 0
  let seen = 0
  return lengths.map((n) => {
    const f = (before + (all > 0 ? seen / all : 0) * own) / total
    seen += n
    return Math.min(Math.max(f, 0), 1)
  })
}
