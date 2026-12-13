import { describe, expect, it } from 'vitest'
import { chunkText, cutPoint, groupBySize, planChunks, type TeachSection } from './chunk'
import {
  choiceLetter,
  extractJson,
  fallbackDigest,
  fallbackOutline,
  gradeLocally,
  halfWidth,
  mergeUnits,
  normalizeAnswer,
  parseDigest,
  parseGrade,
  parseLessonScript,
  parseOutline,
  parseQuestion,
  shownAnswer,
  TeachParseError,
  type LessonScript,
} from './parse'
import { courseProgress, lessonScore, prepProgress } from './progress'
import {
  digestLine,
  gradeMessages,
  lessonMessages,
  planMessages,
  prepRequestEstimate,
  readMessages,
  TEACH_MARK,
} from './prompts'
import { LESSON_START, lessonSteps, nextCursor, shownSegments, toCursor } from './session'

const para = (n: number, ch = '字') => `${ch.repeat(n - 1)}。`

describe('planChunks', () => {
  it('merges small sections into one chunk and keeps where each part came from', () => {
    const sections: TeachSection[] = [
      { index: 0, chapter: '目录', text: '  \n' },
      { index: 1, chapter: '草原', text: para(300) },
      { index: 2, chapter: '丁香结', text: para(500) },
    ]
    const chunks = planChunks(sections, { target: 2000 })
    expect(chunks).toHaveLength(1)
    expect(chunks[0]!.parts.map((p) => p.section)).toEqual([1, 2])
    expect(chunks[0]!.chapter).toBe('草原')
    expect(chunks[0]!.chars).toBe(800)
    const text = chunkText(chunks[0]!, sections)
    expect(text).toContain('【草原】')
    expect(text).toContain('【丁香结】')
    expect(text.replace(/【[^】]*】|\n/g, '')).toBe(para(300) + para(500))
  })

  it('cuts a long section at paragraph breaks near the target, never over the max', () => {
    const text = Array.from({ length: 30 }, () => para(200)).join('\n')
    const chunks = planChunks([{ index: 4, chapter: '长文', text }], { target: 1000, max: 1400 })
    expect(chunks.length).toBeGreaterThanOrEqual(5)
    for (const c of chunks) {
      expect(c.chars).toBeLessThanOrEqual(1400)
      // Each cut lands right after a line break.
      const end = c.parts[0]!.end
      if (end < text.length) expect(text[end - 1]).toBe('\n')
    }
    // Together the chunks cover the whole section, in order, without gaps.
    const parts = chunks.flatMap((c) => c.parts)
    expect(parts[0]!.start).toBe(0)
    for (let i = 1; i < parts.length; i++) expect(parts[i]!.start).toBe(parts[i - 1]!.end)
    expect(parts[parts.length - 1]!.end).toBe(text.length)
    expect(chunks.map((c) => c.idx)).toEqual(chunks.map((_, i) => i))
  })

  it('falls back to sentence ends, then to a hard cut', () => {
    const sentences = '一二三四五六七八九。'.repeat(300) // no line breaks
    const at = cutPoint(sentences, 0, 1000, 1400)
    expect(sentences[at - 1]).toBe('。')
    const solid = '字'.repeat(5000)
    expect(cutPoint(solid, 0, 1000, 1400)).toBe(1000)
    expect(cutPoint('短文', 0, 1000, 1400)).toBe(2)
  })

  it('starts a new chunk when little room is left', () => {
    const chunks = planChunks(
      [
        { index: 0, chapter: 'a', text: para(950) },
        { index: 1, chapter: 'b', text: para(600) },
      ],
      { target: 1000 },
    )
    expect(chunks.map((c) => c.parts.map((p) => p.section))).toEqual([[0], [1]])
  })

  it('groups notes by size', () => {
    expect(groupBySize([400, 400, 400, 900, 100], 1000)).toEqual([[0, 1], [2], [3, 4]])
    expect(groupBySize([], 10)).toEqual([])
  })
})

describe('extractJson and the parsers', () => {
  it('digs the object out of fences, chatter and trailing commas', () => {
    expect(extractJson('好的：\n```json\n{"a": 1, "b": [1,2,],}\n```')).toEqual({ a: 1, b: [1, 2] })
    expect(extractJson('{"s": "含有 } 和 \\" 的字符串"} 多余')).toEqual({ s: '含有 } 和 " 的字符串' })
    expect(() => extractJson('没有 JSON')).toThrow(TeachParseError)
    expect(() => extractJson('{"a": ')).toThrow(TeachParseError)
  })

  it('parses and clips a digest', () => {
    const d = parseDigest(
      '{"title":"草原","kind":"weird","summary":"老舍笔下的草原","points":["比喻","排比"],"words":"渲染"}',
    )
    expect(d).toEqual({
      title: '草原',
      kind: 'lesson',
      summary: '老舍笔下的草原',
      points: ['比喻', '排比'],
      words: ['渲染'],
    })
    expect(() => parseDigest('{"kind":"front"}')).toThrow(TeachParseError)
    expect(fallbackDigest('第一单元', '【第一单元】\n  这是 开头的文字')).toMatchObject({
      title: '第一单元',
      summary: '这是 开头的文字',
    })
  })

  it('keeps an outline to the chunks of its group', () => {
    const units = parseOutline(
      JSON.stringify({
        units: [
          {
            title: '第一单元',
            lessons: [
              { title: '草原', goals: ['会认字'], chunks: [3, 4, 99] },
              { title: '丁香结', chunks: ['5'] },
              { title: '', chunks: [3] },
              { title: '没有编号' },
            ],
          },
          { title: '空单元', lessons: [] },
        ],
      }),
      [3, 4, 5],
    )
    expect(units).toHaveLength(1)
    expect(units[0]!.lessons.map((l) => [l.title, l.chunks])).toEqual([
      ['草原', [3, 4]],
      ['丁香结', [5]],
      ['没有编号', [3, 4, 5]],
    ])
    expect(() => parseOutline('{"units":[]}', [0])).toThrow(TeachParseError)
  })

  it('makes a fallback outline without front matter, and merges units across groups', () => {
    const d = (i: number) => ({
      title: `段${i}`,
      chapter: '第二单元',
      kind: i === 0 ? ('front' as const) : ('lesson' as const),
    })
    const units = fallbackOutline([0, 1, 2, 3], d)
    expect(units[0]!.lessons.map((l) => l.chunks)).toEqual([[1, 2], [3]])
    const merged = mergeUnits([
      [{ title: 'A', lessons: [{ title: '1', goals: [], points: [], chunks: [0] }] }],
      [
        { title: 'A', lessons: [{ title: '2', goals: [], points: [], chunks: [1] }] },
        { title: 'B', lessons: [{ title: '3', goals: [], points: [], chunks: [2] }] },
      ],
    ])
    expect(merged.map((u) => [u.title, u.lessons.map((l) => l.title)])).toEqual([
      ['A', ['1', '2']],
      ['B', ['3']],
    ])
  })

  it('parses a lesson script and repairs its questions', () => {
    const script = parseLessonScript(
      JSON.stringify({
        intro: '同学们好',
        segments: [
          {
            explain: '讲解一',
            question: {
              type: 'choice',
              prompt: '选哪个？',
              options: ['Ａ、甲', 'B. 乙', '丙', '丁'],
              answer: 'b',
            },
          },
          { explain: '讲解二', question: { type: 'choice', prompt: '没有选项', answer: '甲' } },
          { explain: '讲解三', question: { type: 'fill', prompt: '____', answer: '' } },
          { explain: '', question: { type: 'short', prompt: '没讲解' } },
          { explain: '讲解五', question: null },
        ],
        summary: '下课',
      }),
    )
    expect(script.segments).toHaveLength(3)
    expect(script.segments[0]!.question).toMatchObject({
      type: 'choice',
      answer: 'B',
      options: ['A. 甲', 'B. 乙', 'C. 丙', 'D. 丁'],
    })
    expect(script.segments[1]!.question).toMatchObject({ type: 'short', options: [], answer: '甲' })
    expect(script.segments[2]!.question.type).toBe('short')
    expect(() => parseLessonScript('{"intro":"x","segments":[]}')).toThrow(TeachParseError)
    expect(parseQuestion({ question: '用 question 字段', type: 'fill', answer: '春|春天' })).toMatchObject({
      prompt: '用 question 字段',
      type: 'fill',
    })
  })

  it('parses grades leniently', () => {
    expect(parseGrade('{"correct":true,"score":95.6,"feedback":"很好","answer":"草原"}')).toEqual({
      correct: true,
      score: 96,
      feedback: '很好',
      answer: '草原',
    })
    expect(parseGrade('{"score":"40","feedback":"再想想"}')).toMatchObject({ correct: false, score: 40 })
    expect(parseGrade('{"correct":false}')).toMatchObject({ correct: false, score: 0 })
    expect(parseGrade('{"score":300,"feedback":"x"}').score).toBe(100)
    expect(() => parseGrade('{"note":"?"}')).toThrow(TeachParseError)
  })
})

describe('answers on the phone', () => {
  const choice = parseQuestion({
    type: 'choice',
    prompt: '?',
    options: ['草原', '丁香', '桂花', '古诗'],
    answer: 'C',
  })!
  const fill = parseQuestion({ type: 'fill', prompt: '____', answer: '渲染|烘托', explanation: '解析' })!
  const short = parseQuestion({ type: 'short', prompt: '说说', answer: '参考' })!

  it('turns the IME full-width forms into half-width', () => {
    expect(halfWidth('　ＡＢＣ１２３，')).toBe('ABC123,')
    expect(normalizeAnswer(' 渲 染！ ')).toBe('渲染')
    expect(normalizeAnswer('《草原》。')).toBe('草原')
  })

  it('reads a choice from a letter or the option text', () => {
    expect(choiceLetter('c', choice.options)).toBe('C')
    expect(choiceLetter('Ｃ', choice.options)).toBe('C')
    expect(choiceLetter('C、桂花', choice.options)).toBe('C')
    expect(choiceLetter('桂花', choice.options)).toBe('C')
    expect(choiceLetter('G', choice.options)).toBeNull()
    expect(choiceLetter('不知道', choice.options)).toBeNull()
  })

  it('grades choices and exact fill-ins locally, everything else goes to AI', () => {
    expect(gradeLocally(choice, 'c')).toMatchObject({ correct: true, score: 100, answer: 'C. 桂花' })
    expect(gradeLocally(choice, 'A')).toMatchObject({ correct: false, score: 0 })
    expect(gradeLocally(fill, '烘托。')).toMatchObject({ correct: true, feedback: '解析' })
    expect(gradeLocally(fill, '衬托')).toBeNull()
    expect(gradeLocally(short, '我觉得……')).toBeNull()
    expect(gradeLocally(short, '  ')).toMatchObject({ correct: false, score: 0, answer: '参考' })
    expect(shownAnswer(fill)).toBe('渲染 / 烘托')
  })
})

describe('lesson cursor', () => {
  const script: LessonScript = {
    intro: 'hi',
    summary: 'bye',
    segments: [0, 1].map((i) => ({
      explain: `e${i}`,
      question: { type: 'short', prompt: `q${i}`, options: [], answer: 'a', explanation: '' },
    })),
  }
  it('walks intro → explain → question → feedback → … → summary → done', () => {
    const seen: string[] = []
    let c = LESSON_START
    for (let i = 0; i < 12 && c.step !== 'done'; i++) {
      seen.push(`${c.step}${c.segment}`)
      c = nextCursor(script, c, c.step === 'question' ? 'answered' : 'next')
    }
    expect(seen).toEqual([
      'intro0',
      'explain0',
      'question0',
      'feedback0',
      'explain1',
      'question1',
      'feedback1',
      'summary2',
    ])
    expect(nextCursor(script, { step: 'question', segment: 0 }, 'next')).toEqual({
      step: 'question',
      segment: 0,
    })
  })
  it('counts steps and checks saved cursors', () => {
    expect(lessonSteps(script, LESSON_START)).toEqual({ done: 0, total: 6 })
    expect(lessonSteps(script, { step: 'feedback', segment: 1 }).done).toBe(5)
    expect(lessonSteps(script, { step: 'done', segment: 2 }).done).toBe(6)
    expect(toCursor({ step: 'question', segment: 1 }, script)).toEqual({ step: 'question', segment: 1 })
    expect(toCursor({ step: 'question', segment: 7 }, script)).toEqual(LESSON_START)
    expect(toCursor('junk', script)).toEqual(LESSON_START)
    expect(shownSegments({ step: 'question', segment: 1 }, 2)).toBe(2)
    expect(shownSegments({ step: 'intro', segment: 0 }, 2)).toBe(0)
  })
})

describe('progress', () => {
  it('sums up a course', () => {
    expect(
      courseProgress([
        { status: 'done', score: 80 },
        { status: 'done', score: 100 },
        { status: 'todo', score: -1 },
        { status: 'active', score: -1 },
      ]),
    ).toEqual({ total: 4, done: 2, percent: 50, average: 90, next: 3 })
    expect(courseProgress([{ status: 'done', score: -1 }])).toMatchObject({
      next: -1,
      average: null,
      percent: 100,
    })
    expect(courseProgress([])).toMatchObject({ total: 0, percent: 0, next: -1 })
    expect(lessonScore([{ score: 100 }, { score: 0 }, { score: 50 }])).toBe(50)
    expect(lessonScore([])).toBe(-1)
  })
  it('follows 备课 through reading and planning', () => {
    const chunks = (done: number, all: number) =>
      Array.from({ length: all }, (_, i) => ({ status: i < done ? 'done' : 'pending' }))
    expect(prepProgress({ chunks: chunks(0, 4), plans: [], ready: false })).toEqual({
      phase: 'reading',
      done: 0,
      total: 5,
      percent: 0,
    })
    expect(prepProgress({ chunks: chunks(4, 4), plans: [], ready: false }).phase).toBe('planning')
    const p = prepProgress({
      chunks: chunks(4, 4),
      plans: [{ status: 'done' }, { status: 'pending' }],
      ready: false,
    })
    expect(p).toEqual({ phase: 'planning', done: 5, total: 6, percent: 83 })
    expect(prepProgress({ chunks: chunks(4, 4), plans: [{ status: 'done' }], ready: true }).percent).toBe(100)
  })
})

describe('prompts', () => {
  it('marks every request and states its task and JSON shape', () => {
    const read = readMessages({
      bookTitle: '语文六年级上册',
      lang: 'zh-CN',
      index: 2,
      total: 9,
      chapter: '草原',
      text: '原文',
    })
    expect(read[0]!.content.startsWith(TEACH_MARK)).toBe(true)
    expect(read[0]!.content).toContain('《语文六年级上册》')
    expect(read[1]!.content.split('\n')[0]).toBe('任务：读书笔记')
    expect(read[1]!.content).toContain('第 3/9 段')
    const line = digestLine(3, '草原', {
      title: '草原',
      kind: 'lesson',
      summary: '概要',
      points: ['a', 'b'],
      words: ['渲染'],
    })
    expect(line).toBe('[3] 「草原」 (课文) 草原：概要 要点：a；b 字词：渲染')
    expect(planMessages({ bookTitle: 'b', lang: 'zh-CN', lines: [line] })[1]!.content).toContain(line)
    const lesson = lessonMessages({
      bookTitle: 'b',
      lang: 'en',
      unit: 'U',
      title: 'T',
      goals: [],
      points: ['p'],
      source: '字'.repeat(9000),
    })
    expect(lesson[0]!.content).toContain('English')
    expect(lesson[1]!.content).toContain('讲解要点：p')
    expect(lesson[1]!.content).not.toContain('学习目标')
    expect(lesson[1]!.content.length).toBeLessThan(9000)
    const grade = gradeMessages({
      bookTitle: 'b',
      lang: 'zh-CN',
      question: { type: 'fill', prompt: '____', options: [], answer: '渲染|烘托', explanation: '' },
      response: '衬托',
    })
    expect(grade[1]!.content).toContain('参考答案：渲染 / 烘托')
    expect(grade[1]!.content).toContain('"""衬托"""')
    expect(prepRequestEstimate(0)).toBe(0)
    expect(prepRequestEstimate(17)).toBe(18)
  })
})
