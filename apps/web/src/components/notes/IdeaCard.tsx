import type { Idea } from '@qingjian/api'
import { IDEA_CARD_LINES } from '@qingjian/core'
import { useTranslation } from 'react-i18next'
import { timeLabel } from '../../lib/notes'
import { Icon } from '../Icon'
import s from './notes.module.css'

/**
 * An idea card (F-ID-01): text or the yellow sticky variant, cut off after
 * IDEA_CARD_LINES lines, with its source link (F-ID-03). Clicking it opens
 * the idea (onOpen); 编辑 opens it editing.
 */
export function IdeaCard({
  idea,
  onOpen,
  onEdit,
  onSource,
  onToggleSticky,
  onDelete,
}: {
  idea: Idea
  onOpen?: () => void
  onEdit?: () => void
  onSource?: () => void
  onToggleSticky?: () => void
  onDelete?: () => void
}) {
  const { t } = useTranslation()
  return (
    <article
      className={`${s.idea} ${idea.kind === 'sticky' ? s.sticky : ''}`}
      data-testid="idea-card"
      data-id={idea.id}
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
        title={onOpen ? t('ideas.open') : undefined}
        aria-label={onOpen ? t('ideas.open') : undefined}
      >
        {/* Cut off only where the card opens the whole idea. */}
        <p
          className={`${s.ideaText} ${onOpen ? s.clamp : ''}`}
          style={onOpen ? { WebkitLineClamp: IDEA_CARD_LINES } : undefined}
          data-testid="idea-card-body"
        >
          {idea.body}
        </p>
      </div>
      {idea.bookTitle ? (
        <button
          className={s.from}
          onClick={onSource}
          disabled={!onSource || !idea.locator}
          title={idea.quote || undefined}
          data-testid="idea-source"
        >
          <Icon name="quote" size={16} />
          <span>
            {t('ideas.from', { title: idea.bookTitle })}
            {idea.chapter ? ` · ${idea.chapter}` : ''}
          </span>
        </button>
      ) : null}
      <div className={s.ideaFoot}>
        <time>{timeLabel(idea.createdAt, t)}</time>
        <span className={s.grow} />
        {onEdit ? (
          <button
            className={`icon-btn ${s.act}`}
            onClick={onEdit}
            aria-label={t('ideas.editAction')}
            title={t('ideas.editAction')}
            data-testid="idea-card-edit"
          >
            <Icon name="note" size={16} />
          </button>
        ) : null}
        {onToggleSticky ? (
          <button
            className={`icon-btn ${s.act} ${idea.kind === 'sticky' ? 'on' : ''}`}
            onClick={onToggleSticky}
            aria-pressed={idea.kind === 'sticky'}
            aria-label={t('ideas.sticky')}
            title={t('ideas.sticky')}
          >
            <Icon name="palette" size={16} />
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
      </div>
    </article>
  )
}
