import { urls } from '@qingjian/api'
import { Reader, type Location, type TOCItem } from '@qingjian/reader'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AppearanceControls } from '../components/AppearanceControls'
import { Icon } from '../components/Icon'
import { api, unwrap } from '../lib/api'
import { percent } from '../lib/format'
import { bookQuery, keys, useBookmarks, useSaveProgress } from '../lib/queries'
import { useSettings, useUI } from '../lib/store'
import s from './Reader.module.css'

const routeApi = getRouteApi('/auth/read/$bookId')

type Panel = null | 'toc' | 'settings'

/** Novel / professional-book reader (PRD §4.3, DRD §7.3). */
export function ReaderPage() {
  const { t } = useTranslation()
  const { bookId } = routeApi.useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: book, error: bookError } = useQuery(bookQuery(bookId))
  const { reader: theme, flow, setReader, deviceId } = useSettings()
  const showToast = useUI((u) => u.showToast)
  const save = useSaveProgress(bookId)
  const { data: bm } = useBookmarks(bookId)

  const hostRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<Reader | null>(null)
  const [loc, setLoc] = useState<Location | null>(null)
  const [toc, setToc] = useState<TOCItem[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [panel, setPanel] = useState<Panel>(null)
  const [tab, setTab] = useState<'toc' | 'bookmarks' | 'notes'>('toc')
  const [immersive, setImmersive] = useState(false)
  const [slider, setSlider] = useState<number | null>(null)

  // Reading time: count seconds while the page is visible, flushed with progress.
  const pending = useRef<{ loc: Location | null; since: number; timer?: ReturnType<typeof setTimeout> }>({
    loc: null,
    since: Date.now(),
  })
  const flush = useCallback(() => {
    const p = pending.current
    clearTimeout(p.timer)
    if (!p.loc?.cfi) return
    const now = Date.now()
    const secs =
      document.visibilityState === 'visible' ? Math.min(300, Math.round((now - p.since) / 1000)) : 0
    p.since = now
    save.mutate({
      locator: p.loc.cfi,
      percent: p.loc.fraction,
      chapter: p.loc.chapter,
      deviceId,
      readSeconds: secs,
    })
    p.loc = null
  }, [save, deviceId])
  const flushRef = useRef(flush)
  flushRef.current = flush

  // Open the book once its metadata is known.
  useEffect(() => {
    if (!book || !hostRef.current) return
    const engine = new Reader(hostRef.current, {
      theme: useSettings.getState().reader,
      flow: useSettings.getState().flow,
      maxInlineSize: 680,
    })
    engineRef.current = engine
    let cancelled = false
    engine.on('relocate', (l) => {
      setLoc(l)
      pending.current.loc = l
      clearTimeout(pending.current.timer)
      pending.current.timer = setTimeout(() => flushRef.current(), 1500)
    })
    engine.on('tap', ({ x, y }) => {
      if (x < 0.25) void engine.prev()
      else if (x > 0.75) void engine.next()
      else if (y > 0.3 && y < 0.7) setImmersive((v) => !v)
    })
    engine.on('key', ({ key }) => onKeyRef.current(key))
    engine
      .open(urls.file(book.id), { lastLocation: book.progress?.locator })
      .then(() => {
        if (cancelled) return
        setToc(engine.toc)
        setState('ready')
      })
      .catch((e: unknown) => {
        console.error(e)
        if (!cancelled) setState('error')
      })
    return () => {
      cancelled = true
      flushRef.current()
      engine.destroy()
      engineRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id])

  useEffect(() => engineRef.current?.setTheme(theme), [theme])
  // Book iframes get an opaque canvas when their color-scheme differs from the
  // page's, so the page follows the reading theme while the reader is open.
  useEffect(() => {
    const root = document.documentElement
    const prev = root.style.colorScheme
    root.style.colorScheme = theme.name === 'night' ? 'dark' : 'light'
    return () => {
      root.style.colorScheme = prev
    }
  }, [theme.name])
  useEffect(() => engineRef.current?.setLayout({ flow }), [flow])
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flushRef.current()
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onHide)
    }
  }, [])

  const close = () => void navigate({ to: '/' })
  const onKey = (key: string, meta = false) => {
    const e = engineRef.current
    if (key === 'ArrowLeft' || key === 'PageUp') void e?.prev()
    else if (key === 'ArrowRight' || key === 'PageDown' || key === ' ') void e?.next()
    else if (key === 'Escape') setPanel(null)
    else if (meta && key.toLowerCase() === 'b') setPanel((p) => (p === 'toc' ? null : 'toc'))
  }
  const onKeyRef = useRef(onKey)
  onKeyRef.current = onKey
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') e.preventDefault()
      onKeyRef.current(e.key, e.metaKey || e.ctrlKey)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [])

  const bookmarks = bm?.bookmarks ?? []
  const marked = !!loc && bookmarks.some((b) => b.locator === loc.cfi)
  const toggleBookmark = async () => {
    if (!loc?.cfi) return
    const existing = bookmarks.find((b) => b.locator === loc.cfi)
    if (existing) {
      await unwrap(api.DELETE('/api/bookmarks/{id}', { params: { path: { id: existing.id } } }))
      showToast(t('reader.bookmarkRemoved'))
    } else {
      await unwrap(
        api.POST('/api/books/{id}/bookmarks', {
          params: { path: { id: bookId } },
          body: { locator: loc.cfi, label: loc.chapter || `${percent(loc.fraction)}%` },
        }),
      )
      showToast(t('reader.bookmarkAdded'))
    }
    void qc.invalidateQueries({ queryKey: keys.bookmarks(bookId) })
  }

  const night = theme.name === 'night'
  const pct = percent(slider ?? loc?.fraction ?? book?.progress?.percent)
  const currentHref = loc?.chapterHref

  return (
    <div
      className={`${s.reader} rd-${theme.name} ${night ? 'dark' : ''} ${immersive ? s.immersive : ''}`}
      data-testid="reader"
    >
      <div className={s.top}>
        <button className="icon-btn" onClick={close} aria-label={t('common.back')}>
          <Icon name="left" size={20} />
        </button>
        <button
          className={`icon-btn ${panel === 'toc' ? 'on' : ''}`}
          onClick={() => setPanel(panel === 'toc' ? null : 'toc')}
          aria-label={t('reader.toc')}
          data-testid="toc-btn"
        >
          <Icon name="toc" size={20} />
        </button>
        <div className={s.title}>{[book?.title, loc?.chapter].filter(Boolean).join(' · ')}</div>
        <button
          className={`icon-btn ${marked ? 'on' : ''}`}
          onClick={() => void toggleBookmark()}
          aria-label={t('reader.addBookmark')}
          aria-pressed={marked}
        >
          <Icon name="bookmark" size={20} />
        </button>
        <button
          className={`icon-btn ${panel === 'settings' ? 'on' : ''}`}
          onClick={() => setPanel(panel === 'settings' ? null : 'settings')}
          aria-label={t('reader.settings')}
          data-testid="aa-btn"
        >
          <Icon name="type" size={20} />
        </button>
        <button
          className="icon-btn"
          onClick={() => setReader({ name: night ? 'paper' : 'night' })}
          aria-label={night ? t('reader.day') : t('reader.night')}
        >
          <Icon name={night ? 'sun' : 'moon'} size={20} />
        </button>
      </div>

      <div className={s.stage}>
        <div ref={hostRef} className={s.view} data-testid="reader-view" />
        {state === 'loading' ? (
          <div className={s.loading}>
            <div className={s.skelCol}>
              {[92, 100, 96, 100, 64, 0, 100, 98, 88].map((w, i) => (
                <i key={i} style={{ width: `${w}%`, opacity: w ? 1 : 0 }} />
              ))}
            </div>
          </div>
        ) : null}
        {state === 'error' || bookError ? (
          <div className={s.error}>
            <h3>{t('reader.openError')}</h3>
            <p>{t('reader.openErrorDesc')}</p>
            <button className="wbtn pri" onClick={close}>
              {t('reader.backToShelf')}
            </button>
          </div>
        ) : null}
        {panel ? <div className={s.scrim} onClick={() => setPanel(null)} /> : null}

        <aside className={`drawer ${panel === 'toc' ? 'on' : ''}`} aria-hidden={panel !== 'toc'}>
          <div className="drawer-h">
            <h4>{book?.title}</h4>
            <small style={{ fontSize: 13, color: 'var(--text-2)' }}>
              {t('reader.readPercent', { percent: pct })}
            </small>
          </div>
          <div className={`segc ${s.tabs}`}>
            {(['toc', 'bookmarks', 'notes'] as const).map((k) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {t(`reader.${k}`)}
              </button>
            ))}
          </div>
          <div className="drawer-body">
            {tab === 'toc'
              ? toc.map((it, i) => {
                  const cur = !!currentHref && it.href === currentHref
                  return (
                    <button
                      key={`${it.href}-${i}`}
                      className={`toc-item d${Math.min(it.depth, 2)} ${cur ? 'cur' : ''}`}
                      onClick={() => {
                        void engineRef.current?.goTo(it.href)
                        setPanel(null)
                      }}
                    >
                      <span>{it.label}</span>
                      {cur ? <small>{t('reader.current')}</small> : null}
                    </button>
                  )
                })
              : null}
            {tab === 'bookmarks' ? (
              bookmarks.length ? (
                bookmarks.map((b) => (
                  <button
                    key={b.id}
                    className="toc-item"
                    onClick={() => {
                      void engineRef.current?.goTo(b.locator)
                      setPanel(null)
                    }}
                  >
                    <span className={s.bm}>
                      <Icon name="bookmark" size={16} />
                      {b.label}
                    </span>
                  </button>
                ))
              ) : (
                <div className={s.empty}>{t('reader.noBookmarks')}</div>
              )
            ) : null}
            {tab === 'notes' ? <div className={s.empty}>{t('reader.notesSoon')}</div> : null}
          </div>
        </aside>

        {panel === 'settings' ? (
          <div className={`pop ${s.popover}`} role="dialog" aria-label={t('reader.settings')}>
            <AppearanceControls />
          </div>
        ) : null}
      </div>

      <div className={s.foot}>
        <span>{loc?.totalPages ? t('reader.page', { page: loc.page }) : '\u00a0'}</span>
        <input
          type="range"
          className="range"
          min={0}
          max={1000}
          value={Math.round((slider ?? loc?.fraction ?? 0) * 1000)}
          style={{ ['--v' as string]: pct }}
          onChange={(e) => setSlider(Number(e.target.value) / 1000)}
          onPointerUp={() => {
            if (slider !== null) void engineRef.current?.goToFraction(slider)
            setSlider(null)
          }}
          onKeyUp={() => {
            if (slider !== null) void engineRef.current?.goToFraction(slider)
            setSlider(null)
          }}
          aria-label="progress"
          data-testid="progress"
        />
        <span>{t('reader.percentLeft', { percent: pct, minutes: loc?.minutesLeftInSection ?? 0 })}</span>
      </div>
    </div>
  )
}
