/**
 * A lesson in class (技术方案 §9.1): 开场 → for each segment 讲解 → 提问 →
 * 批改反馈 → … → 总结 → done. The cursor is saved after every step, so a
 * child who leaves in the middle comes back to the same place.
 */
import type { LessonScript } from './parse'

export type LessonStep = 'intro' | 'explain' | 'question' | 'feedback' | 'summary' | 'done'

export interface LessonCursor {
  step: LessonStep
  segment: number
}

export const LESSON_START: LessonCursor = { step: 'intro', segment: 0 }

/** `next` moves on from 开场 / 讲解 / 反馈 / 总结; `answered` from a question to its feedback. */
export type LessonEvent = 'next' | 'answered'

export function nextCursor(script: LessonScript, c: LessonCursor, ev: LessonEvent): LessonCursor {
  const n = script.segments.length
  if (ev === 'answered') return c.step === 'question' ? { step: 'feedback', segment: c.segment } : c
  switch (c.step) {
    case 'intro':
      return n ? { step: 'explain', segment: 0 } : { step: 'summary', segment: 0 }
    case 'explain':
      return { step: 'question', segment: c.segment }
    case 'question':
      return c // only an answer moves past a question
    case 'feedback':
      return c.segment + 1 < n ? { step: 'explain', segment: c.segment + 1 } : { step: 'summary', segment: n }
    case 'summary':
      return { step: 'done', segment: n }
    case 'done':
      return c
  }
}

/** A saved cursor, checked against the script (anything odd starts the lesson over). */
export function toCursor(v: unknown, script: LessonScript | null): LessonCursor {
  if (!v || typeof v !== 'object') return LESSON_START
  const o = v as Partial<LessonCursor>
  const steps: LessonStep[] = ['intro', 'explain', 'question', 'feedback', 'summary', 'done']
  if (!o.step || !steps.includes(o.step)) return LESSON_START
  const segment = typeof o.segment === 'number' && o.segment >= 0 ? Math.floor(o.segment) : 0
  const n = script?.segments.length ?? 0
  if ((o.step === 'explain' || o.step === 'question' || o.step === 'feedback') && segment >= n)
    return LESSON_START
  return { step: o.step, segment }
}

/** Steps in the lesson (for its progress bar) and how many are behind the cursor. */
export function lessonSteps(script: LessonScript, c: LessonCursor): { done: number; total: number } {
  const n = script.segments.length
  const total = 2 * n + 2
  const done =
    c.step === 'intro'
      ? 0
      : c.step === 'explain'
        ? 1 + 2 * c.segment
        : c.step === 'question'
          ? 2 + 2 * c.segment
          : c.step === 'feedback'
            ? 3 + 2 * c.segment
            : c.step === 'summary'
              ? total - 1
              : total
  return { done: Math.min(done, total), total }
}

/** Every segment the child has gone past (the transcript shown above the current step). */
export function shownSegments(c: LessonCursor, n: number): number {
  if (c.step === 'intro') return 0
  if (c.step === 'summary' || c.step === 'done') return n
  return Math.min(n, c.segment + 1)
}
