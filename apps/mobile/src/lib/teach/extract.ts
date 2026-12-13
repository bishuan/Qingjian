/**
 * 备课 starts by reading the whole book on the phone: the reading page sends
 * the text of one section at a time (`bookSection`), the first answer saying
 * how many there are. Nothing leaves the phone here.
 */
import type { BookSectionText } from '../../reader/protocol'
import type { BookSection } from './store'

/** The whole book is cut off past this many characters (a textbook is ~100k). */
export const BOOK_TEXT_MAX = 600_000

export async function extractBook(
  section: (index: number) => Promise<BookSectionText | null>,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<BookSection[]> {
  const out: BookSection[] = []
  let total = 1
  let chars = 0
  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new Error('aborted')
    const s = await section(i)
    if (s) {
      total = Math.max(total, s.total)
      const text = s.text.trim()
      if (text) {
        const room = BOOK_TEXT_MAX - chars
        out.push({ index: i, chapter: s.chapter, cfi: s.cfi, text: text.slice(0, room) })
        chars += Math.min(text.length, room)
      }
    }
    onProgress(i + 1, total)
    if (chars >= BOOK_TEXT_MAX) break
  }
  return out
}
