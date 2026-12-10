/**
 * AI 助读 prompts (PRD §4.4, 技术方案 §9). One source for every client: the
 * Web sends these messages through the Qingjian server's AI proxy, the
 * Android app sends them straight to the user's OpenAI-compatible endpoint.
 * Bump PROMPT_VERSION when the wording changes (it is part of the server's
 * cache key, so old cached answers are not reused for new prompts).
 */

export const PROMPT_VERSION = 1

/** Quick commands (F-AI-02), plus 带读本章 for the shelf's continue card. */
export type AiCommand = 'explain' | 'example' | 'glossary' | 'summary' | 'quiz' | 'guide'

/** Commands shown as chips under the quote, in this order. */
export const AI_COMMANDS: Exclude<AiCommand, 'guide'>[] = [
  'explain',
  'example',
  'glossary',
  'summary',
  'quiz',
]

/** 讲解风格 (F-AI-05). */
export type AiStyle = 'concise' | 'detailed' | 'socratic'
export const AI_STYLES: AiStyle[] = ['concise', 'detailed', 'socratic']

export type AiLang = 'zh-CN' | 'en'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

/**
 * What the model may see (F-AI-07). With 仅发送选中内容 on (the default) only
 * the selection, the book title and the chapter title are sent; chapterText
 * is filled in only when the user turned that off.
 */
export interface AiContext {
  bookTitle: string
  chapter: string
  /** The selected passage; empty when AI 助读 was opened without a selection. */
  quote: string
  /** Text of the chapter on screen, only when 仅发送选中内容 is off. */
  chapterText?: string
}

/** A finished turn of the conversation. */
export interface AiTurn {
  /** The command or the free question that was asked. */
  ask: { command: AiCommand } | { question: string }
  answer: string
}

/** Longest passage and chapter excerpt sent (characters). */
export const MAX_QUOTE = 4000
export const MAX_CHAPTER_TEXT = 12000

const clip = (s: string, n: number) => {
  const t = s.trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

const T = {
  'zh-CN': {
    system: (style: string) =>
      [
        '你是「青简」阅读器里的 AI 助读，帮助读者读懂正在读的书。',
        '只依据给出的书名、章节和原文作答；原文里没有的信息要说明是一般知识或推测，不要编造情节。',
        '不剧透读者尚未读到的内容。用简体中文回答，使用 Markdown 的段落和列表，不要使用表情符号。',
        style,
      ].join('\n'),
    styles: {
      concise: '讲解风格：简洁。先给结论，控制在 150 字以内。',
      detailed: '讲解风格：详细。分点展开背景、含义和关联，可以到 400 字左右。',
      socratic: '讲解风格：提问引导。少给结论，用两三个循序渐进的问题引导读者自己想明白，最后给一点提示。',
    } satisfies Record<AiStyle, string>,
    context: (c: AiContext) =>
      [
        `书名：《${c.bookTitle || '未知'}》`,
        `章节：${c.chapter || '未知'}`,
        c.quote ? `选中的原文：\n"""\n${clip(c.quote, MAX_QUOTE)}\n"""` : '读者没有选中文字。',
        c.chapterText ? `本章内容（节选）：\n"""\n${clip(c.chapterText, MAX_CHAPTER_TEXT)}\n"""` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    commands: {
      explain: '请解释这段话：它在说什么，难懂的地方在哪里，放在上下文里有什么含义。',
      example: '请举一两个具体、贴近生活的例子，帮助我理解这段话。',
      glossary: '请列出这段话里的术语、典故或生僻词，每条一行：词语 —— 简明释义。',
      summary: '请总结本章的要点。',
      quiz: '请根据这段内容出 3 道题考考我（选择题或简答题），先只给题目，答案放在最后单独一节。',
      guide:
        '请带我读这一章：先用两三句话介绍这一章大概讲什么、读的时候值得留意什么，再提一个带着读下去的问题。不要剧透结局。',
    } satisfies Record<AiCommand, string>,
    summaryExcerptOnly:
      '（注意：我只发送了章节标题和选中的原文，没有整章内容。请基于这些作答，并说明总结只覆盖这部分。）',
  },
  en: {
    system: (style: string) =>
      [
        'You are the reading assistant in the Qingjian reader. Help the reader understand the book they are reading.',
        'Answer only from the given book title, chapter and passage; say so when something is general knowledge or a guess, and never invent plot.',
        'Do not spoil anything the reader has not reached yet. Answer in English, with Markdown paragraphs and lists, and no emoji.',
        style,
      ].join('\n'),
    styles: {
      concise: 'Style: concise. Lead with the point and stay under 100 words.',
      detailed:
        'Style: detailed. Cover background, meaning and connections in points, up to about 300 words.',
      socratic:
        'Style: guiding questions. Give few conclusions: ask two or three questions that lead the reader to work it out, then a small hint.',
    } satisfies Record<AiStyle, string>,
    context: (c: AiContext) =>
      [
        `Book: ${c.bookTitle || 'unknown'}`,
        `Chapter: ${c.chapter || 'unknown'}`,
        c.quote ? `Selected passage:\n"""\n${clip(c.quote, MAX_QUOTE)}\n"""` : 'The reader selected no text.',
        c.chapterText ? `Chapter text (excerpt):\n"""\n${clip(c.chapterText, MAX_CHAPTER_TEXT)}\n"""` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    commands: {
      explain: 'Explain this passage: what it says, what is hard about it, and what it means in context.',
      example: 'Give one or two concrete, everyday examples that help me understand this passage.',
      glossary:
        'List the terms, allusions or rare words in this passage, one per line: term — short definition.',
      summary: 'Summarise the key points of this chapter.',
      quiz: 'Quiz me with 3 questions on this passage (multiple choice or short answer). Give only the questions first and put the answers in a separate section at the end.',
      guide:
        'Read this chapter with me: in two or three sentences say what it is about and what to watch for, then ask one question to carry me through it. No spoilers.',
    } satisfies Record<AiCommand, string>,
    summaryExcerptOnly:
      '(Note: I sent only the chapter title and the selected passage, not the whole chapter. Answer from these and say the summary covers only this part.)',
  },
} as const

/** The user message a command sends. */
export function commandPrompt(command: AiCommand, lang: AiLang, ctx: Pick<AiContext, 'chapterText'>): string {
  const t = T[lang]
  const base = t.commands[command]
  return (command === 'summary' || command === 'guide') && !ctx.chapterText
    ? `${base}\n${t.summaryExcerptOnly}`
    : base
}

/**
 * The messages for the next request: the system prompt (role, style, the
 * passage and its titles), the earlier turns, then the new ask.
 */
export function buildMessages(p: {
  context: AiContext
  style: AiStyle
  lang: AiLang
  history?: AiTurn[]
  ask: AiTurn['ask']
}): ChatMessage[] {
  const t = T[p.lang] ?? T['zh-CN']
  const lang: AiLang = p.lang === 'en' ? 'en' : 'zh-CN'
  const out: ChatMessage[] = [
    {
      role: 'system',
      content: `${t.system(t.styles[p.style] ?? t.styles.concise)}\n\n${t.context(p.context)}`,
    },
  ]
  const ask = (a: AiTurn['ask']) =>
    'command' in a ? commandPrompt(a.command, lang, p.context) : a.question.trim()
  for (const turn of p.history ?? []) {
    out.push({ role: 'user', content: ask(turn.ask) }, { role: 'assistant', content: turn.answer })
  }
  out.push({ role: 'user', content: ask(p.ask) })
  return out
}

/** The context a request may carry, honouring 仅发送选中内容 (F-AI-07). */
export function aiContext(p: {
  bookTitle: string
  chapter: string
  quote: string
  selectionOnly: boolean
  chapterText?: string
}): AiContext {
  return {
    bookTitle: p.bookTitle,
    chapter: p.chapter,
    quote: p.quote,
    chapterText: p.selectionOnly ? undefined : p.chapterText?.trim() || undefined,
  }
}
