import type { Idea } from '@qingjian/api'
import { dateTime, ideaDraft } from '@qingjian/core'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../Icon'
import s from './notes.module.css'

/**
 * An idea as a sheet of note paper (F-ID-01): 新建 opens a blank sheet to
 * write on (Enter is a new line, ⌘/Ctrl+Enter or 保存 saves); a card opens its
 * idea to read whole — the passage it came from and its source (jumps back
 * into the book), when it was written and edited, and 便签 / 复制 / 分享 / 删除.
 * 编辑 (or clicking the text) writes on the same sheet; Escape cancels; an
 * empty idea is not saved. The parent asks before closing while `onDirty`
 * says there are unsaved changes.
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
  /** The idea to show; none: a blank sheet for a new one. */
  idea?: Idea
  startEditing?: boolean
  saving?: boolean
  /** Saves the text (and, for a new idea, its paper); resolves once saved (editing then ends). */
  onSave(body: string, kind: 'text' | 'sticky'): Promise<unknown>
  onDirty(dirty: boolean): void
  onClose(): void
  onSource?: () => void
  onToggleSticky?: () => void
  onCopy?: () => void
  onShare?: () => void
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  const fresh = !idea
  const saved = idea?.body ?? ''
  const [editing, setEditing] = useState(startEditing || fresh)
  const [draft, setDraft] = useState(saved)
  // A new sheet picks its paper here; a saved idea switches with 便签.
  const [paper, setPaper] = useState<'text' | 'sticky'>('text')
  const area = useRef<HTMLTextAreaElement>(null)
  const state = ideaDraft(saved, draft)
  const dirty = editing && (fresh ? !!state.body : state.dirty)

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
    setDraft(saved)
    setEditing(true)
  }
  const cancel = () => {
    if (fresh) return onClose()
    setDraft(saved)
    setEditing(false)
  }
  const save = () => {
    if (!state.canSave || saving) return
    if (!fresh && !state.dirty) return setEditing(false)
    void onSave(state.body, paper).then(
      () => setEditing(false),
      () => undefined,
    )
  }
  const sticky = idea ? idea.kind === 'sticky' : paper === 'sticky'
  const edited = !!idea && idea.updatedAt - idea.createdAt > 60_000

  return (
    <div
      className={`${s.ideaDetail} ${s.paper} ${sticky ? s.paperSticky : ''}`}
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
          {fresh ? t('ideas.newTitle') : editing ? t('ideas.edit') : t('ideas.title')}
        </h4>
        {editing ? (
          <>
            {fresh ? (
              <button
                className={`icon-btn ${sticky ? 'on' : ''}`}
                onClick={() => setPaper(sticky ? 'text' : 'sticky')}
                aria-pressed={sticky}
                aria-label={t('ideas.sticky')}
                title={t('ideas.sticky')}
                data-testid="idea-new-sticky"
              >
                <Icon name="palette" size={20} />
              </button>
            ) : null}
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
          className={s.paperArea}
          value={draft}
          maxLength={4000}
          placeholder={t('ideas.write')}
          aria-label={fresh ? t('ideas.newTitle') : t('ideas.edit')}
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
          className={s.paperText}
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
          {saved}
        </div>
      )}
      {editing ? (
        <small className={s.srcNote}>
          {!state.canSave && !fresh ? t('ideas.emptyBody') : t('ideas.saveHint')}
        </small>
      ) : null}

      {idea?.quote ? (
        <figure className={s.ideaQuote}>
          <figcaption>{t('ideas.quote')}</figcaption>
          <blockquote className={s.quote} data-testid="idea-detail-quote">
            {idea.quote}
          </blockquote>
        </figure>
      ) : null}
      {idea?.bookTitle ? (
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
      {idea ? (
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
      ) : null}

      {editing || !idea ? null : (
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
