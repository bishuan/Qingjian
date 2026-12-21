import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatBytes } from '../lib/format'
import {
  allSucceeded,
  AUTO_CLOSE_MS,
  canRetry,
  extOf,
  isFinished,
  useUploads,
  type UploadItem,
} from '../lib/uploads'
import { Icon } from './Icon'
import s from './Import.module.css'

const kindOf = (name: string): string => {
  const e = extOf(name)
  if (['.cbz', '.cbr', '.cb7', '.zip'].includes(e)) return 'comic'
  if (e === '.pdf') return 'pdf'
  if (['.epub', '.mobi', '.azw3', '.fb2', '.txt'].includes(e)) return 'book'
  return 'other'
}

function Row({ it }: { it: UploadItem }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { cancel, retry, reattach } = useUploads()
  const picker = useRef<HTMLInputElement>(null)
  const pct = it.size ? Math.round((it.loaded / it.size) * 100) : 0
  const status = (() => {
    switch (it.state) {
      case 'queued':
        return t('import.queued')
      case 'uploading':
        return t('import.uploading', { percent: pct })
      case 'processing':
        return t('import.processing')
      case 'created':
        return it.broken ? t('import.createdBroken') : t('import.created')
      case 'exists':
        return t('import.exists')
      case 'canceled':
        return t('import.canceled')
      case 'interrupted':
        return t(`import.${it.error?.key === 'interruptedSent' ? 'interruptedSent' : 'interrupted'}`)
      case 'failed': {
        const params = { ...it.error?.params }
        if (params.kind) params.detected = t(`import.kinds.${params.kind}`)
        return t(`import.errors.${it.error?.key ?? 'server'}`, params)
      }
    }
  })()
  const active = it.state === 'uploading' || it.state === 'processing'
  const ext = extOf(it.name).slice(1).toUpperCase() || '?'
  const openBook = () => {
    if (!it.bookId) return
    void navigate(
      it.bookType === 'comic'
        ? { to: '/comic/$bookId', params: { bookId: it.bookId } }
        : { to: '/read/$bookId', params: { bookId: it.bookId } },
    )
  }
  return (
    <li
      className={`${s.row} ${it.state === 'processing' ? s.processing : ''}`}
      data-state={it.state}
      data-broken={it.broken ? 'true' : undefined}
      data-testid="upload-item"
    >
      <span className={s.ext} data-kind={kindOf(it.name)} aria-hidden="true">
        {ext.slice(0, 4)}
      </span>
      <div className={s.meta}>
        <p className={s.name} title={it.name}>
          {it.name}
        </p>
        <div className={s.sub}>
          <span className={s.status} data-testid="upload-status" title={status}>
            {status}
          </span>
          <span>{formatBytes(it.size)}</span>
        </div>
        {active ? (
          <div className="bar">
            <i style={{ width: `${pct}%` }} />
          </div>
        ) : null}
      </div>
      {it.state === 'queued' || it.state === 'uploading' ? (
        <button
          className={`icon-btn ${s.act}`}
          onClick={() => cancel(it.id)}
          aria-label={`${t('import.cancel')} ${it.name}`}
          title={t('import.cancel')}
          data-testid="upload-cancel"
        >
          <Icon name="x" size={18} />
        </button>
      ) : it.state === 'interrupted' ? (
        <>
          <button
            className={`icon-btn ${s.act}`}
            onClick={() => picker.current?.click()}
            aria-label={`${t('import.reselect')} ${it.name}`}
            title={t('import.reselect')}
            data-testid="upload-reselect"
          >
            <Icon name="sync" size={18} />
          </button>
          <input
            ref={picker}
            type="file"
            hidden
            accept={extOf(it.name) || undefined}
            data-testid="upload-reselect-input"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) reattach(it.id, f)
              e.target.value = ''
            }}
          />
        </>
      ) : canRetry(it) ? (
        <button
          className={`icon-btn ${s.act}`}
          onClick={() => retry(it.id)}
          aria-label={`${t('import.retry')} ${it.name}`}
          title={t('import.retry')}
        >
          <Icon name="sync" size={18} />
        </button>
      ) : (it.state === 'created' || it.state === 'exists') && it.bookId && !it.broken ? (
        <button
          className={`icon-btn ${s.act}`}
          onClick={openBook}
          aria-label={`${t('import.open')} ${it.name}`}
          title={t('import.open')}
        >
          <Icon name="open" size={18} />
        </button>
      ) : (
        <span className={s.act} />
      )}
    </li>
  )
}

/** Bottom-right card listing every upload of this session (F-SH import). */
export function UploadPanel() {
  const { t } = useTranslation()
  const { items, panelOpen, collapsed, setCollapsed, close, hide, clearFinished } = useUploads()
  // Pointer or keyboard focus on the card holds it open.
  const [held, setHeld] = useState(false)
  const done = panelOpen && allSucceeded(items)
  useEffect(() => {
    if (!done || held) return
    const timer = setTimeout(hide, AUTO_CLOSE_MS)
    return () => clearTimeout(timer)
  }, [done, held, items, hide])
  if (!panelOpen || items.length === 0) return null
  const finished = items.filter((i) => isFinished(i.state))
  const running = finished.length < items.length
  const count = (st: UploadItem['state']) => items.filter((i) => i.state === st).length
  const interrupted = count('interrupted')
  // interrupted rows wait for the file to be picked again: counted apart from failures
  const failed = count('failed')
  const attention = failed + interrupted
  const totalBytes = items
    .filter((i) => i.state !== 'failed' && i.state !== 'canceled')
    .reduce((n, i) => n + i.size, 0)
  const doneBytes = items
    .filter((i) => i.state !== 'failed' && i.state !== 'canceled')
    .reduce((n, i) => n + (isFinished(i.state) ? i.size : i.loaded), 0)
  return (
    <section
      className={s.panel}
      aria-label={t('import.panelTitle')}
      data-testid="upload-panel"
      aria-live="polite"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false)
      }}
    >
      <header className={s.head}>
        <span className={`${s.headIcon} ${running ? '' : attention ? s.warn : s.ok}`}>
          {running ? <i className={s.spinner} /> : <Icon name={attention ? 'info' : 'check'} size={18} />}
        </span>
        <div className={s.headText}>
          <b>{running ? t('import.panelTitle') : t('import.panelDone')}</b>
          <small data-testid="upload-summary">
            {running
              ? t('import.panelCount', { done: finished.length, total: items.length })
              : t('import.summary', { created: count('created'), exists: count('exists'), failed }) +
                (interrupted ? t('import.summaryInterrupted', { count: interrupted }) : '')}
          </small>
        </div>
        <button
          className="icon-btn"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? t('import.expand') : t('import.collapse')}
          title={collapsed ? t('import.expand') : t('import.collapse')}
        >
          <Icon name={collapsed ? 'up' : 'down'} size={20} />
        </button>
        <button
          className="icon-btn"
          onClick={close}
          disabled={running}
          data-testid="upload-close"
          aria-label={t('import.close')}
          title={t('import.close')}
        >
          <Icon name="x" size={20} />
        </button>
      </header>
      {running ? (
        <div className={s.total}>
          <i style={{ width: `${totalBytes ? Math.round((doneBytes / totalBytes) * 100) : 0}%` }} />
        </div>
      ) : null}
      {collapsed ? null : (
        <>
          <ul className={s.list}>
            {items.map((it) => (
              <Row key={it.id} it={it} />
            ))}
          </ul>
          {running && finished.length > 0 ? (
            <div className={s.foot}>
              <button className="wbtn ghost" onClick={clearFinished}>
                {t('import.clear')}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}
