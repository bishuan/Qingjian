/**
 * One AI 助读 conversation about a passage (F-AI-02 / 03 / 09), framework
 * free: the Web panel and the Android sheet both subscribe to it (React's
 * useSyncExternalStore) and pass in how to ask (the server proxy on the Web,
 * the user's endpoint directly on the phone).
 */
import {
  buildMessages,
  type AiContext,
  type AiLang,
  type AiStyle,
  type AiTurn,
  type ChatMessage,
} from './prompts'
import { AiError } from './stream'

/** Sends messages; calls onDelta with each piece; resolves to the whole answer. */
export type AiAsker = (
  messages: ChatMessage[],
  onDelta: (text: string) => void,
  signal: AbortSignal,
) => Promise<string>

export interface AiExchange {
  id: number
  ask: AiTurn['ask']
  /** The answer so far. */
  answer: string
  /** waiting: sent, nothing back yet (三点动画); streaming: text arriving. */
  status: 'waiting' | 'streaming' | 'done' | 'error' | 'stopped'
  error?: AiError
}

export class AiConversation {
  private exchanges: AiExchange[] = []
  private listeners = new Set<() => void>()
  private ctrl: AbortController | null = null
  private seq = 0

  constructor(
    private asker: AiAsker,
    private context: AiContext,
    private opts: { lang: AiLang; style: AiStyle },
  ) {}

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** The exchanges; a new array whenever anything changed. */
  getSnapshot = (): readonly AiExchange[] => this.exchanges

  get busy(): boolean {
    const last = this.exchanges[this.exchanges.length - 1]
    return !!last && (last.status === 'waiting' || last.status === 'streaming')
  }

  setStyle(style: AiStyle): void {
    this.opts = { ...this.opts, style }
  }

  /** The messages the next ask would send (finished turns become history). */
  messagesFor(ask: AiTurn['ask'], before = this.exchanges.length): ChatMessage[] {
    const history: AiTurn[] = this.exchanges
      .slice(0, before)
      .filter((x) => x.status === 'done' && x.answer)
      .map((x) => ({ ask: x.ask, answer: x.answer }))
    return buildMessages({
      context: this.context,
      style: this.opts.style,
      lang: this.opts.lang,
      history,
      ask,
    })
  }

  /** Asks a quick command or a free question. Ignored while an answer streams. */
  ask(ask: AiTurn['ask']): Promise<void> {
    if (this.busy) return Promise.resolve()
    if ('question' in ask && !ask.question.trim()) return Promise.resolve()
    const x: AiExchange = { id: ++this.seq, ask, answer: '', status: 'waiting' }
    this.exchanges = [...this.exchanges, x]
    this.emit()
    return this.run(x.id)
  }

  /** Asks the failed (or stopped) last exchange again. */
  retry(): Promise<void> {
    const last = this.exchanges[this.exchanges.length - 1]
    if (!last || (last.status !== 'error' && last.status !== 'stopped')) return Promise.resolve()
    this.update(last.id, { answer: '', status: 'waiting', error: undefined })
    return this.run(last.id)
  }

  /** Stops the answer that is streaming (closing the panel does this too). */
  stop(): void {
    this.ctrl?.abort()
  }

  private async run(id: number): Promise<void> {
    const index = this.exchanges.findIndex((x) => x.id === id)
    const x = this.exchanges[index]
    if (!x) return
    const ctrl = new AbortController()
    this.ctrl = ctrl
    const messages = this.messagesFor(x.ask, index)
    let answer = ''
    try {
      const whole = await this.asker(
        messages,
        (d) => {
          if (ctrl.signal.aborted || !d) return
          answer += d
          this.update(id, { answer, status: 'streaming' })
        },
        ctrl.signal,
      )
      if (ctrl.signal.aborted) throw new DOMExceptionLike()
      this.update(id, { answer: whole || answer, status: 'done' })
    } catch (e) {
      if (ctrl.signal.aborted) this.update(id, { status: 'stopped' })
      else
        this.update(id, {
          status: 'error',
          error:
            e instanceof AiError ? e : new AiError('unknown', e instanceof Error ? e.message : String(e)),
        })
    } finally {
      if (this.ctrl === ctrl) this.ctrl = null
    }
  }

  private update(id: number, p: Partial<AiExchange>) {
    this.exchanges = this.exchanges.map((x) => (x.id === id ? { ...x, ...p } : x))
    this.emit()
  }

  private emit() {
    for (const fn of this.listeners) fn()
  }
}

/** Thrown when an abort raced a finished answer. */
class DOMExceptionLike extends Error {
  constructor() {
    super('aborted')
    this.name = 'AbortError'
  }
}
