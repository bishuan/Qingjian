import type { Idea } from '@qingjian/api'
import { cardHeight, masonry } from '@qingjian/core'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Confirm } from '../components/Confirm'
import { Icon } from '../components/Icon'
import { IdeaCard } from '../components/notes/IdeaCard'
import { errorMessage } from '../lib/api'
import { downloadMarkdown, useDeleteIdea, useIdeas, useSaveIdea, useUpdateIdea } from '../lib/notes'
import { useUI } from '../lib/store'
import s from './Notes.module.css'

/** 灵感 (PRD §4.7): a capture bar on top (Enter saves) and a three-column masonry of ideas. */
export function IdeasPage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const showToast = useUI((u) => u.showToast)
  const focusTick = useUI((u) => u.ideaFocus)
  const { data, isLoading } = useIdeas()
  const save = useSaveIdea()
  const update = useUpdateIdea()
  const del = useDeleteIdea()
  const [text, setText] = useState('')
  const [sticky, setSticky] = useState(false)
  const [q, setQ] = useState('')
  const [removing, setRemoving] = useState<Idea | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  // ⌘⇧N anywhere in the app lands here with the cursor in the capture bar.
  useEffect(() => input.current?.focus(), [focusTick])

  const ideas = useMemo(() => data?.ideas ?? [], [data])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return needle
      ? ideas.filter((i) =>
          [i.body, i.quote ?? '', i.bookTitle ?? ''].some((x) => x.toLowerCase().includes(needle)),
        )
      : ideas
  }, [ideas, q])
  const columns = useMemo(
    () => masonry(shown, 3, (i) => cardHeight(i.body, 18, i.bookTitle ? 4 : 3)),
    [shown],
  )

  const submit = () => {
    const body = text.trim()
    if (!body) return
    save.mutate(
      { body, kind: sticky ? 'sticky' : 'text' },
      {
        onSuccess: () => showToast(t('ideas.saved')),
        onError: (e) => {
          setText(body)
          showToast(errorMessage(e))
        },
      },
    )
    setText('')
  }
  const exportMd = () =>
    downloadMarkdown('ideas', { lang: i18n.language === 'en' ? 'en' : 'zh-CN' })
      .then(() => showToast(t('notes.exported')))
      .catch((e: unknown) => showToast(errorMessage(e)))

  return (
    <>
      <div className={s.head}>
        <h2>{t('ideas.title')}</h2>
        <label className={s.search}>
          <Icon name="search" size={18} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('ideas.search')}
            aria-label={t('ideas.search')}
          />
        </label>
        <button
          className="wbtn sec"
          onClick={() => void exportMd()}
          disabled={!ideas.length}
          data-testid="ideas-export"
        >
          <Icon name="export" size={18} />
          {t('ideas.export')}
        </button>
      </div>
      <div className={s.scroll}>
        <div className={`${s.capture} ${sticky ? s.captureSticky : ''}`}>
          <Icon name="bulb" size={20} />
          <textarea
            ref={input}
            value={text}
            rows={2}
            placeholder={t('ideas.placeholder')}
            aria-label={t('ideas.placeholderShort')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                submit()
              }
            }}
            data-testid="idea-input"
          />
          <button
            className={`icon-btn ${sticky ? 'on' : ''}`}
            onClick={() => setSticky((v) => !v)}
            aria-pressed={sticky}
            aria-label={t('ideas.sticky')}
            title={t('ideas.sticky')}
          >
            <Icon name="palette" size={20} />
          </button>
          <button className="wbtn pri" onClick={submit} disabled={!text.trim()} data-testid="idea-submit">
            {t('ideas.save')}
          </button>
        </div>

        {!isLoading && !ideas.length ? (
          <div className="empty" data-testid="ideas-empty">
            <h3>{t('ideas.emptyTitle')}</h3>
            <p>{t('ideas.emptyDesc')}</p>
          </div>
        ) : (
          <div className={s.masonry} data-testid="ideas-grid">
            {columns.map((col, i) => (
              <div key={i} className={s.masonryCol}>
                {col.map((idea) => (
                  <IdeaCard
                    key={idea.id}
                    idea={idea}
                    onSource={
                      idea.bookId && idea.locator
                        ? () =>
                            void navigate({
                              to: '/read/$bookId',
                              params: { bookId: idea.bookId! },
                              search: { at: idea.locator! },
                            })
                        : undefined
                    }
                    onToggleSticky={() =>
                      update.mutate({ id: idea.id, kind: idea.kind === 'sticky' ? 'text' : 'sticky' })
                    }
                    onDelete={() => setRemoving(idea)}
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      {removing ? (
        <Confirm
          title={t('ideas.deleteConfirm')}
          body={removing.body.length > 120 ? `${removing.body.slice(0, 120)}…` : removing.body}
          action={t('notes.delete')}
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            del.mutate(removing.id, { onSuccess: () => showToast(t('ideas.deleted')) })
            setRemoving(null)
          }}
        />
      ) : null}
    </>
  )
}
