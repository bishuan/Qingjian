import { describe, expect, it } from 'vitest'
import { AiConversation, type AiAsker } from './conversation'
import { AiError } from './stream'

const ctx = { bookTitle: '呐喊', chapter: '故乡', quote: '我冒了严寒' }

describe('AiConversation', () => {
  it('streams an answer and keeps it as history for follow-ups', async () => {
    const sent: string[][] = []
    const asker: AiAsker = async (messages, onDelta) => {
      sent.push(messages.map((m) => m.role))
      onDelta('一')
      onDelta('二')
      return '一二'
    }
    const c = new AiConversation(asker, ctx, { lang: 'zh-CN', style: 'concise' })
    const seen: string[] = []
    c.subscribe(() => seen.push(c.getSnapshot().at(-1)!.status))
    await c.ask({ command: 'explain' })
    expect(c.getSnapshot()[0]).toMatchObject({ answer: '一二', status: 'done' })
    expect(seen).toEqual(['waiting', 'streaming', 'streaming', 'done'])
    await c.ask({ question: '为什么是冬天？' })
    expect(sent[1]).toEqual(['system', 'user', 'assistant', 'user'])
    await c.ask({ question: '   ' })
    expect(c.getSnapshot()).toHaveLength(2)
  })
  it('reports the reason and retries', async () => {
    let fail = true
    const asker: AiAsker = async (_m, onDelta) => {
      if (fail) throw new AiError('quota')
      onDelta('好')
      return '好'
    }
    const c = new AiConversation(asker, ctx, { lang: 'zh-CN', style: 'concise' })
    await c.ask({ command: 'quiz' })
    expect(c.getSnapshot()[0]!.status).toBe('error')
    expect(c.getSnapshot()[0]!.error!.kind).toBe('quota')
    fail = false
    await c.retry()
    expect(c.getSnapshot()).toHaveLength(1)
    expect(c.getSnapshot()[0]).toMatchObject({ status: 'done', answer: '好', error: undefined })
  })
  it('stops a streaming answer and ignores asks while busy', async () => {
    let release: () => void = () => {}
    const asker: AiAsker = (_m, onDelta, signal) =>
      new Promise((resolve, reject) => {
        onDelta('半')
        signal.addEventListener('abort', () => reject(Object.assign(new Error('x'), { name: 'AbortError' })))
        release = () => resolve('半句')
      })
    const c = new AiConversation(asker, ctx, { lang: 'en', style: 'detailed' })
    const p = c.ask({ command: 'glossary' })
    expect(c.busy).toBe(true)
    void c.ask({ command: 'example' })
    expect(c.getSnapshot()).toHaveLength(1)
    c.stop()
    await p
    expect(c.getSnapshot()[0]).toMatchObject({ status: 'stopped', answer: '半' })
    expect(c.busy).toBe(false)
    release()
    // unknown errors become AiError('unknown')
    const bad = new AiConversation(
      async () => {
        throw new Error('boom')
      },
      ctx,
      { lang: 'en', style: 'concise' },
    )
    await bad.ask({ command: 'explain' })
    expect(bad.getSnapshot()[0]!.error).toMatchObject({ kind: 'unknown', message: 'boom' })
  })
})
