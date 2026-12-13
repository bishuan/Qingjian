/**
 * AI 教学 prompts (技术方案 §9.1): 读书笔记 for each chunk of the book,
 * 课程大纲 for groups of notes, 备课 (one lesson's script) and 批改. Every
 * system message starts with TEACH_MARK and every user message with the
 * task's name, so a log (or the E2E fake server) can tell them apart. Each
 * answer must be one JSON object (see parse.ts).
 */
import type { AiLang, ChatMessage } from '../ai/prompts'
import type { ChunkDigest, DigestKind, TeachQuestion } from './parse'

export const TEACH_PROMPT_VERSION = 1
export const TEACH_MARK = '【青简·教学】'

/** Characters of a lesson's book text sent with its 备课 request. */
export const LESSON_SOURCE_MAX = 8000
/** Characters of notes per 课程大纲 request. */
export const PLAN_GROUP_CHARS = 9000

export type TeachTask = 'read' | 'plan' | 'lesson' | 'grade'
export const TEACH_TASK_NAMES: Record<TeachTask, string> = {
  read: '任务：读书笔记',
  plan: '任务：课程大纲',
  lesson: '任务：备课',
  grade: '任务：批改',
}

const KIND_LABEL: Record<DigestKind, string> = {
  lesson: '课文',
  exercise: '练习',
  front: '目录/前言',
  other: '其他',
}

const clip = (s: string, n: number) => {
  const t = s.trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

function system(bookTitle: string, lang: AiLang): ChatMessage {
  return {
    role: 'system',
    content: [
      `${TEACH_MARK}你是「青简」阅读器里的 AI 老师，用这本书给孩子上课。教材：《${bookTitle || '未知'}》。`,
      '只依据给出的原文和备课笔记，不编造原文里没有的内容；需要补充一般知识时要说明。',
      '语言亲切、简单、具体，符合这本教材面向的年级；不使用表情符号。',
      '严格只输出一个 JSON 对象：不要代码块，不要 JSON 以外的任何文字。',
      lang === 'en' ? '输出语言：English（JSON 的键保持英文原样）。' : '输出语言：简体中文。',
    ].join('\n'),
  }
}

/** 读书笔记 for chunk `index` (0-based) of `total`. */
export function readMessages(p: {
  bookTitle: string
  lang: AiLang
  index: number
  total: number
  chapter: string
  text: string
}): ChatMessage[] {
  return [
    system(p.bookTitle, p.lang),
    {
      role: 'user',
      content: [
        TEACH_TASK_NAMES.read,
        `这是全书第 ${p.index + 1}/${p.total} 段${p.chapter ? `，出自「${p.chapter}」` : ''}。读完后写一份备课笔记，JSON 格式：`,
        '{"title":"这段的主题（≤20字）","kind":"lesson|exercise|front|other","summary":"内容概要（≤120字）","points":["可以教的知识点，≤5条，每条≤30字"],"words":["值得学的字词，≤8个"]}',
        'kind：课文正文或知识讲解为 lesson，练习/习题为 exercise，目录、前言、版权页等为 front，其余为 other。',
        '原文：',
        '"""',
        p.text,
        '"""',
      ].join('\n'),
    },
  ]
}

/** One note as a line of the 课程大纲 request. */
export function digestLine(idx: number, chapter: string, d: ChunkDigest): string {
  const parts = [`[${idx}]`, chapter ? `「${chapter}」` : '', `(${KIND_LABEL[d.kind]})`, d.title]
  let line = parts.filter(Boolean).join(' ')
  if (d.summary) line += `：${d.summary}`
  if (d.points.length) line += ` 要点：${d.points.join('；')}`
  if (d.words.length) line += ` 字词：${d.words.join('、')}`
  return line
}

/** 课程大纲 for notes `lines` (already numbered by digestLine). */
export function planMessages(p: {
  bookTitle: string
  lang: AiLang
  lines: string[]
  minutes?: number
}): ChatMessage[] {
  const minutes = p.minutes ?? 15
  return [
    system(p.bookTitle, p.lang),
    {
      role: 'user',
      content: [
        TEACH_TASK_NAMES.plan,
        `下面是这本书一部分的备课笔记，每条以 [编号] 开头。请编排成课程：单元 → 课次，每课约 ${minutes} 分钟（讲解加 2～4 道题），按书的顺序。`,
        '- 跳过目录/前言类的段；练习段并入相关的课次。',
        '- 一篇课文通常一课，长课文可以分两课；每课写清目标和讲解要点。',
        '- chunks 写这课用到的段编号，只能用下面出现过的编号。',
        'JSON 格式：{"units":[{"title":"单元名","lessons":[{"title":"课名","goals":["学习目标"],"points":["讲解要点"],"chunks":[编号]}]}]}',
        '备课笔记：',
        ...p.lines,
      ].join('\n'),
    },
  ]
}

/** 备课: the script of one lesson, from its outline and its book text. */
export function lessonMessages(p: {
  bookTitle: string
  lang: AiLang
  unit: string
  title: string
  goals: string[]
  points: string[]
  source: string
  minutes?: number
}): ChatMessage[] {
  const minutes = p.minutes ?? 15
  return [
    system(p.bookTitle, p.lang),
    {
      role: 'user',
      content: [
        TEACH_TASK_NAMES.lesson,
        `这节课：「${p.unit}」·《${p.title}》。`,
        p.goals.length ? `学习目标：${p.goals.join('；')}` : '',
        p.points.length ? `讲解要点：${p.points.join('；')}` : '',
        `请写这节课的讲稿，约 ${minutes} 分钟：先一句开场，然后 2～4 个环节，每个环节先讲解（每段不超过 200 字，口语化，适合朗读给孩子听），再出一道题检查理解；最后一句总结。`,
        '题型：choice（单选，4 个选项，answer 为正确选项的字母）、fill（填空，prompt 里用 ____ 表示空，answer 为标准答案，几个都对时用 | 分隔）、short（简答，answer 为参考答案）。语文课可以考字词、朗读理解、段落大意。',
        'JSON 格式：{"intro":"开场","segments":[{"explain":"讲解","question":{"type":"choice","prompt":"题目","options":["A. …","B. …","C. …","D. …"],"answer":"B","explanation":"为什么"}}],"summary":"总结"}',
        '原文（节选）：',
        '"""',
        clip(p.source, LESSON_SOURCE_MAX),
        '"""',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ]
}

/** 批改 of one answer the phone could not grade by itself. */
export function gradeMessages(p: {
  bookTitle: string
  lang: AiLang
  question: TeachQuestion
  response: string
  /** The lecture the question followed (context for the grader). */
  explain?: string
}): ChatMessage[] {
  const q = p.question
  const kind = q.type === 'choice' ? '单选' : q.type === 'fill' ? '填空' : '简答'
  return [
    system(p.bookTitle, p.lang),
    {
      role: 'user',
      content: [
        TEACH_TASK_NAMES.grade,
        p.explain ? `刚讲过的内容：${clip(p.explain, 600)}` : '',
        `题目（${kind}）：${q.prompt}`,
        q.options.length ? `选项：${q.options.join('  ')}` : '',
        `参考答案：${q.answer.split('|').join(' / ')}`,
        q.explanation ? `解析：${q.explanation}` : '',
        `孩子的回答："""${clip(p.response, 600)}"""`,
        '按意思批改，不苛求一字不差；有错别字要指出，但不重扣。',
        'JSON 格式：{"correct":true,"score":0到100的整数,"feedback":"给孩子的讲评，先肯定再指出问题（≤80字）","answer":"正确答案（≤80字）"}',
      ]
        .filter(Boolean)
        .join('\n'),
    },
  ]
}

/** Rough request count shown before 备课 starts: notes + outline groups. */
export function prepRequestEstimate(chunks: number): number {
  if (chunks <= 0) return 0
  // A note line is ~300 characters: about 30 of them per outline request.
  return chunks + Math.max(1, Math.ceil((chunks * 300) / PLAN_GROUP_CHARS))
}
