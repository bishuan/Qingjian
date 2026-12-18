import type { Idea } from '@qingjian/api'
import { dateTime, ideaDraft } from '@qingjian/core'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../Icon'
import s from './notes.module.css'

/**
 * An idea opened from its card (F-ID-01): the whole idea, the passage it came
 * from and its source (jumps back into the book), when it was written and
 * edited, and 便签 / 复制 / 分享 / 删除. 编辑 (or clicking the text) edits it
 * in place: ⌘/Ctrl+Enter saves, Escape cancels; an empty idea is not saved.
 * The parent asks before closing while `onDirty` says there are unsaved
 * changes.
 */
export function IdeaDetail({
  idea,
  startEditing = false,
  saving = false,
  onSave,
  onDirty,
  onClose,
  onSource,
  onToggleSticky,
  onCopy,
  onShare,
  onDelete,
}: {
  idea: Idea
  startEditing?: boolean
  saving?: boolean
  /** Saves the new text; resolves once it is saved (editing then ends). */
  onSave(body: string): Promise<unknown>
  onDirty(dirty: boolean): void
  onClose(): void
  onSource?: () => void
  onToggleSticky(): void
  onCopy(): void
  onShare?: () => void
  onDelete(): void
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(startEditing)
  const [draft, setDraft] = useState(idea.body)
  const area = useRef<HTMLTextAreaElement>(null)
  const state = ideaDraft(idea.body, draft)
  const dirty = editing && state.dirty

  useEffect(() => onDirty(dirty), [dirty, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])
  useEffect(() => {
    if (!editing) return
    const el = area.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [editing])

  const edit = () => {
    setDraft(idea.body)
    setEditing(true)
  }
  const cancel = () => {
    setDraft(idea.body)
    setEditing(false)
  }
  const save = () => {
    if (!state.canSave || saving) return
    if (!state.dirty) return setEditing(false)
    void onSave(state.body).then(
      () => setEditing(false),
      () => undefined,
    )
  }
  const sticky = idea.kind === 'sticky'
  const edited = idea.updatedAt - idea.createdAt > 60_000

  return (
    <div
      className={s.ideaDetail}
      data-testid="idea-detail"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        if (editing && !dirty) cancel()
        else onClose()
      }}
    >
      <div className={s.editorHead}>
        <h4>
          <Icon name="bulb" size={20} />
          {editing ? t('ideas.edit') : t('ideas.title')}
        </h4>
        {editing ? (
          <>
            <button className="wbtn ghost" onClick={cancel} data-testid="idea-edit-cancel">
              {t('common.cancel')}
            </button>
            <button
              className="wbtn pri"
              onClick={save}
              disabled={!state.canSave || saving}
              title={state.canSave ? undefined : t('ideas.emptyBody')}
              data-testid="idea-edit-save"
            >
              {t('ideas.save')}
            </button>
          </>
        ) : (
          <>
            <button className="wbtn sec" onClick={edit} data-testid="idea-edit">
              <Icon name="note" size={18} />
              {t('ideas.editAction')}
            </button>
            <button
              className="icon-btn"
              onClick={onClose}
              aria-label={t('common.close')}
              title={t('common.close')}
              data-testid="idea-close"
            >
              <Icon name="x" size={20} />
            </button>
          </>
        )}
      </div>

      {editing ? (
        <textarea
          ref={area}
          className={`${s.area} ${s.ideaArea}`}
          value={draft}
          maxLength={4000}
          placeholder={t('ideas.placeholderShort')}
          aria-label={t('ideas.edit')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault()
              save()
            }
          }}
          data-testid="idea-edit-body"
        />
      ) : (
        <div
          className={`${s.ideaFull} ${sticky ? s.sticky : ''}`}
          role="button"
          tabIndex={0}
          title={t('ideas.editAction')}
          onClick={() => {
            // Selecting text to copy it is not a click to edit.
            if (!window.getSelection()?.toString()) edit()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              edit()
            }
          }}
          data-testid="idea-detail-body"
        >
          {idea.body}
        </div>
      )}
      {editing && !state.canSave ? <small className={s.srcNote}>{t('ideas.emptyBody')}</small> : null}

      {idea.quote ? (
        <figure className={s.ideaQuote}>
          <figcaption>{t('ideas.quote')}</figcaption>
          <blockquote className={s.quote} data-testid="idea-detail-quote">
            {idea.quote}
          </blockquote>
        </figure>
      ) : null}
      {idea.bookTitle ? (
        <button
          className={s.from}
          onClick={onSource}
          disabled={!onSource || editing}
          data-testid="idea-detail-source"
        >
          <Icon name="quote" size={16} />
          <span>
            {t('ideas.from', { title: idea.bookTitle })}
            {idea.chapter ? ` · ${idea.chapter}` : ''}
          </span>
        </button>
      ) : null}
      <div className={s.ideaTimes}>
        <time data-testid="idea-detail-created">
          {t('ideas.created', { time: dateTime(idea.createdAt) })}
        </time>
        {edited ? (
          <time data-testid="idea-detail-modified">
            {t('ideas.modified', { time: dateTime(idea.updatedAt) })}
          </time>
        ) : null}
      </div>

      {editing ? null : (
        <div className={s.ideaActs}>
          <button
            className={`wbtn ghost ${sticky ? 'on' : ''}`}
            onClick={onToggleSticky}
            aria-pressed={sticky}
            data-testid="idea-detail-sticky"
          >
            <Icon name="palette" size={18} />
            {t('ideas.sticky')}
          </button>
          <button className="wbtn ghost" onClick={onCopy} data-testid="idea-detail-copy">
            <Icon name="copy" size={18} />
            {t('ideas.copy')}
          </button>
          {onShare ? (
            <button className="wbtn ghost" onClick={onShare} data-testid="idea-detail-share">
              <Icon name="export" size={18} />
              {t('ideas.share')}
            </button>
          ) : null}
          <span className={s.grow} />
          <button className="wbtn ghost" onClick={onDelete} data-testid="idea-detail-delete">
            <Icon name="trash" size={18} />
            {t('notes.delete')}
          </button>
        </div>
      )}
    </div>
  )
}
