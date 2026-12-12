/**
 * 听书 on the Web with the browser's own voices (Web Speech API): the pure
 * parts, unit-tested. Chrome stops an utterance that runs past ~15 seconds
 * on its network voices and loads its voice list asynchronously; these
 * helpers keep utterances short and wait for the list.
 */

/** Longest piece given to one utterance (characters). */
export const MAX_UTTERANCE = 80

/**
 * Splits text into pieces of at most `max` characters, at the last
 * sentence end, then comma-like mark, then space before the limit (hard cut
 * when there is none). Pieces keep their punctuation; none is empty.
 */
export function chunkText(text: string, max = MAX_UTTERANCE): string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > max) {
    const window = rest.slice(0, max)
    let cut = -1
    for (const re of [/[。！？!?…]/, /[，,；;：:、—)）」』"]/, /\s/]) {
      for (let i = window.length - 1; i >= max / 3; i--) {
        if (re.test(window[i]!)) {
          cut = i + 1
          break
        }
      }
      if (cut > 0) break
    }
    if (cut <= 0) cut = max
    const piece = rest.slice(0, cut).trim()
    if (piece) out.push(piece)
    rest = rest.slice(cut).trim()
  }
  if (rest) out.push(rest)
  return out
}

/** The part of a voice the player looks at (SpeechSynthesisVoice). */
export interface VoiceLike {
  voiceURI: string
  name: string
  lang: string
  localService: boolean
  default: boolean
}

const norm = (lang: string) => lang.replace('_', '-').toLowerCase()

/** How well a voice fits a book language: 3 same region, 2 same language, 0 other. */
export function langScore(voiceLang: string, bookLang: string): number {
  const v = norm(voiceLang)
  const b = norm(bookLang || 'zh-CN')
  if (v === b || (b === 'zh' && v === 'zh-cn')) return 3
  return v.split('-')[0] === b.split('-')[0] ? 2 : 0
}

/**
 * Voices for a book in its language first (then the browser's default,
 * then local voices, then by name); other languages after.
 */
export function sortVoices<V extends VoiceLike>(voices: readonly V[], bookLang: string): V[] {
  return [...voices].sort(
    (a, b) =>
      langScore(b.lang, bookLang) - langScore(a.lang, bookLang) ||
      Number(b.default) - Number(a.default) ||
      Number(b.localService) - Number(a.localService) ||
      a.name.localeCompare(b.name),
  )
}

/**
 * The voice to read with: the saved one when the browser still has it and
 * it speaks the book's language, else the best match for the language, else
 * null (the browser picks from the utterance's lang).
 */
export function pickVoice<V extends VoiceLike>(
  voices: readonly V[],
  bookLang: string,
  saved?: string,
): V | null {
  const chosen = saved ? voices.find((v) => v.voiceURI === saved) : undefined
  if (chosen && langScore(chosen.lang, bookLang) > 0) return chosen
  const best = sortVoices(voices, bookLang)[0]
  return best && langScore(best.lang, bookLang) > 0 ? best : null
}

/** The part of speechSynthesis waitForVoices uses. */
export interface VoiceSource {
  getVoices(): VoiceLike[]
  addEventListener(type: 'voiceschanged', fn: () => void): void
  removeEventListener(type: 'voiceschanged', fn: () => void): void
}

/**
 * The browser's voices. Chrome returns none until it fires voiceschanged
 * (and some browsers never fire it): waits up to `ms` for the list.
 */
export function waitForVoices<V extends VoiceLike>(synth: VoiceSource, ms = 1500): Promise<V[]> {
  const now = synth.getVoices() as V[]
  if (now.length) return Promise.resolve(now)
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      synth.removeEventListener('voiceschanged', done)
      resolve(synth.getVoices() as V[])
    }
    const timer = setTimeout(done, ms)
    synth.addEventListener('voiceschanged', done)
  })
}
