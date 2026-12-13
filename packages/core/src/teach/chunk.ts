/**
 * AI 教学 · 备课 reads the whole book in pieces (技术方案 §9.1). Sections are
 * the book's chapters (EPUB / TXT sections, PDF pages) as plain text; a chunk
 * is what one 读书笔记 request sees: small sections are merged, long ones are
 * cut near the target size at a paragraph, else a sentence end, else anywhere.
 * Each chunk remembers where its text came from, so the lesson can point back
 * to the book and the text can be rebuilt offline.
 */

export interface TeachSection {
  index: number
  /** Chapter title from the table of contents ('' when none). */
  chapter: string
  text: string
}

export interface ChunkPart {
  section: number
  start: number
  end: number
}

export interface TeachChunk {
  idx: number
  parts: ChunkPart[]
  /** Chapter of the first part. */
  chapter: string
  chars: number
}

/** Characters per 读书笔记 request (≈ 6k tokens of Chinese at most). */
export const CHUNK_TARGET = 6000
/** A chunk never goes over this. */
export const CHUNK_MAX = 8000

const PARA = /\n/g
const SENTENCE = /[。！？!?；;…]["”’』」）)]*/g

/** Where to cut `text` (from `from`) so the piece is about `target` long, never over `max`. */
export function cutPoint(text: string, from: number, target: number, max: number): number {
  const rest = text.length - from
  if (rest <= max) return text.length
  const lo = from + Math.floor(target * 0.6)
  const hi = from + max
  const best = (re: RegExp): number => {
    let pick = -1
    let dist = Infinity
    re.lastIndex = lo
    for (let m = re.exec(text); m && m.index < hi; m = re.exec(text)) {
      const at = m.index + m[0].length
      if (at > hi) break
      const d = Math.abs(at - (from + target))
      if (d < dist) {
        dist = d
        pick = at
      }
    }
    return pick
  }
  const p = best(PARA)
  if (p > from) return p
  const s = best(SENTENCE)
  if (s > from) return s
  return from + target
}

/** Splits the sections into chunks for 读书笔记 (empty sections are skipped). */
export function planChunks(
  sections: TeachSection[],
  opts: { target?: number; max?: number } = {},
): TeachChunk[] {
  const target = Math.max(200, opts.target ?? CHUNK_TARGET)
  const max = Math.max(target, opts.max ?? CHUNK_MAX)
  const out: TeachChunk[] = []
  let cur: TeachChunk | null = null
  const flush = () => {
    if (cur && cur.chars > 0) out.push(cur)
    cur = null
  }
  const add = (s: TeachSection, start: number, end: number) => {
    if (!s.text.slice(start, end).trim()) return
    if (!cur) cur = { idx: out.length, parts: [], chapter: s.chapter, chars: 0 }
    cur.parts.push({ section: s.index, start, end })
    cur.chars += end - start
  }
  for (const s of sections) {
    const text = s.text
    if (!text.trim()) continue
    let from = 0
    // Leading whitespace is not worth a character of the budget.
    while (from < text.length && /\s/.test(text[from]!)) from++
    while (from < text.length) {
      const remaining = text.length - from
      const open = cur as TeachChunk | null
      if (open) {
        const room = target - open.chars
        if (room < target * 0.3) {
          flush()
          continue
        }
        if (remaining <= room) {
          add(s, from, text.length)
          from = text.length
        } else {
          const end = cutPoint(text, from, room, room)
          add(s, from, end)
          from = end
          flush()
        }
      } else {
        const end = cutPoint(text, from, target, max)
        add(s, from, end)
        from = end
        if (from < text.length) flush()
      }
      const now = cur as TeachChunk | null
      if (now && now.chars >= target * 0.9) flush()
    }
  }
  flush()
  return out.map((c, i) => ({ ...c, idx: i }))
}

/** The chunk's text, each part under its chapter title (when it has one and it changes). */
export function chunkText(chunk: TeachChunk, sections: Map<number, TeachSection> | TeachSection[]): string {
  const bySection = Array.isArray(sections) ? new Map(sections.map((s) => [s.index, s])) : sections
  const out: string[] = []
  let last = ''
  for (const p of chunk.parts) {
    const s = bySection.get(p.section)
    if (!s) continue
    if (s.chapter && s.chapter !== last) out.push(`【${s.chapter}】`)
    last = s.chapter
    out.push(s.text.slice(p.start, p.end).trim())
  }
  return out.join('\n')
}

/** Groups consecutive notes (by their text length) for 课程大纲 requests. */
export function groupBySize(sizes: number[], limit: number): number[][] {
  const groups: number[][] = []
  let cur: number[] = []
  let total = 0
  sizes.forEach((n, i) => {
    if (cur.length && total + n > limit) {
      groups.push(cur)
      cur = []
      total = 0
    }
    cur.push(i)
    total += n
  })
  if (cur.length) groups.push(cur)
  return groups
}
