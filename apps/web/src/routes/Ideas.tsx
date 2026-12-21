import type { Idea } from '@qingjian/api'
import { cardHeight, IDEA_CARD_LINES, ideaText, masonry } from '@qingjian/core'
import { getRouteApi, useBlocker, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Confirm } from '../components/Confirm'
import { Icon } from '../components/Icon'
import { IdeaCard } from '../components/notes/IdeaCard'
import { IdeaDetail } from '../components/notes/IdeaDetail'
import { errorMessage } from '../lib/api'
import { copyText, downloadMarkdown, useDeleteIdea, useIdeas, useSaveIdea, useUpdateIdea } from '../lib/notes'
import { useUI } from '../lib/store'
import s from './Notes.module.css'

const ideasApi = getRouteApi('/auth/shell/ideas')
const NEW = 'new'
const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

/**
 * 灵感 (PRD §4.7): a three-column masonry of ideas, each a slip of note paper.
 * 新建 (or ⌘⇧N) opens a blank sheet to write on (?idea=new); a card opens its
 * idea on the sheet (?idea=<id>) to read it whole, edit or delete it. Leaving
 * a sheet with unsaved writing asks first.
 */
export function IdeasPage() {
  const { t, i18n } = useTranslation()
  const navigate = useNavigate()
  const showToast = useUI((u) => u.showToast)
  const { data, isLoading } = useIdeas()
  const save = useSaveIdea()
  const update = useUpdateIdea()
  const del = useDeleteIdea()
  const [q, setQ] = useState('')
  const [removing, setRemoving] = useState<Idea | null>(null)
  const { idea: openId, edit: openEdit } = ideasApi.useSearch()
  const [dirty, setDirty] = useState(false)
  // The blocker reads the ref: a sheet just saved leaves at once, before the
  // re-render that clears `dirty`.
  const dirtyRef = useRef(false)
  const onDirty = useCallback((d: boolean) => {
    dirtyRef.current = d
    setDirty(d)
  }, [])
  // Closing the idea, the browser's back, a link elsewhere or reloading the
  // page with unsaved changes asks first.
  const blocker = useBlocker({
    shouldBlockFn: () => dirtyRef.current,
    enableBeforeUnload: () => dirtyRef.current,
    withResolver: true,
  })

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
    () => masonry(shown, 3, (i) => cardHeight(i.body, 18, i.bookTitle ? 4 : 3, IDEA_CARD_LINES)),
    [shown],
  )

  const creating = openId === NEW
  const opened = openId && !creating ? ideas.find((i) => i.id === openId) : undefined
  const open = (i: Idea, edit = false) =>
    void navigate({ to: '/ideas', search: edit ? { idea: i.id, edit: 1 } : { idea: i.id } })
  const close = () => void navigate({ to: '/ideas', search: {} })
  const jump = (i: Idea) =>
    i.bookId && i.locator
      ? () =>
          void navigate({ to: '/read/$bookId', params: { bookId: i.bookId! }, search: { at: i.locator! } })
      : undefined
  const toggleSticky = (i: Idea) => update.mutate({ id: i.id, kind: i.kind === 'sticky' ? 'text' : 'sticky' })
  const lang = i18n.language === 'en' ? 'en' : 'zh-CN'
  // A link to an idea that is gone (deleted on another device; one deleted
  // here just closes).
  const deleted = useRef<string | null>(null)
  useEffect(() => {
    if (openId && !creating && data && !opened) {
      if (deleted.current !== openId) showToast(t('ideas.gone'))
      void navigate({ to: '/ideas', search: {}, replace: true })
    }
  }, [openId, creating, data, opened, navigate, showToast, t])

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
          className="wbtn pri"
          onClick={() => void navigate({ to: '/ideas', search: { idea: NEW } })}
          title={t('ideas.shortcut')}
          data-testid="idea-new"
        >
          <Icon name="plus" size={18} />
          {t('ideas.new')}
        </button>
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
                    onOpen={() => open(idea)}
                    onEdit={() => open(idea, true)}
                    onSource={jump(idea)}
                    onToggleSticky={() => toggleSticky(idea)}
                    onDelete={() => setRemoving(idea)}
                  />
                ))}
              </div>
            ))}
          </div>
        )}
      </div>
      {creating ? (
        <div className={s.mask} onMouseDown={(e) => e.target === e.currentTarget && !dirty && close()}>
          <div
            className={`pop ${s.ideaDialog}`}
            role="dialog"
            aria-modal="true"
            aria-label={t('ideas.newTitle')}
          >
            <IdeaDetail
              key={NEW}
              saving={save.isPending}
              onDirty={onDirty}
              onClose={close}
              onSave={(body, kind) =>
                save.mutateAsync({ body, kind }).then(
                  () => {
                    showToast(t('ideas.saved'))
                    onDirty(false)
                    // the saved idea, not the blank sheet, is what back returns to
                    void navigate({ to: '/ideas', search: {}, replace: true })
                  },
                  (e: unknown) => {
                    showToast(errorMessage(e))
                    throw e
                  },
                )
              }
            />
          </div>
        </div>
      ) : null}
      {opened ? (
        <div className={s.mask} onMouseDown={(e) => e.target === e.currentTarget && close()}>
          <div
            className={`pop ${s.ideaDialog}`}
            role="dialog"
            aria-modal="true"
            aria-label={t('ideas.title')}
          >
            <IdeaDetail
              key={opened.id}
              idea={opened}
              startEditing={openEdit === 1}
              saving={update.isPending}
              onDirty={onDirty}
              onClose={close}
              onSave={(body) =>
                update.mutateAsync({ id: opened.id, body }).then(
                  () => showToast(t('ideas.updated')),
                  (e: unknown) => {
                    showToast(errorMessage(e))
                    throw e
                  },
                )
              }
              onSource={jump(opened)}
              onToggleSticky={() => toggleSticky(opened)}
              onCopy={() => void copyText(ideaText(opened, lang)).then(() => showToast(t('ideas.copied')))}
              onShare={
                canShare
                  ? () =>
                      void navigator
                        .share({ title: t('ideas.title'), text: ideaText(opened, lang) })
                        .catch(() => undefined)
                  : undefined
              }
              onDelete={() => setRemoving(opened)}
            />
          </div>
        </div>
      ) : null}
      {blocker.status === 'blocked' ? (
        <Confirm
          title={t('ideas.discardTitle')}
          body={t('ideas.discardBody')}
          action={t('ideas.discard')}
          onCancel={() => blocker.reset()}
          onConfirm={() => {
            onDirty(false)
            blocker.proceed()
          }}
        />
      ) : null}
      {removing ? (
        <Confirm
          title={t('ideas.deleteConfirm')}
          body={removing.body.length > 120 ? `${removing.body.slice(0, 120)}…` : removing.body}
          action={t('notes.delete')}
          onCancel={() => setRemoving(null)}
          onConfirm={() => {
            del.mutate(removing.id, { onSuccess: () => showToast(t('ideas.deleted')) })
            if (removing.id === openId) {
              deleted.current = removing.id
              close()
            }
            setRemoving(null)
          }}
        />
      ) : null}
    </>
  )
}
