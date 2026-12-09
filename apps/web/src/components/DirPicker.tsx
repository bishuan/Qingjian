import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { errorMessage } from '../lib/api'
import { useDirs } from '../lib/queries'
import { Icon } from './Icon'
import s from './DirPicker.module.css'

/** Splits "/srv/books/novels" below the browse root into clickable crumbs. */
export function crumbs(root: string, path: string): { label: string; path: string }[] {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  const out = [{ label: root, path: root }]
  if (!path.startsWith(root) || path === root) return out
  let cur = root.endsWith(sep) ? root.slice(0, -1) : root
  for (const part of path.slice(cur.length).split(sep).filter(Boolean)) {
    cur = `${cur}${sep}${part}`
    out.push({ label: part, path: cur })
  }
  return out
}

/** Modal for choosing a server directory as a library path (admin only). */
export function DirPicker({
  initialPath,
  onPick,
  onClose,
}: {
  initialPath?: string
  onPick(path: string): void
  onClose(): void
}) {
  const { t } = useTranslation()
  const [path, setPath] = useState(initialPath?.trim() ?? '')
  const { data, error, isFetching } = useDirs(path, true)
  // Keep showing the last good listing while the next one loads or fails.
  const [shown, setShown] = useState(data)
  useEffect(() => {
    if (data) setShown(data)
  }, [data])
  const dialog = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    dialog.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // A typed path that does not exist: fall back to the browse root once.
  useEffect(() => {
    if (error && !shown && path) setPath('')
  }, [error, shown, path])

  const current = shown?.path ?? ''
  return (
    <div className={s.mask} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialog}
        className={s.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dirpicker-title"
        tabIndex={-1}
        data-testid="dir-picker"
      >
        <header className={s.head}>
          <span className={s.headIcon}>
            <Icon name="folder" size={20} />
          </span>
          <h4 id="dirpicker-title">{t('settings.pickDir')}</h4>
          <button className="icon-btn" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" size={20} />
          </button>
        </header>
        <nav className={s.crumbs} aria-label={t('settings.path')}>
          {shown
            ? crumbs(shown.root, shown.path).map((c, i, all) => (
                <span key={c.path} className={s.crumb}>
                  {i > 0 ? <Icon name="right" size={16} /> : null}
                  <button
                    onClick={() => setPath(c.path)}
                    disabled={i === all.length - 1}
                    className={i === all.length - 1 ? s.here : ''}
                  >
                    {c.label}
                  </button>
                </span>
              ))
            : null}
        </nav>
        <div className={s.list} data-testid="dir-list" aria-busy={isFetching}>
          {error && shown ? (
            <div className={s.err} role="alert">
              {t('settings.dirLoadFailed')} · {errorMessage(error)}
            </div>
          ) : null}
          {shown?.parent ? (
            <button className={s.item} onClick={() => setPath(shown.parent)}>
              <span className={s.fi}>
                <Icon name="up" size={18} />
              </span>
              <span className={s.nm}>{t('settings.parentDir')}</span>
            </button>
          ) : null}
          {shown?.entries.map((e) => (
            <button
              key={e.path}
              className={s.item}
              onClick={() => setPath(e.path)}
              data-testid="dir-entry"
              title={e.path}
            >
              <span className={`${s.fi} ${s.folder}`}>
                <Icon name="folder" size={18} />
              </span>
              <span className={s.nm}>{e.name}</span>
              <Icon name="right" size={16} />
            </button>
          ))}
          {shown && shown.entries.length === 0 ? <p className={s.empty}>{t('settings.noSubdirs')}</p> : null}
          {shown?.truncated ? <p className={s.empty}>{t('settings.truncated')}</p> : null}
          {!shown ? (
            <div className={s.loading}>
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className={`skeleton ${s.skel}`} />
              ))}
            </div>
          ) : null}
        </div>
        <footer className={s.foot}>
          <code className={s.cur} title={current}>
            {current}
          </code>
          <button className="wbtn ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="wbtn pri"
            disabled={!current}
            onClick={() => onPick(current)}
            data-testid="dir-pick"
          >
            <Icon name="check" size={18} />
            {t('settings.pickThis')}
          </button>
        </footer>
      </div>
    </div>
  )
}
