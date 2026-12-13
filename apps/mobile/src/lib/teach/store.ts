/**
 * AI 教学 on the phone (技术方案 §9.1): one course per book in SQLite — the
 * book's text as read by the reading page, the chunks with their 备课 notes,
 * the outline groups, the lessons (script, where the child is, score) and
 * every answer (the 错题本). Everything works offline once 备课 is done.
 */
import {
  chunkText,
  courseProgress,
  LESSON_SOURCE_MAX,
  lessonScore,
  newId,
  planChunks,
  prepProgress,
  TEACH_PROMPT_VERSION,
  toCursor,
  type ChunkDigest,
  type ChunkPart,
  type CourseProgress,
  type GradeResult,
  type LessonCursor,
  type LessonScript,
  type LessonStatus,
  type OutlineUnit,
  type PrepProgress,
  type TeachQuestion,
  type TeachSection,
} from '@qingjian/core'
import type { SqlDb } from '../db/sql'

/** extracted: the text is read, waiting for 确认备课; paused / error: stopped part way. */
export type CourseStatus = 'extracted' | 'reading' | 'planning' | 'ready' | 'paused' | 'error'

export interface Course {
  bookId: string
  status: CourseStatus
  /** AiErrorKind (or a short reason) when status is error. */
  error: string
  promptVersion: number
  model: string
  chars: number
  sections: number
  createdAt: number
  updatedAt: number
  readyAt: number
}

export interface BookSection extends TeachSection {
  cfi: string
}

export interface ChunkRow {
  idx: number
  parts: ChunkPart[]
  chapter: string
  chars: number
  status: 'pending' | 'done' | 'failed'
  digest: ChunkDigest | null
  error: string
  attempts: number
}

export interface PlanRow {
  idx: number
  chunks: number[]
  status: 'pending' | 'done' | 'failed'
  units: OutlineUnit[] | null
  error: string
  attempts: number
}

export interface Lesson {
  id: string
  bookId: string
  idx: number
  unitIdx: number
  unitTitle: string
  title: string
  goals: string[]
  points: string[]
  chunks: number[]
  status: LessonStatus
  script: LessonScript | null
  cursor: LessonCursor
  attempt: number
  score: number
  startedAt: number
  finishedAt: number
}

export interface Answer {
  id: string
  lessonId: string
  attempt: number
  segment: number
  question: TeachQuestion
  response: string
  correct: boolean
  score: number
  feedback: string
  answer: string
  createdAt: number
  reviewed: boolean
}

export interface Mistake extends Answer {
  lessonTitle: string
  lessonIdx: number
}

/** What the shelf and the AI sheet show about a book's course. */
export interface CourseSummary {
  course: Course
  prep: PrepProgress
  progress: CourseProgress
  units: number
  mistakes: number
}

const json = <T>(s: string, fallback: T): T => {
  if (!s) return fallback
  try {
    return JSON.parse(s) as T
  } catch {
    return fallback
  }
}

interface CourseDb {
  book_id: string
  status: string
  error: string
  prompt_version: number
  model: string
  chars: number
  sections: number
  created_at: number
  updated_at: number
  ready_at: number
}
interface ChunkDb {
  idx: number
  parts: string
  chapter: string
  chars: number
  status: string
  digest: string
  error: string
  attempts: number
}
interface PlanDb {
  idx: number
  chunks: string
  status: string
  result: string
  error: string
  attempts: number
}
interface LessonDb {
  id: string
  book_id: string
  idx: number
  unit_idx: number
  unit_title: string
  title: string
  goals: string
  points: string
  chunks: string
  status: string
  script: string
  cursor: string
  attempt: number
  score: number
  started_at: number
  finished_at: number
}
interface AnswerDb {
  id: string
  lesson_id: string
  attempt: number
  segment: number
  question: string
  response: string
  correct: number
  score: number
  feedback: string
  answer: string
  created_at: number
  reviewed: number
}

const toCourse = (r: CourseDb): Course => ({
  bookId: r.book_id,
  status: r.status as CourseStatus,
  error: r.error,
  promptVersion: r.prompt_version,
  model: r.model,
  chars: r.chars,
  sections: r.sections,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  readyAt: r.ready_at,
})

const toLesson = (r: LessonDb): Lesson => {
  const script = json<LessonScript | null>(r.script, null)
  return {
    id: r.id,
    bookId: r.book_id,
    idx: r.idx,
    unitIdx: r.unit_idx,
    unitTitle: r.unit_title,
    title: r.title,
    goals: json<string[]>(r.goals, []),
    points: json<string[]>(r.points, []),
    chunks: json<number[]>(r.chunks, []),
    status: r.status as LessonStatus,
    script,
    cursor: toCursor(json<unknown>(r.cursor, null), script),
    attempt: r.attempt,
    score: r.score,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
  }
}

const toAnswer = (r: AnswerDb): Answer => ({
  id: r.id,
  lessonId: r.lesson_id,
  attempt: r.attempt,
  segment: r.segment,
  question: json<TeachQuestion>(r.question, {
    type: 'short',
    prompt: '',
    options: [],
    answer: '',
    explanation: '',
  }),
  response: r.response,
  correct: !!r.correct,
  score: r.score,
  feedback: r.feedback,
  answer: r.answer,
  createdAt: r.created_at,
  reviewed: !!r.reviewed,
})

export class TeachStore {
  private listeners = new Set<(bookId: string) => void>()
  /** Bumped on every change: React snapshots key on it. */
  version = 0

  constructor(
    readonly db: SqlDb,
    private readonly now: () => number = Date.now,
  ) {}

  subscribe = (fn: (bookId: string) => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private changed(bookId: string): void {
    this.version++
    for (const fn of this.listeners) fn(bookId)
  }

  // ---- course ----

  course(bookId: string): Course | null {
    const r = this.db.get<CourseDb>('SELECT * FROM teach_courses WHERE book_id = ?', bookId)
    return r ? toCourse(r) : null
  }

  /**
   * Starts a course over from the book's text: the sections and the chunks
   * of 备课 (status extracted, nothing sent yet). An old course is replaced.
   */
  createCourse(bookId: string, sections: BookSection[], model = ''): Course {
    const now = this.now()
    const kept = sections.filter((s) => s.text.trim())
    const chunks = planChunks(kept)
    const chars = kept.reduce((n, s) => n + s.text.length, 0)
    this.db.transaction(() => {
      this.db.run('DELETE FROM teach_courses WHERE book_id = ?', bookId)
      this.db.run(
        `INSERT INTO teach_courses (book_id, status, prompt_version, model, chars, sections, created_at, updated_at)
         VALUES (?, 'extracted', ?, ?, ?, ?, ?, ?)`,
        bookId,
        TEACH_PROMPT_VERSION,
        model,
        chars,
        kept.length,
        now,
        now,
      )
      for (const s of kept)
        this.db.run(
          'INSERT INTO teach_sections (book_id, idx, chapter, cfi, text) VALUES (?, ?, ?, ?, ?)',
          bookId,
          s.index,
          s.chapter,
          s.cfi,
          s.text,
        )
      for (const c of chunks)
        this.db.run(
          'INSERT INTO teach_chunks (book_id, idx, parts, chapter, chars) VALUES (?, ?, ?, ?, ?)',
          bookId,
          c.idx,
          JSON.stringify(c.parts),
          c.chapter,
          c.chars,
        )
    })
    this.changed(bookId)
    return this.course(bookId)!
  }

  setStatus(bookId: string, status: CourseStatus, error = ''): void {
    this.db.run(
      'UPDATE teach_courses SET status = ?, error = ?, updated_at = ? WHERE book_id = ?',
      status,
      error,
      this.now(),
      bookId,
    )
    this.changed(bookId)
  }

  deleteCourse(bookId: string): void {
    this.db.run('DELETE FROM teach_courses WHERE book_id = ?', bookId)
    this.changed(bookId)
  }

  sections(bookId: string): BookSection[] {
    return this.db
      .all<{ idx: number; chapter: string; cfi: string; text: string }>(
        'SELECT idx, chapter, cfi, text FROM teach_sections WHERE book_id = ? ORDER BY idx',
        bookId,
      )
      .map((r) => ({ index: r.idx, chapter: r.chapter, cfi: r.cfi, text: r.text }))
  }

  // ---- 备课: notes ----

  chunks(bookId: string): ChunkRow[] {
    return this.db
      .all<ChunkDb>('SELECT * FROM teach_chunks WHERE book_id = ? ORDER BY idx', bookId)
      .map((r) => ({
        idx: r.idx,
        parts: json<ChunkPart[]>(r.parts, []),
        chapter: r.chapter,
        chars: r.chars,
        status: r.status as ChunkRow['status'],
        digest: json<ChunkDigest | null>(r.digest, null),
        error: r.error,
        attempts: r.attempts,
      }))
  }

  saveDigest(bookId: string, idx: number, digest: ChunkDigest, status: 'done' | 'failed', error = ''): void {
    this.db.run(
      'UPDATE teach_chunks SET digest = ?, status = ?, error = ? WHERE book_id = ? AND idx = ?',
      JSON.stringify(digest),
      status,
      error,
      bookId,
      idx,
    )
    this.changed(bookId)
  }

  /** Counts a request whose answer could not be used; returns the new count. */
  bumpAttempts(table: 'chunks' | 'plans', bookId: string, idx: number): number {
    const t = table === 'chunks' ? 'teach_chunks' : 'teach_plans'
    this.db.run(`UPDATE ${t} SET attempts = attempts + 1 WHERE book_id = ? AND idx = ?`, bookId, idx)
    return (
      this.db.get<{ attempts: number }>(
        `SELECT attempts FROM ${t} WHERE book_id = ? AND idx = ?`,
        bookId,
        idx,
      )?.attempts ?? 0
    )
  }

  /** The text of a chunk, rebuilt from the sections. */
  chunkSource(bookId: string, chunk: Pick<ChunkRow, 'idx' | 'parts' | 'chapter' | 'chars'>): string {
    return chunkText(chunk, this.sections(bookId))
  }

  // ---- 备课: outline ----

  plans(bookId: string): PlanRow[] {
    return this.db
      .all<PlanDb>('SELECT * FROM teach_plans WHERE book_id = ? ORDER BY idx', bookId)
      .map((r) => ({
        idx: r.idx,
        chunks: json<number[]>(r.chunks, []),
        status: r.status as PlanRow['status'],
        units: json<OutlineUnit[] | null>(r.result, null),
        error: r.error,
        attempts: r.attempts,
      }))
  }

  createPlans(bookId: string, groups: number[][]): void {
    this.db.transaction(() => {
      this.db.run('DELETE FROM teach_plans WHERE book_id = ?', bookId)
      groups.forEach((g, i) =>
        this.db.run(
          'INSERT INTO teach_plans (book_id, idx, chunks) VALUES (?, ?, ?)',
          bookId,
          i,
          JSON.stringify(g),
        ),
      )
    })
    this.changed(bookId)
  }

  savePlan(bookId: string, idx: number, units: OutlineUnit[], status: 'done' | 'failed', error = ''): void {
    this.db.run(
      'UPDATE teach_plans SET result = ?, status = ?, error = ? WHERE book_id = ? AND idx = ?',
      JSON.stringify(units),
      status,
      error,
      bookId,
      idx,
    )
    this.changed(bookId)
  }

  /** Writes the lessons of the merged outline and marks the course ready. */
  saveLessons(bookId: string, units: OutlineUnit[]): void {
    const now = this.now()
    this.db.transaction(() => {
      this.db.run('DELETE FROM teach_lessons WHERE book_id = ?', bookId)
      let idx = 0
      units.forEach((u, ui) => {
        for (const l of u.lessons)
          this.db.run(
            `INSERT INTO teach_lessons (id, book_id, idx, unit_idx, unit_title, title, goals, points, chunks, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            newId(now),
            bookId,
            idx++,
            ui,
            u.title,
            l.title,
            JSON.stringify(l.goals),
            JSON.stringify(l.points),
            JSON.stringify(l.chunks),
            now,
          )
      })
      this.db.run(
        `UPDATE teach_courses SET status = 'ready', error = '', ready_at = ?, updated_at = ? WHERE book_id = ?`,
        now,
        now,
        bookId,
      )
    })
    this.changed(bookId)
  }

  // ---- lessons ----

  lessons(bookId: string): Lesson[] {
    return this.db
      .all<LessonDb>('SELECT * FROM teach_lessons WHERE book_id = ? ORDER BY idx', bookId)
      .map(toLesson)
  }

  lesson(id: string): Lesson | null {
    const r = this.db.get<LessonDb>('SELECT * FROM teach_lessons WHERE id = ?', id)
    return r ? toLesson(r) : null
  }

  /** The lesson's book text for its 备课 request (its chunks, at most LESSON_SOURCE_MAX). */
  lessonSource(lesson: Pick<Lesson, 'bookId' | 'chunks'>): string {
    const sections = new Map(this.sections(lesson.bookId).map((s) => [s.index, s]))
    const wanted = new Set(lesson.chunks)
    let out = ''
    for (const c of this.chunks(lesson.bookId)) {
      if (!wanted.has(c.idx)) continue
      out += (out ? '\n' : '') + chunkText(c, sections)
      if (out.length >= LESSON_SOURCE_MAX) break
    }
    return out.slice(0, LESSON_SOURCE_MAX)
  }

  /** Where the lesson is in the book: its chapters, with a CFI to open each at. */
  lessonRefs(lesson: Pick<Lesson, 'bookId' | 'chunks'>): { chapter: string; cfi: string }[] {
    const sections = new Map(this.sections(lesson.bookId).map((s) => [s.index, s]))
    const wanted = new Set(lesson.chunks)
    const out: { chapter: string; cfi: string }[] = []
    for (const c of this.chunks(lesson.bookId)) {
      if (!wanted.has(c.idx)) continue
      for (const p of c.parts) {
        const s = sections.get(p.section)
        if (s && !out.some((r) => r.chapter === s.chapter && r.cfi === s.cfi))
          out.push({ chapter: s.chapter, cfi: s.cfi })
      }
    }
    return out
  }

  saveScript(id: string, script: LessonScript): void {
    const l = this.lesson(id)
    if (!l) return
    this.db.run(
      `UPDATE teach_lessons SET script = ?, cursor = '', updated_at = ? WHERE id = ?`,
      JSON.stringify(script),
      this.now(),
      id,
    )
    this.changed(l.bookId)
  }

  /**
   * Opens a lesson for class: a lesson not started yet (or done, and taken
   * again) starts a new attempt at the beginning; an active one carries on.
   */
  startLesson(id: string): Lesson | null {
    const l = this.lesson(id)
    if (!l) return null
    if (l.status !== 'active') {
      const now = this.now()
      this.db.run(
        `UPDATE teach_lessons SET status = 'active', cursor = '', attempt = attempt + 1, started_at = ?,
         updated_at = ? WHERE id = ?`,
        now,
        now,
        id,
      )
      this.changed(l.bookId)
    }
    return this.lesson(id)
  }

  saveCursor(id: string, cursor: LessonCursor): void {
    const l = this.lesson(id)
    if (!l) return
    this.db.run(
      'UPDATE teach_lessons SET cursor = ?, updated_at = ? WHERE id = ?',
      JSON.stringify(cursor),
      this.now(),
      id,
    )
    this.changed(l.bookId)
  }

  /** Ends the lesson: done, with the average score of this attempt's answers. */
  finishLesson(id: string): Lesson | null {
    const l = this.lesson(id)
    if (!l) return null
    const score = lessonScore(this.answers(id, l.attempt))
    const now = this.now()
    this.db.run(
      `UPDATE teach_lessons SET status = 'done', score = ?, finished_at = ?, updated_at = ? WHERE id = ?`,
      score,
      now,
      now,
      id,
    )
    this.changed(l.bookId)
    return this.lesson(id)
  }

  // ---- answers ----

  /** Records the graded answer to a segment's question (replacing an earlier one in this attempt). */
  saveAnswer(
    lesson: Pick<Lesson, 'id' | 'bookId' | 'attempt'>,
    segment: number,
    q: TeachQuestion,
    response: string,
    g: GradeResult,
  ): Answer {
    const id = newId(this.now())
    this.db.transaction(() => {
      this.db.run(
        'DELETE FROM teach_answers WHERE lesson_id = ? AND attempt = ? AND segment = ?',
        lesson.id,
        lesson.attempt,
        segment,
      )
      this.db.run(
        `INSERT INTO teach_answers (id, lesson_id, book_id, attempt, segment, question, response, correct, score,
         feedback, answer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        lesson.id,
        lesson.bookId,
        lesson.attempt,
        segment,
        JSON.stringify(q),
        response,
        g.correct ? 1 : 0,
        g.score,
        g.feedback,
        g.answer,
        this.now(),
      )
    })
    this.changed(lesson.bookId)
    return this.answers(lesson.id, lesson.attempt).find((a) => a.id === id)!
  }

  answers(lessonId: string, attempt: number): Answer[] {
    return this.db
      .all<AnswerDb>(
        'SELECT * FROM teach_answers WHERE lesson_id = ? AND attempt = ? ORDER BY segment',
        lessonId,
        attempt,
      )
      .map(toAnswer)
  }

  /** 错题本: wrong answers not yet marked as learnt, newest first. */
  mistakes(bookId: string): Mistake[] {
    return this.db
      .all<AnswerDb & { title: string; idx: number }>(
        `SELECT a.*, l.title, l.idx FROM teach_answers a JOIN teach_lessons l ON l.id = a.lesson_id
         WHERE a.book_id = ? AND a.correct = 0 AND a.reviewed = 0 ORDER BY a.created_at DESC`,
        bookId,
      )
      .map((r) => ({ ...toAnswer(r), lessonTitle: r.title, lessonIdx: r.idx }))
  }

  markReviewed(answerId: string): void {
    const r = this.db.get<{ book_id: string }>('SELECT book_id FROM teach_answers WHERE id = ?', answerId)
    if (!r) return
    this.db.run('UPDATE teach_answers SET reviewed = 1 WHERE id = ?', answerId)
    this.changed(r.book_id)
  }

  // ---- summary ----

  summary(bookId: string): CourseSummary | null {
    const course = this.course(bookId)
    if (!course) return null
    const lessons = this.db.all<{ status: LessonStatus; score: number; unit_idx: number }>(
      'SELECT status, score, unit_idx FROM teach_lessons WHERE book_id = ? ORDER BY idx',
      bookId,
    )
    const chunks = this.db.all<{ status: string }>(
      'SELECT status FROM teach_chunks WHERE book_id = ?',
      bookId,
    )
    const plans = this.db.all<{ status: string }>('SELECT status FROM teach_plans WHERE book_id = ?', bookId)
    const mistakes =
      this.db.get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM teach_answers WHERE book_id = ? AND correct = 0 AND reviewed = 0',
        bookId,
      )?.n ?? 0
    return {
      course,
      prep: prepProgress({ chunks, plans, ready: course.status === 'ready' }),
      progress: courseProgress(lessons),
      units: new Set(lessons.map((l) => l.unit_idx)).size,
      mistakes,
    }
  }
}
