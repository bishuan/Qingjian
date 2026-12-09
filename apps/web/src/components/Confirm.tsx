import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import s from './Confirm.module.css'

/** A small modal asking to confirm a destructive action. */
export function Confirm({
  title,
  body,
  action,
  busy,
  onConfirm,
  onCancel,
}: {
  title: string
  body: string
  action: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])
  return (
    <div className={s.mask} onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div
        ref={ref}
        className={s.dialog}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
      >
        <h4>{title}</h4>
        <p>{body}</p>
        <div className={s.acts}>
          <button className="wbtn sec" onClick={onCancel}>
            {t('common.cancel')}
          </button>
          <button className={`wbtn ${s.danger}`} onClick={onConfirm} disabled={busy} data-testid="confirm">
            {action}
          </button>
        </div>
      </div>
    </div>
  )
}
