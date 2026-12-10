import type { Idea } from '@qingjian/api'
import { useTranslation } from 'react-i18next'
import { timeLabel } from '../../lib/notes'
import { Icon } from '../Icon'
import s from './notes.module.css'

/** An idea card (F-ID-01): text or the yellow sticky variant, with its source link (F-ID-03). */
export function IdeaCard({
  idea,
  onSource,
  onToggleSticky,
  onDelete,
}: {
  idea: Idea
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
      <p className={s.ideaText}>{idea.body}</p>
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
