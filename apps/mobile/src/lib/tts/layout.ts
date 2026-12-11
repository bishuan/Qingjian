/**
 * Sizes of the 听书 player's upper part (DRD §7.5). The controls under it
 * (waveform, play, speed, voice and timer) keep a fixed height at the bottom
 * of the screen; the space left above them is shared by the cover, the title
 * and the sentence card. The card's height depends only on that space, never
 * on the sentence, so moving to a longer sentence cannot push anything down.
 */

/** Height of the book title and chapter lines under the cover. */
export const TITLE_HEIGHT = 48
/** Space between the cover, the title and the card. */
export const GAP = 12
/** The card's padding and its footer (state · position) around the sentence. */
export const CARD_CHROME = 16 * 2 + 8 + 16
/** The card never gets smaller than two lines of the smallest type. */
export const CARD_MIN = CARD_CHROME + 2 * 23
/** …nor taller than four lines of the largest. */
export const CARD_MAX = CARD_CHROME + 4 * 30
/** Below this width the cover is left out rather than shown as a stamp. */
export const COVER_MIN_WIDTH = 72
export const COVER_MAX_WIDTH = 168

export interface PlayerLayout {
  /** Cover width (its height is 1.5×), 0 when there is no room for it. */
  cover: number
  /** Fixed height of the sentence card. */
  card: number
}

/** Split the `height` (dp) above the controls between cover, title and card. */
export function playerLayout(height: number): PlayerLayout {
  const h = Math.max(0, height)
  // The card takes about a third of the space, between two and four lines.
  const card = Math.round(Math.min(CARD_MAX, Math.max(CARD_MIN, h * 0.34)))
  const left = h - card - TITLE_HEIGHT - 2 * GAP
  const cover = Math.min(COVER_MAX_WIDTH, Math.floor(left / 1.5))
  return { cover: cover >= COVER_MIN_WIDTH ? cover : 0, card }
}

/** Font sizes the sentence may use, largest first, and their line height. */
export const SENTENCE_SIZES = [18, 17, 16, 15, 14] as const
export const lineHeightOf = (size: number): number => Math.round(size * 1.65)

/**
 * The largest font size at which `text` fits in a box `width` × `height` dp.
 * A CJK character is about one em wide, Latin text about half; a sentence
 * that does not fit even at the smallest size scrolls inside the card.
 */
export function sentenceFontSize(text: string, width: number, height: number): number {
  let ems = 0
  for (const ch of text) ems += ch.charCodeAt(0) > 0x2e7f ? 1 : 0.55
  for (const size of SENTENCE_SIZES) {
    const perLine = Math.max(1, Math.floor(width / size))
    const lines = Math.max(1, Math.ceil(ems / perLine))
    if (lines * lineHeightOf(size) <= height) return size
  }
  return SENTENCE_SIZES[SENTENCE_SIZES.length - 1]!
}
