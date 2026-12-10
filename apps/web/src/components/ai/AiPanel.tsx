import {
  AI_COMMANDS,
  AI_STYLES,
  AiConversation,
  type AiCommand,
  type AiContext,
  type AiExchange,
  type AiLang,
} from '@qingjian/core'
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { askAi, useAiSettings } from '../../lib/ai'
import { useSettings } from '../../lib/store'
import { Icon } from '../Icon'
import s from './ai.module.css'

/** What AI 助读 was opened on: a selection, or the chapter on screen. */
export interface AiTarget {
  /** Bumped for every opening, so a new selection starts a new conversation. */
  id: number
  quote: string
  chapter: string
  /** Where a saved note or idea points back to (F-AI-04). */
  locator: string
  position: number
  /** Run this command as soon as the panel opens (问 AI → nothing; 带读本章 → guide). */
  autoRun?: AiCommand
}

/**
 * AI 助读 (PRD §4.4, DRD §7.4): the quoted passage, the quick commands, the
 * conversation with streamed answers and free follow-ups, and on each
 * answer 存为笔记 / 记为灵感. The style and 仅发送选中内容 are this browser's.
 */
export function AiPanel({
  target,
  bookTitle,
  chapterText,
  onSaveNote,
  onSaveIdea,
  onCopy,
  onClose,
  onOpenSettings,
}: {
  target: AiTarget
  bookTitle: string
  /** The chapter's text, read only when 仅发送选中内容 is off. */
  chapterText(): string
  onSaveNote(answer: string): void
  onSaveIdea(answer: string): void
  onCopy(answer: string): void
  onClose(): void
  onOpenSettings(): void
}) {
  const { t, i18n } = useTranslation()
  const { ai: prefs, setAI } = useSettings()
  const { data: settings, isPending } = useAiSettings()
  const configured = !!settings?.configured
  const lang: AiLang = i18n.language === 'en' ? 'en' : 'zh-CN'

  // One conversation per opening; the context is fixed when it starts (F-AI-07).
  const conv = useMemo(() => {
    const context: AiContext = {
      bookTitle,
      chapter: target.chapter,
      quote: target.quote,
      chapterText: prefs.selectionOnly ? undefined : chapterText() || undefined,
    }
    return new AiConversation((m, onDelta, signal) => askAi(m, onDelta, signal), context, {
      lang,
      style: prefs.style,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.id])
  useEffect(() => conv.setStyle(prefs.style), [conv, prefs.style])
  useEffect(() => () => conv.stop(), [conv])
  const exchanges = useSyncExternalStore(conv.subscribe, conv.getSnapshot)
  const busy = exchanges.some((x) => x.status === 'waiting' || x.status === 'streaming')

  // 带读本章 from the shelf runs at once, when the service is set up.
  const autoRan = useRef(false)
  useEffect(() => {
    if (target.autoRun && configured && !autoRan.current) {
      autoRan.current = true
      void conv.ask({ command: target.autoRun })
    }
  }, [target.autoRun, configured, conv])

  const [question, setQuestion] = useState('')
  const send = () => {
    if (!question.trim() || busy || !configured) return
    void conv.ask({ question: question.trim() })
    setQuestion('')
  }

  const bodyRef = useRef<HTMLDivElement>(null)
  const lastLen = exchanges.length ? exchanges[exchanges.length - 1]!.answer.length : 0
  useEffect(() => {
    const el = bodyRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [exchanges.length, lastLen])

  const askLabel = (x: AiExchange) =>
    'command' in x.ask ? t(`ai.commands.${x.ask.command}`) : x.ask.question
  const contextFree = prefs.selectionOnly
  const showSummaryHint =
    contextFree && exchanges.some((x) => 'command' in x.ask && x.ask.command === 'summary')

  return (
    <aside
      className={s.panel}
      aria-label={t('ai.title')}
      data-testid="ai-panel"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onClose()
      }}
    >
      <div className={s.head}>
        <span className={s.mark} aria-hidden="true">
          <Icon name="sparkles" size={18} />
        </span>
        <h4>{t('ai.title')}</h4>
        <div className={`segc ${s.styles}`} role="group" aria-label={t('ai.style')}>
          {AI_STYLES.map((st) => (
            <button
              key={st}
              className={prefs.style === st ? 'on' : ''}
              onClick={() => setAI({ style: st })}
              aria-pressed={prefs.style === st}
              data-testid={`ai-style-${st}`}
            >
              {t(`ai.styles.${st}`)}
            </button>
          ))}
        </div>
        <button className="icon-btn" onClick={onClose} aria-label={t('common.close')} data-testid="ai-close">
          <Icon name="x" size={18} />
        </button>
      </div>

      <div className={s.body} ref={bodyRef} data-testid="ai-body">
        {target.quote ? (
          <figure className={s.quoteBox}>
            <figcaption>{t('ai.quote')}</figcaption>
            <blockquote className={s.quote} data-testid="ai-quote">
              {target.quote}
            </blockquote>
          </figure>
        ) : (
          <p className={s.hint} data-testid="ai-no-quote">
            {t('ai.noQuote')}
            {target.chapter ? ` · ${target.chapter}` : ''}
          </p>
        )}

        {!isPending && !configured ? (
          <div className={s.setup} data-testid="ai-not-configured">
            <b>{t('ai.notConfiguredTitle')}</b>
            <p>{t('ai.notConfiguredDesc')}</p>
            <p className={s.small}>{t('ai.settings.network')}</p>
            <button className="wbtn pri" onClick={onOpenSettings} data-testid="ai-open-settings">
              <Icon name="settings" size={18} />
              {t('ai.openSettings')}
            </button>
          </div>
        ) : null}

        <div className={s.chips} role="group" aria-label={t('ai.title')}>
          {AI_COMMANDS.map((c) => (
            <button
              key={c}
              className="ai-chip"
              disabled={busy || !configured}
              onClick={() => void conv.ask({ command: c })}
              data-testid={`ai-cmd-${c}`}
            >
              {t(`ai.commands.${c}`)}
            </button>
          ))}
        </div>
        {showSummaryHint ? <p className={s.hint}>{t('ai.summaryHint')}</p> : null}

        {exchanges.map((x, i) => (
          <Fragment key={x.id}>
            <div className={s.ask} data-testid="ai-ask">
              {askLabel(x)}
            </div>
            <div className={s.answer} data-testid="ai-answer" data-status={x.status}>
              {x.status === 'waiting' ? (
                <span
                  className={s.dots}
                  role="status"
                  aria-label={t('ai.thinking')}
                  data-testid="ai-thinking"
                >
                  <i />
                  <i />
                  <i />
                </span>
              ) : (
                <Answer text={x.answer} />
              )}
              {x.status === 'streaming' ? <span className={s.caret} aria-hidden="true" /> : null}
              {x.status === 'error' ? (
                <div className={s.error} role="alert" data-testid="ai-error" data-kind={x.error?.kind}>
                  <Icon name="info" size={16} />
                  <div>
                    <b>{t(`ai.errors.${x.error?.kind ?? 'unknown'}`)}</b>
                    {x.error?.message && x.error.message !== x.error.kind ? (
                      <small>{x.error.message}</small>
                    ) : null}
                  </div>
                  {i === exchanges.length - 1 ? (
                    <button className="wbtn sec" onClick={() => void conv.retry()} data-testid="ai-retry">
                      {t('ai.retry')}
                    </button>
                  ) : null}
                </div>
              ) : null}
              {x.status === 'stopped' && i === exchanges.length - 1 ? (
                <button className="wbtn ghost" onClick={() => void conv.retry()} data-testid="ai-retry">
                  {t('ai.retry')}
                </button>
              ) : null}
              {x.status === 'done' && x.answer ? (
                <div className={s.acts}>
                  <button
                    className="wbtn sec"
                    onClick={() => onSaveNote(x.answer)}
                    data-testid="ai-save-note"
                  >
                    <Icon name="note" size={18} />
                    {t('ai.saveNote')}
                  </button>
                  <button
                    className="wbtn ghost"
                    onClick={() => onSaveIdea(x.answer)}
                    data-testid="ai-save-idea"
                  >
                    <Icon name="bulb" size={18} />
                    {t('ai.saveIdea')}
                  </button>
                  <button
                    className="icon-btn"
                    onClick={() => onCopy(x.answer)}
                    aria-label={t('ai.copy')}
                    title={t('ai.copy')}
                  >
                    <Icon name="copy" size={18} />
                  </button>
                  <span className={s.grow} />
                  <small className={s.small}>{t('ai.disclaimer')}</small>
                </div>
              ) : null}
            </div>
          </Fragment>
        ))}
      </div>

      <div className={s.foot}>
        <textarea
          value={question}
          rows={1}
          placeholder={t('ai.placeholder')}
          aria-label={t('ai.placeholder')}
          disabled={!configured}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              send()
            }
          }}
          data-testid="ai-input"
        />
        {busy ? (
          <button
            className={`icon-btn ${s.send}`}
            onClick={() => conv.stop()}
            aria-label={t('ai.stop')}
            data-testid="ai-stop"
          >
            <Icon name="pause" size={20} />
          </button>
        ) : (
          <button
            className={`icon-btn ${s.send}`}
            onClick={send}
            disabled={!question.trim() || !configured}
            aria-label={t('ai.send')}
            data-testid="ai-send"
          >
            <Icon name="send" size={20} />
          </button>
        )}
      </div>
    </aside>
  )
}

/**
 * The answer with the little Markdown models use: paragraphs, "-" / "1."
 * lists, **bold** and # headings (shown as bold lines). No HTML is parsed.
 */
function Answer({ text }: { text: string }) {
  const blocks = text.replace(/\r\n/g, '\n').split(/\n{2,}/)
  return (
    <div className={s.md}>
      {blocks.map((b, i) => {
        const lines = b.split('\n').filter((l) => l.trim())
        if (!lines.length) return null
        if (lines.every((l) => /^\s*([-*•]|\d+[.)、])\s+/.test(l))) {
          const ordered = /^\s*\d/.test(lines[0]!)
          const items = lines.map((l, j) => (
            <li key={j}>{inline(l.replace(/^\s*([-*•]|\d+[.)、])\s+/, ''))}</li>
          ))
          return ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>
        }
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j ? <br /> : null}
                {/^#{1,6}\s/.test(l) ? <b>{inline(l.replace(/^#{1,6}\s+/, ''))}</b> : inline(l)}
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}

function inline(s: string): ReactNode[] {
  return s
    .split(/(\*\*[^*]+\*\*)/g)
    .map((part, i) =>
      part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
        <b key={i}>{part.slice(2, -2)}</b>
      ) : (
        part
      ),
    )
}
