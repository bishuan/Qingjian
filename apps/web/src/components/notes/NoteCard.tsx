import type { Annotation } from '@qingjian/api'
import { sourceLabel } from '@qingjian/core'
import { useTranslation } from 'react-i18next'
import { HIGHLIGHT_HEX, timeLabel } from '../../lib/notes'
import { Icon } from '../Icon'
import s from './notes.module.css'

/**
 * A note card (PRD F-NT-02): source book and chapter, the passage in the
 * reading serif with a quote line in its highlight colour, the reader's
 * thought or the AI explanation, tags or the AI badge, and the time.
 */
export function NoteCard({
  note,
  onOpen,
  onEdit,
  onDelete,
  showBook = true,
  showSource = true,
  compact = false,
}: {
  note: Annotation
  onOpen?: () => void
  onEdit?: () => void
  onDelete?: () => void
  showBook?: boolean
  /** Off where the card sits under its chapter heading already. */
  showSource?: boolean
  compact?: boolean
}) {
  const { t } = useTranslation()
  const src = showBook ? sourceLabel(note.bookTitle, note.chapter) : note.chapter || t('notes.noChapter')
  return (
    <article
      className={`${s.card} ${compact ? s.compact : ''}`}
      data-testid="note-card"
      data-kind={note.kind}
      data-id={note.id}
    >
      <div
        className={s.cardMain}
        role={onOpen ? 'button' : undefined}
        tabIndex={onOpen ? 0 : undefined}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (onOpen && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            onOpen()
          }
        }}
        title={onOpen ? t('notes.jump') : undefined}
      >
        {showSource ? (
          <div className={s.src}>
            <Icon name="books" size={16} />
            <span>{src}</span>
          </div>
        ) : null}
        {note.quote ? (
          <blockquote className={s.quote} style={{ borderLeftColor: HIGHLIGHT_HEX[note.color] }}>
            {note.quote}
          </blockquote>
        ) : null}
        {note.body ? (
          <p className={s.body}>
            {note.kind === 'ai' ? <b>{t('notes.filters.ai')}：</b> : null}
            {note.body}
          </p>
        ) : null}
      </div>
      <div className={s.meta}>
        {note.kind === 'ai' ? (
          <span className="ai-badge">
            <Icon name="sparkles" size={16} />
            {t('notes.aiBadge')}
          </span>
        ) : null}
        {note.tags.map((tag) => (
          <span key={tag} className={s.tag}>
            {tag}
          </span>
        ))}
        {note.kind === 'highlight' && !note.tags.length ? (
          <span className={s.kindTag}>{t('notes.filters.highlight')}</span>
        ) : null}
        <span className={s.grow} />
        {onEdit ? (
          <button
            className={`icon-btn ${s.act}`}
            onClick={onEdit}
            aria-label={t('notes.edit')}
            title={t('notes.edit')}
          >
            <Icon name="note" size={16} />
          </button>
        ) : null}
        {onDelete ? (
          <button
            className={`icon-btn ${s.act}`}
            onClick={onDelete}
            aria-label={t('notes.delete')}
            title={t('notes.delete')}
          >
            <Icon name="trash" size={16} />
          </button>
        ) : null}
        <time>{timeLabel(note.createdAt, t)}</time>
      </div>
    </article>
  )
}
