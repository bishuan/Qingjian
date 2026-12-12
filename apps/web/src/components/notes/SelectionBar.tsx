import type { HighlightColor } from '@qingjian/api'
import { HIGHLIGHT_COLORS } from '@qingjian/core'
import type { Rect } from '@qingjian/reader'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { HIGHLIGHT_HEX } from '../../lib/notes'
import { Icon } from '../Icon'
import s from './notes.module.css'

export interface SelectionActions {
  /** Highlight (or recolour) with a colour. */
  onHighlight(color: HighlightColor): void
  onNote(): void
  onIdea(): void
  onCopy(): void
  /** Only for an existing highlight. */
  onDelete?: () => void
  /**
   * 问 AI (F-RD-04). AI 助读 arrives later: the button is rendered only when
   * a handler is given, so the toolbar already has its place.
   */
  onAsk?: () => void
  /** 朗读: 听书 from the sentence holding the selection (not for PDFs). */
  onListen?: () => void
}

/** Width the toolbar needs on one row (up to seven 56 px buttons and the colours). */
const WIDE = 560

/**
 * The selection toolbar (DRD §6): glass-strong, 56×52 buttons, a pointer to
 * the passage, kept inside the reading area 12 px from its edges; on a
 * narrow screen the colours go on a second row and the buttons narrow. Shown for a new selection and
 * for a highlight that was clicked (then with its colour marked and 删除).
 */
export function SelectionBar({
  rect,
  bounds,
  color,
  night,
  ...act
}: SelectionActions & {
  rect: Rect
  bounds: { width: number; height: number }
  /** Colour of the clicked highlight; undefined for a new selection. */
  color?: HighlightColor
  night: boolean
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 420, h: 60 })
  const margin = 12
  const maxWidth = Math.max(0, bounds.width - 2 * margin)
  // A narrow screen (a phone): the actions on one row, the colours on another.
  const stacked = maxWidth < WIDE
  useLayoutEffect(() => {
    const el = ref.current
    if (el) setSize({ w: el.offsetWidth, h: el.offsetHeight })
  }, [color, act.onDelete, act.onAsk, act.onListen, stacked, maxWidth])
  const gap = 12
  const above = rect.y - size.h - gap >= margin
  const top = above
    ? rect.y - size.h - gap
    : Math.max(margin, Math.min(rect.y + rect.height + gap, bounds.height - size.h - margin))
  const center = rect.x + rect.width / 2
  const left = Math.max(margin, Math.min(center - size.w / 2, bounds.width - size.w - margin))
  const arrow = Math.max(16, Math.min(center - left, size.w - 16))
  return (
    <div
      ref={ref}
      className={`${s.selbar} ${night ? s.selbarDark : ''} ${above ? s.above : s.below} ${stacked ? s.stacked : ''}`}
      style={{ left, top, maxWidth, ['--arrow' as string]: `${arrow}px` }}
      role="toolbar"
      aria-label={t('sel.toolbar')}
      data-testid="selection-bar"
      onMouseDown={(e) => e.preventDefault()}
    >
      <button
        onClick={() => act.onHighlight(color ?? 'teal')}
        data-testid="sel-highlight"
        aria-pressed={!!color}
      >
        <Icon name="highlighter" size={20} />
        {t('sel.highlight')}
      </button>
      <button onClick={act.onNote} data-testid="sel-note">
        <Icon name="note" size={20} />
        {t('sel.note')}
      </button>
      <button onClick={act.onIdea} data-testid="sel-idea">
        <Icon name="bulb" size={20} />
        {t('sel.idea')}
      </button>
      {act.onAsk ? (
        <button className={s.ai} onClick={act.onAsk} data-testid="sel-ask">
          <Icon name="sparkles" size={20} />
          {t('sel.ask')}
        </button>
      ) : null}
      {act.onListen ? (
        <button onClick={act.onListen} data-testid="sel-listen">
          <Icon name="headphones" size={20} />
          {t('tts.read')}
        </button>
      ) : null}
      <button onClick={act.onCopy} data-testid="sel-copy">
        <Icon name="copy" size={20} />
        {t('sel.copy')}
      </button>
      {act.onDelete ? (
        <button onClick={act.onDelete} data-testid="sel-delete">
          <Icon name="trash" size={20} />
          {t('notes.delete')}
        </button>
      ) : null}
      <span className={s.selDivider} />
      <div className={s.swatches} role="group" aria-label={t('sel.colors')}>
        {HIGHLIGHT_COLORS.map((c) => (
          <button
            key={c}
            className={`${s.swatch} ${color === c ? s.swatchOn : ''}`}
            style={{ ['--sw' as string]: HIGHLIGHT_HEX[c] }}
            onClick={() => act.onHighlight(c)}
            aria-label={t(`colors.${c}`)}
            title={t(`colors.${c}`)}
            aria-pressed={color === c}
            data-testid={`sel-color-${c}`}
          />
        ))}
      </div>
    </div>
  )
}
