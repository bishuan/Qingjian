/** AI 教学 progress: how far 备课 has come, and how far the child is in the course. */
import { PLAN_GROUP_CHARS } from './prompts'

export type LessonStatus = 'todo' | 'active' | 'done'

export interface CourseProgress {
  total: number
  done: number
  /** 0–100, whole numbers. */
  percent: number
  /** Average of the finished lessons' scores (null before any). */
  average: number | null
  /** The lesson to continue with: the first active one, else the first not done (-1: all done). */
  next: number
}

export function courseProgress(lessons: { status: LessonStatus; score: number }[]): CourseProgress {
  const total = lessons.length
  const finished = lessons.filter((l) => l.status === 'done')
  const scored = finished.filter((l) => l.score >= 0)
  const active = lessons.findIndex((l) => l.status === 'active')
  return {
    total,
    done: finished.length,
    percent: total ? Math.round((finished.length / total) * 100) : 0,
    average: scored.length ? Math.round(scored.reduce((s, l) => s + l.score, 0) / scored.length) : null,
    next: active >= 0 ? active : lessons.findIndex((l) => l.status !== 'done'),
  }
}

/** A lesson's score: the average of its answers (-1 when nothing was answered). */
export function lessonScore(answers: { score: number }[]): number {
  if (!answers.length) return -1
  return Math.round(answers.reduce((s, a) => s + a.score, 0) / answers.length)
}

export type PrepPhase = 'reading' | 'planning' | 'ready'

export interface PrepProgress {
  phase: PrepPhase
  done: number
  total: number
  percent: number
}

/**
 * 备课 progress over its requests: one per chunk, then one per outline group
 * (estimated from the chunk count until the groups exist).
 */
export function prepProgress(p: {
  chunks: { status: string }[]
  plans: { status: string }[]
  ready: boolean
}): PrepProgress {
  const reads = p.chunks.length
  const readDone = p.chunks.filter((c) => c.status !== 'pending').length
  const plans = p.plans.length || Math.max(1, Math.ceil((reads * 300) / PLAN_GROUP_CHARS))
  const planDone = p.plans.filter((c) => c.status !== 'pending').length
  const total = reads + plans
  const done = p.ready ? total : readDone + planDone
  const phase: PrepPhase = p.ready ? 'ready' : readDone < reads || !p.plans.length ? 'reading' : 'planning'
  return {
    phase: phase === 'reading' && readDone === reads && reads > 0 ? 'planning' : phase,
    done,
    total,
    percent: total ? Math.min(100, Math.floor((done / total) * 100)) : 0,
  }
}
