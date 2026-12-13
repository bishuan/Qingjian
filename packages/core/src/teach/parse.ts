/**
 * AI 教学 answers are JSON objects (技术方案 §9.1). Models wrap them in code
 * fences, add a sentence before them or leave a trailing comma, so the
 * object is dug out leniently and every field is checked and clipped here:
 * the screens only ever see well-formed values.
 */

export class TeachParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TeachParseError'
  }
}

/** The first balanced {...} in the text (strings and escapes respected). */
function firstObject(text: string): string | null {
  const start = text.indexOf('{')
  if (start < 0) return null
  let depth = 0
  let inStr = false
  let esc = false
  for (let i = start; i < text.length; i++) {
    const c = text[i]
    if (inStr) {
      if (esc) esc = false
      else if (c === '\\') esc = true
      else if (c === '"') inStr = false
      continue
    }
    if (c === '"') inStr = true
    else if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  return null
}

/** Parses the JSON object in a model's answer. Throws TeachParseError. */
export function extractJson(text: string): Record<string, unknown> {
  const unfenced = text.replace(/```(?:json)?/gi, '')
  const raw = firstObject(unfenced)
  if (!raw) throw new TeachParseError('no JSON object in the answer')
  const attempts = [
    raw,
    // Trailing commas, smart quotes around keys: the usual slips.
    raw.replace(/,\s*([}\]])/g, '$1'),
    raw.replace(/,\s*([}\]])/g, '$1').replace(/[“”]/g, '"'),
  ]
  for (const a of attempts) {
    try {
      const v: unknown = JSON.parse(a)
      if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>
    } catch {
      // try the next repair
    }
  }
  throw new TeachParseError('the JSON in the answer does not parse')
}

const clip = (v: unknown, n: number): string => {
  const s = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : ''
  return s.length > n ? `${s.slice(0, n)}…` : s
}
const strings = (v: unknown, count: number, len: number): string[] =>
  (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : [])
    .map((x) => clip(x, len))
    .filter(Boolean)
    .slice(0, count)
const ints = (v: unknown): number[] =>
  (Array.isArray(v) ? v : [v])
    .map((x) => (typeof x === 'string' ? Number(x.replace(/[^\d]/g, '')) : x))
    .filter((x): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0)

// ---- 读书笔记 ----

export type DigestKind = 'lesson' | 'exercise' | 'front' | 'other'

export interface ChunkDigest {
  title: string
  kind: DigestKind
  summary: string
  points: string[]
  words: string[]
}

export function parseDigest(text: string): ChunkDigest {
  const o = extractJson(text)
  const kind = (['lesson', 'exercise', 'front', 'other'] as const).find((k) => k === o.kind) ?? 'lesson'
  const d: ChunkDigest = {
    title: clip(o.title, 40),
    kind,
    summary: clip(o.summary, 300),
    points: strings(o.points, 8, 60),
    words: strings(o.words, 12, 20),
  }
  if (!d.title && !d.summary && !d.points.length) throw new TeachParseError('empty digest')
  return d
}

/** Used when a chunk's notes cannot be had: its chapter and opening lines. */
export function fallbackDigest(chapter: string, text: string): ChunkDigest {
  const body = text
    .replace(/【[^】]*】/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return {
    title: clip(chapter || body.slice(0, 16), 40),
    kind: 'lesson',
    summary: clip(body, 120),
    points: [],
    words: [],
  }
}

// ---- 课程大纲 ----

export interface OutlineLesson {
  title: string
  goals: string[]
  points: string[]
  /** Chunk numbers the lesson teaches from. */
  chunks: number[]
}

export interface OutlineUnit {
  title: string
  lessons: OutlineLesson[]
}

/**
 * Units and lessons of one group of chunks. Chunk numbers outside the group
 * are dropped; a lesson without any gets the whole group.
 */
export function parseOutline(text: string, group: number[]): OutlineUnit[] {
  const o = extractJson(text)
  const allowed = new Set(group)
  const units: OutlineUnit[] = []
  for (const u of Array.isArray(o.units) ? (o.units as Record<string, unknown>[]) : []) {
    if (!u || typeof u !== 'object') continue
    const lessons: OutlineLesson[] = []
    for (const l of Array.isArray(u.lessons) ? (u.lessons as Record<string, unknown>[]) : []) {
      if (!l || typeof l !== 'object') continue
      const title = clip(l.title, 40)
      if (!title) continue
      const chunks = Array.from(new Set(ints(l.chunks).filter((n) => allowed.has(n)))).sort((a, b) => a - b)
      lessons.push({
        title,
        goals: strings(l.goals, 4, 60),
        points: strings(l.points, 6, 60),
        chunks: chunks.length ? chunks : group.slice(),
      })
    }
    if (lessons.length)
      units.push({ title: clip(u.title, 40) || lessons[0]!.title, lessons: lessons.slice(0, 30) })
  }
  if (!units.length) throw new TeachParseError('no lessons in the outline')
  return units
}

/** Used when a group cannot be planned: a lesson for every one or two chunks. */
export function fallbackOutline(
  group: number[],
  digest: (idx: number) => { title: string; chapter: string; kind?: DigestKind },
): OutlineUnit[] {
  const usable = group.filter((i) => digest(i).kind !== 'front')
  const list = usable.length ? usable : group
  const lessons: OutlineLesson[] = []
  for (let i = 0; i < list.length; i += 2) {
    const ids = list.slice(i, i + 2)
    const d = digest(ids[0]!)
    lessons.push({
      title: d.title || d.chapter || `第 ${lessons.length + 1} 课`,
      goals: [],
      points: [],
      chunks: ids,
    })
  }
  const first = digest(list[0]!)
  return [{ title: first.chapter || first.title, lessons }]
}

/** Joins the units of consecutive groups (a unit cut in two by a group boundary is joined back). */
export function mergeUnits(groups: OutlineUnit[][]): OutlineUnit[] {
  const out: OutlineUnit[] = []
  for (const units of groups)
    for (const u of units) {
      const last = out[out.length - 1]
      if (last && last.title === u.title) last.lessons.push(...u.lessons)
      else out.push({ title: u.title, lessons: u.lessons.slice() })
    }
  return out
}

// ---- 讲稿 ----

export type QuestionType = 'choice' | 'fill' | 'short'

export interface TeachQuestion {
  type: QuestionType
  prompt: string
  /** choice only: "A. …" labels in order. */
  options: string[]
  /** choice: the letter; fill: accepted answers joined by |; short: a model answer. */
  answer: string
  explanation: string
}

export interface LessonSegment {
  explain: string
  question: TeachQuestion
}

export interface LessonScript {
  intro: string
  segments: LessonSegment[]
  summary: string
}

const LETTERS = 'ABCDEFGH'

/** "A. 草原" for the i-th option whatever label the model gave it. */
function optionLabel(v: unknown, i: number): string {
  const body = clip(v, 80).replace(/^\s*[A-Ha-hＡ-Ｈａ-ｈ]\s*[.、．:：)）]\s*/, '')
  return `${LETTERS[i]}. ${body}`
}

export function parseQuestion(v: unknown): TeachQuestion | null {
  if (!v || typeof v !== 'object') return null
  const q = v as Record<string, unknown>
  const prompt = clip(q.prompt ?? q.question, 300)
  if (!prompt) return null
  let type: QuestionType = q.type === 'choice' || q.type === 'fill' || q.type === 'short' ? q.type : 'short'
  const options = Array.isArray(q.options) ? q.options.slice(0, 6).map(optionLabel) : []
  let answer = clip(q.answer, 200)
  if (type === 'choice') {
    const letter = choiceLetter(answer, options)
    if (options.length < 2 || !letter) {
      // A choice question without usable options or key: ask it as a short answer.
      type = 'short'
      answer = answer || ''
    } else answer = letter
  }
  if (!answer && type !== 'short') type = 'short'
  return {
    type,
    prompt,
    options: type === 'choice' ? options : [],
    answer,
    explanation: clip(q.explanation, 300),
  }
}

export function parseLessonScript(text: string): LessonScript {
  const o = extractJson(text)
  const segments: LessonSegment[] = []
  for (const s of Array.isArray(o.segments) ? (o.segments as Record<string, unknown>[]) : []) {
    if (!s || typeof s !== 'object') continue
    const question = parseQuestion(s.question)
    const explain = clip(s.explain, 1200)
    if (question && explain) segments.push({ explain, question })
  }
  if (!segments.length) throw new TeachParseError('no segments in the lesson')
  return { intro: clip(o.intro, 400), segments: segments.slice(0, 6), summary: clip(o.summary, 400) }
}

// ---- 批改 ----

export interface GradeResult {
  correct: boolean
  /** 0–100. */
  score: number
  feedback: string
  /** The right answer, as shown to the child. */
  answer: string
}

export function parseGrade(text: string): GradeResult {
  const o = extractJson(text)
  const rawScore = typeof o.score === 'number' ? o.score : Number(o.score)
  const correct =
    typeof o.correct === 'boolean'
      ? o.correct
      : o.correct === 'true' || (Number.isFinite(rawScore) && rawScore >= 60)
  const score = Number.isFinite(rawScore)
    ? Math.round(Math.min(100, Math.max(0, rawScore)))
    : correct
      ? 100
      : 0
  const feedback = clip(o.feedback, 300)
  if (!feedback && typeof o.correct !== 'boolean') throw new TeachParseError('empty grade')
  return { correct, score, feedback, answer: clip(o.answer, 300) }
}

// ---- 作答规范化与本机批改 ----

/**
 * The child's answer as typed, with the Chinese IME's full-width letters,
 * digits and punctuation made half-width (NFKC) and spaces tidied.
 */
export const halfWidth = (s: string): string => s.normalize('NFKC').replace(/\s+/g, ' ').trim()

// Spaces and punctuation, ASCII and Chinese (no \p{P}: kept to what every engine has).
const PUNCT = /[\s.,!?;:'"()[\]{}<>\-_~`@#$%^&*+=|\\/—…·、。，！？；：“”‘’（）【】《》「」『』〈〉￥]/g

/** For comparing answers: half-width, lower case, no spaces or punctuation. */
export const normalizeAnswer = (s: string): string => halfWidth(s).toLowerCase().replace(PUNCT, '')

/** The letter a choice answer means ("b", "Ｂ", "B.", "B、草原" or the option's text). */
export function choiceLetter(response: string, options: string[]): string | null {
  const r = halfWidth(response)
  const m = /^([A-Ha-h])(?:$|[\s.、:)）])/.exec(r)
  if (m) {
    const letter = m[1]!.toUpperCase()
    return options.length && LETTERS.indexOf(letter) >= options.length ? null : letter
  }
  const n = normalizeAnswer(r)
  if (!n) return null
  const i = options.findIndex((o) => normalizeAnswer(o.replace(/^[A-H]\.\s*/, '')) === n)
  return i >= 0 ? LETTERS[i]! : null
}

/**
 * Grades on the phone when it can be sure: choice questions always, fill-in
 * questions when the answer matches one of the accepted ones. null = ask AI.
 */
export function gradeLocally(q: TeachQuestion, response: string): GradeResult | null {
  const typed = normalizeAnswer(response)
  if (!typed) return { correct: false, score: 0, feedback: '', answer: shownAnswer(q) }
  if (q.type === 'choice') {
    const ok = choiceLetter(response, q.options) === q.answer
    return { correct: ok, score: ok ? 100 : 0, feedback: q.explanation, answer: shownAnswer(q) }
  }
  if (q.type === 'fill') {
    const accepted = q.answer.split(/[|｜]/).map(normalizeAnswer).filter(Boolean)
    if (accepted.includes(typed))
      return { correct: true, score: 100, feedback: q.explanation, answer: shownAnswer(q) }
  }
  return null
}

/** The right answer for the feedback card ("B. 草原" for a choice). */
export function shownAnswer(q: TeachQuestion): string {
  if (q.type === 'choice') return q.options[LETTERS.indexOf(q.answer)] ?? q.answer
  if (q.type === 'fill') return q.answer.split(/[|｜]/).join(' / ')
  return q.answer
}
