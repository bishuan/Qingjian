import { AiError, type ChatMessage } from '@qingjian/core'
import { describe, expect, it } from 'vitest'
import { nodeDb } from '../db/node'
import { Library, type NewBook } from '../db/repo'
import { extractBook } from './extract'
import { ensureScript, gradeAnswer } from './lesson'
import { askWithRetry, runPrep, type TeachAiOptions } from './prep'
import { TeachStore, type BookSection } from './store'

const book: NewBook = {
  hash: 'h-teach',
  format: 'epub',
  type: 'novel',
  title: '语文六年级上册',
  authors: [],
  lang: 'zh',
  series: '',
  seriesIndex: '',
  description: '',
  publisher: '',
  subjects: [],
  direction: 'ltr',
  pageCount: 0,
  size: 1,
  fileName: 'yuwen.epub',
  file: 'books/yuwen.epub',
  cover: '',
}

const longText = (n: number, word: string) =>
  Array.from({ length: n }, () => `${word.repeat(99)}。`).join('\n')

/** Three chapters → three chunks at the default 6000-character target. */
const sections: BookSection[] = [
  { index: 0, chapter: '目录', cfi: '', text: '' },
  { index: 1, chapter: '草原', cfi: 'epubcfi(/6/4!/4)', text: longText(55, '草') },
  { index: 2, chapter: '丁香结', cfi: 'epubcfi(/6/6!/4)', text: longText(55, '丁') },
  { index: 3, chapter: '古诗词三首', cfi: 'epubcfi(/6/8!/4)', text: longText(55, '诗') },
]

function setup() {
  let now = 1_700_000_000_000
  const db = nodeDb()
  const library = new Library(db, () => now)
  const b = library.addBook(book)
  const store = new TeachStore(db, () => (now += 1000))
  return { db, library, store, bookId: b.id }
}

const task = (m: ChatMessage[]) => m[m.length - 1]!.content.split('\n')[0]!

/** A fake model: answers by task, records every request, can fail on cue. */
function fakeAi(opts: { failAt?: number; bad?: (task: string, n: number) => boolean; error?: AiError } = {}) {
  const calls: string[] = []
  const ask = async (messages: ChatMessage[]) => {
    const t = task(messages)
    calls.push(t)
    if (opts.failAt !== undefined && calls.length === opts.failAt) throw opts.error ?? new AiError('network')
    if (opts.bad?.(t, calls.length)) return '对不起，我不会。'
    if (t === '任务：读书笔记') {
      const ch = /出自「([^」]+)」/.exec(messages[1]!.content)?.[1] ?? ''
      return JSON.stringify({
        title: ch,
        kind: 'lesson',
        summary: `${ch}的概要`,
        points: ['要点'],
        words: ['字词'],
      })
    }
    if (t === '任务：课程大纲') {
      const ids = [...messages[1]!.content.matchAll(/^\[(\d+)\]/gm)].map((m) => Number(m[1]))
      return `\`\`\`json\n${JSON.stringify({
        units: [
          {
            title: '第一单元',
            lessons: ids.map((i) => ({ title: `第${i + 1}课`, goals: ['目标'], chunks: [i] })),
          },
        ],
      })}\n\`\`\``
    }
    if (t === '任务：备课')
      return JSON.stringify({
        intro: '同学们好',
        segments: [
          { explain: '讲解一', question: { type: 'short', prompt: '说说草原', answer: '很美' } },
          {
            explain: '讲解二',
            question: {
              type: 'choice',
              prompt: '作者是？',
              options: ['老舍', '鲁迅', '巴金', '冰心'],
              answer: 'A',
            },
          },
        ],
        summary: '下课',
      })
    if (t === '任务：批改')
      return JSON.stringify({ correct: true, score: 90, feedback: '说得好', answer: '' })
    return '{}'
  }
  return { calls, ask }
}

const opts = (ask: TeachAiOptions['ask'], signal = new AbortController().signal): TeachAiOptions => ({
  ask,
  bookTitle: book.title,
  lang: 'zh-CN',
  signal,
  sleep: async () => {},
})

describe('TeachStore', () => {
  it('keeps the book text and its chunks; a new course replaces the old one', () => {
    const { store, bookId } = setup()
    const c = store.createCourse(bookId, sections, 'gpt-4o-mini')
    expect(c).toMatchObject({ status: 'extracted', sections: 3, model: 'gpt-4o-mini' })
    expect(c.chars).toBe(3 * (55 * 100 + 54))
    expect(store.sections(bookId).map((s) => s.chapter)).toEqual(['草原', '丁香结', '古诗词三首'])
    const chunks = store.chunks(bookId)
    expect(chunks).toHaveLength(3)
    expect(chunks.every((x) => x.status === 'pending')).toBe(true)
    expect(store.chunkSource(bookId, chunks[1]!)).toMatch(/^【丁香结】\n丁+/)
    store.createCourse(bookId, sections.slice(0, 2))
    expect(store.chunks(bookId)).toHaveLength(1)
    expect(store.summary(bookId)?.prep).toMatchObject({ phase: 'reading', done: 0 })
  })

  it('goes away with the book', () => {
    const { store, library, bookId } = setup()
    store.createCourse(bookId, sections)
    library.deleteBook(bookId)
    expect(store.course(bookId)).toBeNull()
    expect(store.chunks(bookId)).toEqual([])
  })
})

describe('备课', () => {
  it('reads every chunk, plans the course and writes the lessons', async () => {
    const { store, bookId } = setup()
    store.createCourse(bookId, sections)
    const ai = fakeAi()
    expect(await runPrep(store, bookId, opts(ai.ask))).toBe('ready')
    expect(ai.calls).toEqual(['任务：读书笔记', '任务：读书笔记', '任务：读书笔记', '任务：课程大纲'])
    const lessons = store.lessons(bookId)
    expect(lessons.map((l) => [l.idx, l.unitTitle, l.title, l.chunks])).toEqual([
      [0, '第一单元', '第1课', [0]],
      [1, '第一单元', '第2课', [1]],
      [2, '第一单元', '第3课', [2]],
    ])
    expect(store.lessonRefs(lessons[1]!)).toEqual([{ chapter: '丁香结', cfi: 'epubcfi(/6/6!/4)' }])
    const s = store.summary(bookId)!
    expect(s.course.status).toBe('ready')
    expect(s.prep).toMatchObject({ phase: 'ready', percent: 100 })
    expect(s.progress).toMatchObject({ total: 3, done: 0, next: 0 })
    expect(s.units).toBe(1)
    // Running again does nothing.
    expect(await runPrep(store, bookId, opts(ai.ask))).toBe('ready')
    expect(ai.calls).toHaveLength(4)
  })

  it('resumes after a pause without asking again for what is done', async () => {
    const { store, bookId } = setup()
    store.createCourse(bookId, sections)
    const ctl = new AbortController()
    const first = fakeAi()
    let n = 0
    const pausing: TeachAiOptions['ask'] = async (m) => {
      if (++n === 2) {
        ctl.abort()
        throw new AiError('network')
      }
      return first.ask(m)
    }
    expect(await runPrep(store, bookId, opts(pausing, ctl.signal))).toBe('paused')
    expect(store.course(bookId)?.status).toBe('paused')
    expect(store.chunks(bookId).map((c) => c.status)).toEqual(['done', 'pending', 'pending'])
    expect(store.summary(bookId)?.prep).toMatchObject({ phase: 'reading', done: 1, total: 4 })
    const second = fakeAi()
    expect(await runPrep(store, bookId, opts(second.ask))).toBe('ready')
    expect(second.calls).toEqual(['任务：读书笔记', '任务：读书笔记', '任务：课程大纲'])
  })

  it('retries transient errors and stops on errors the user must fix', async () => {
    const { store, bookId } = setup()
    store.createCourse(bookId, sections)
    const flaky = fakeAi({ failAt: 2, error: new AiError('rate') })
    expect(await runPrep(store, bookId, opts(flaky.ask))).toBe('ready')
    expect(flaky.calls).toHaveLength(5) // one request asked twice

    const other = setup()
    other.store.createCourse(other.bookId, sections)
    const keyless = fakeAi({ failAt: 3, error: new AiError('key') })
    expect(await runPrep(other.store, other.bookId, opts(keyless.ask))).toBe('error')
    expect(other.store.course(other.bookId)).toMatchObject({ status: 'error', error: 'key' })
    expect(other.store.chunks(other.bookId).map((c) => c.status)).toEqual(['done', 'done', 'pending'])
    // 继续备课 after fixing the key: only what is left.
    const fixed = fakeAi()
    expect(await runPrep(other.store, other.bookId, opts(fixed.ask))).toBe('ready')
    expect(fixed.calls).toEqual(['任务：读书笔记', '任务：课程大纲'])
  })

  it('gives up on a retried transient error after three waits', async () => {
    let calls = 0
    const waits: number[] = []
    const o: TeachAiOptions = {
      ...opts(async () => {
        calls++
        throw new AiError('timeout')
      }),
      sleep: async (ms) => void waits.push(ms),
    }
    await expect(askWithRetry(o, [])).rejects.toMatchObject({ kind: 'timeout' })
    expect(calls).toBe(4)
    expect(waits).toEqual([2000, 6000, 18000])
  })

  it('falls back to notes and an outline of its own when answers do not parse', async () => {
    const { store, bookId } = setup()
    store.createCourse(bookId, sections)
    // The 2nd chunk never gets JSON; the outline never does either.
    const ai = fakeAi({
      bad: (t, n) => (t === '任务：读书笔记' && (n === 2 || n === 3)) || t === '任务：课程大纲',
    })
    expect(await runPrep(store, bookId, opts(ai.ask))).toBe('ready')
    expect(ai.calls.filter((t) => t === '任务：读书笔记')).toHaveLength(4)
    expect(ai.calls.filter((t) => t === '任务：课程大纲')).toHaveLength(2)
    const chunks = store.chunks(bookId)
    expect(chunks[1]).toMatchObject({ status: 'failed', digest: { title: '丁香结' } })
    expect(store.plans(bookId)[0]!.status).toBe('failed')
    expect(store.lessons(bookId).map((l) => l.chunks)).toEqual([[0, 1], [2]])
  })
})

describe('上课', () => {
  async function ready() {
    const s = setup()
    s.store.createCourse(s.bookId, sections)
    await runPrep(s.store, s.bookId, opts(fakeAi().ask))
    return s
  }

  it('writes a lesson script once and keeps it', async () => {
    const { store, bookId } = await ready()
    const lesson = store.startLesson(store.lessons(bookId)[0]!.id)!
    expect(lesson).toMatchObject({ status: 'active', attempt: 1, cursor: { step: 'intro', segment: 0 } })
    const ai = fakeAi()
    const script = await ensureScript(store, lesson, opts(ai.ask))
    expect(script.segments).toHaveLength(2)
    expect(ai.calls).toEqual(['任务：备课'])
    await ensureScript(store, store.lesson(lesson.id)!, opts(ai.ask))
    expect(ai.calls).toHaveLength(1)
  })

  it('grades, records answers, scores the lesson and fills the 错题本', async () => {
    const { store, bookId } = await ready()
    const ai = fakeAi()
    let lesson = store.startLesson(store.lessons(bookId)[0]!.id)!
    await ensureScript(store, lesson, opts(ai.ask))
    lesson = store.lesson(lesson.id)!
    store.saveCursor(lesson.id, { step: 'question', segment: 0 })
    expect(store.lesson(lesson.id)!.cursor).toEqual({ step: 'question', segment: 0 })

    // A short answer goes to AI (typed with the IME's full-width digits).
    const short = await gradeAnswer(store, lesson, 0, '很美２０２６', opts(ai.ask))
    expect(short.byAi).toBe(true)
    expect(short.answer).toMatchObject({ response: '很美2026', correct: true, score: 90, answer: '很美' })
    // A choice is graded on the phone: no request.
    const before = ai.calls.length
    const choice = await gradeAnswer(store, lesson, 1, 'Ｃ', opts(ai.ask))
    expect(choice.byAi).toBe(false)
    expect(ai.calls).toHaveLength(before)
    expect(choice.answer).toMatchObject({ correct: false, score: 0, answer: 'A. 老舍' })

    const done = store.finishLesson(lesson.id)!
    expect(done).toMatchObject({ status: 'done', score: 45 })
    expect(store.summary(bookId)!.progress).toMatchObject({ done: 1, average: 45, next: 1 })
    const mistakes = store.mistakes(bookId)
    expect(mistakes).toHaveLength(1)
    expect(mistakes[0]).toMatchObject({
      lessonTitle: '第1课',
      response: 'C',
      question: { prompt: '作者是？' },
    })
    store.markReviewed(mistakes[0]!.id)
    expect(store.mistakes(bookId)).toEqual([])
    expect(store.summary(bookId)!.mistakes).toBe(0)

    // Taking the lesson again: a new attempt from the start, the script reused.
    const again = store.startLesson(lesson.id)!
    expect(again).toMatchObject({ status: 'active', attempt: 2, cursor: { step: 'intro', segment: 0 } })
    expect(again.script?.intro).toBe('同学们好')
    expect(store.answers(lesson.id, 2)).toEqual([])
  })

  it('lets a failed AI grade be retried without recording anything', async () => {
    const { store, bookId } = await ready()
    let lesson = store.startLesson(store.lessons(bookId)[0]!.id)!
    await ensureScript(store, lesson, opts(fakeAi().ask))
    lesson = store.lesson(lesson.id)!
    const down: TeachAiOptions['ask'] = async () => {
      throw new AiError('quota')
    }
    await expect(gradeAnswer(store, lesson, 0, '答案', opts(down))).rejects.toMatchObject({ kind: 'quota' })
    expect(store.answers(lesson.id, 1)).toEqual([])
  })
})

describe('extractBook', () => {
  it('reads section after section until the count the page gave', async () => {
    const seen: string[] = []
    const texts = ['', '第一章正文', '   ', '第二章正文']
    const got = await extractBook(
      async (i) => ({
        index: i,
        total: texts.length,
        chapter: `c${i}`,
        text: texts[i] ?? '',
        cfi: `cfi${i}`,
      }),
      (done, total) => seen.push(`${done}/${total}`),
    )
    expect(got).toEqual([
      { index: 1, chapter: 'c1', cfi: 'cfi1', text: '第一章正文' },
      { index: 3, chapter: 'c3', cfi: 'cfi3', text: '第二章正文' },
    ])
    expect(seen).toEqual(['1/4', '2/4', '3/4', '4/4'])
    // A section that does not answer counts as empty.
    expect(
      await extractBook(
        async () => null,
        () => {},
      ),
    ).toEqual([])
  })
})
