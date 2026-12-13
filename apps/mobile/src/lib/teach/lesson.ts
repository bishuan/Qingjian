/**
 * 上课 (技术方案 §9.1): the lesson's script is written by AI the first time
 * the lesson is opened (and kept, so taking it again costs nothing); answers
 * are graded on the phone when that is certain (choices, exact fill-ins) and
 * by AI otherwise. Both are saved to the store as soon as they are known.
 */
import {
  gradeLocally,
  gradeMessages,
  halfWidth,
  lessonMessages,
  parseGrade,
  parseLessonScript,
  TeachParseError,
  type GradeResult,
  type LessonScript,
} from '@qingjian/core'
import { askWithRetry, type TeachAiOptions } from './prep'
import type { Answer, Lesson, TeachStore } from './store'

/** The lesson's script: the saved one, else a new one from AI (asked twice at most). */
export async function ensureScript(
  store: TeachStore,
  lesson: Lesson,
  o: TeachAiOptions,
): Promise<LessonScript> {
  if (lesson.script) return lesson.script
  const messages = lessonMessages({
    bookTitle: o.bookTitle,
    lang: o.lang,
    unit: lesson.unitTitle,
    title: lesson.title,
    goals: lesson.goals,
    points: lesson.points,
    source: store.lessonSource(lesson),
  })
  let last: unknown
  for (let i = 0; i < 2; i++) {
    const answer = await askWithRetry(o, messages)
    try {
      const script = parseLessonScript(answer)
      store.saveScript(lesson.id, script)
      return script
    } catch (e) {
      if (!(e instanceof TeachParseError)) throw e
      last = e
    }
  }
  throw last
}

/**
 * Grades the child's answer to segment `segment` and records it. The typed
 * text is kept as typed, with the IME's full-width forms made half-width.
 */
export async function gradeAnswer(
  store: TeachStore,
  lesson: Lesson,
  segment: number,
  typed: string,
  o: TeachAiOptions,
): Promise<{ answer: Answer; byAi: boolean }> {
  const script = lesson.script
  const seg = script?.segments[segment]
  if (!seg) throw new Error(`no segment ${segment} in lesson ${lesson.id}`)
  const response = halfWidth(typed)
  let grade: GradeResult | null = gradeLocally(seg.question, response)
  const byAi = !grade
  if (!grade) {
    const messages = gradeMessages({
      bookTitle: o.bookTitle,
      lang: o.lang,
      question: seg.question,
      response,
      explain: seg.explain,
    })
    for (let i = 0; i < 2 && !grade; i++) {
      const answer = await askWithRetry(o, messages)
      try {
        grade = parseGrade(answer)
      } catch (e) {
        if (!(e instanceof TeachParseError) || i === 1) throw e
      }
    }
    if (grade && !grade.answer) grade = { ...grade, answer: seg.question.answer }
  }
  return { answer: store.saveAnswer(lesson, segment, seg.question, response, grade!), byAi }
}
