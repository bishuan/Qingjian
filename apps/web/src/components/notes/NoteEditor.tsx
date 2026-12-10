import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../Icon'
import s from './notes.module.css'

/**
 * 写笔记: the passage, a text box for the reader's thought and tags.
 * ⌘/Ctrl+Enter saves, Escape cancels.
 */
export function NoteEditor({
  quote,
  initialBody = '',
  initialTags = [],
  editing = false,
  onSave,
  onCancel,
}: {
  quote: string
  initialBody?: string
  initialTags?: string[]
  editing?: boolean
  onSave(body: string, tags: string[]): void
  onCancel(): void
}) {
  const { t } = useTranslation()
  const [body, setBody] = useState(initialBody)
  const [tags, setTags] = useState(initialTags)
  const [tag, setTag] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const addTag = () => {
    const v = tag.trim().replace(/^#/, '')
    if (v && !tags.includes(v)) setTags([...tags, v])
    setTag('')
  }
  const save = () => onSave(body.trim(), tag.trim() ? [...tags, tag.trim()] : tags)
  return (
    <div
      className={s.editor}
      data-testid="note-editor"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onCancel()
      }}
    >
      <div className={s.editorHead}>
        <h4>{t(editing ? 'notes.editTitle' : 'notes.writeTitle')}</h4>
        <button className="wbtn ghost" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button className="wbtn pri" onClick={save} data-testid="note-save">
          {t('notes.done')}
        </button>
      </div>
      <blockquote className={s.quote}>{quote}</blockquote>
      <textarea
        ref={ref}
        className={s.area}
        value={body}
        placeholder={t('notes.placeholder')}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            save()
          }
        }}
        data-testid="note-body"
        aria-label={t('notes.placeholder')}
      />
      <div className={s.tags}>
        {tags.map((x) => (
          <button
            key={x}
            className={s.tag}
            onClick={() => setTags(tags.filter((y) => y !== x))}
            aria-label={t('notes.removeTag', { tag: x })}
          >
            {x}
            <Icon name="x" size={16} />
          </button>
        ))}
        <input
          className={s.tagInput}
          value={tag}
          placeholder={t('notes.tagPlaceholder')}
          aria-label={t('notes.tags')}
          onChange={(e) => setTag(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              addTag()
            }
          }}
          onBlur={addTag}
          maxLength={32}
        />
        <span className={s.grow} />
        <small>{t('notes.private')}</small>
      </div>
    </div>
  )
}

/** 记灵感: a text box, with the passage it comes from when there is one. Enter saves. */
export function IdeaComposer({
  quote,
  source,
  onSave,
  onCancel,
}: {
  quote?: string
  source?: string
  onSave(body: string): void
  onCancel(): void
}) {
  const { t } = useTranslation()
  const [body, setBody] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const save = () => body.trim() && onSave(body.trim())
  return (
    <div
      className={s.editor}
      data-testid="idea-composer"
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape') onCancel()
      }}
    >
      <div className={s.editorHead}>
        <h4>
          <Icon name="bulb" size={20} />
          {t('ideas.quick')}
        </h4>
        <button className="wbtn ghost" onClick={onCancel}>
          {t('common.cancel')}
        </button>
        <button className="wbtn pri" onClick={save} disabled={!body.trim()} data-testid="idea-save">
          {t('ideas.save')}
        </button>
      </div>
      {quote ? <blockquote className={s.quote}>{quote}</blockquote> : null}
      <textarea
        ref={ref}
        className={s.area}
        value={body}
        placeholder={t('ideas.placeholder')}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            save()
          }
        }}
        data-testid="idea-body"
        aria-label={t('ideas.placeholderShort')}
      />
      {source ? <small className={s.srcNote}>{t('ideas.from', { title: source })}</small> : null}
    </div>
  )
}
