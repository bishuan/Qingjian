import { urls } from '@qingjian/api'
import {
  buildSpreads,
  defaultMode,
  episodeOf,
  keyAction,
  pageWidthFor,
  percentOf,
  preloadPages,
  spreadIndexOf,
  stepPage,
  tapAction,
  visualOrder,
  type Episode,
  type ReadMode,
} from '@qingjian/comic'
import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../components/Icon'
import { percent } from '../lib/format'
import { bookQuery, pagesQuery, useSaveProgress } from '../lib/queries'
import { useSettings, type ComicBg, type ComicFit } from '../lib/store'
import s from './Comic.module.css'

const routeApi = getRouteApi('/auth/comic/$bookId')

const MODES: { k: ReadMode; icon: string }[] = [
  { k: 'scroll', icon: 'scrollv' },
  { k: 'ltr', icon: 'ltr' },
  { k: 'rtl', icon: 'rtl' },
]
const BGS: { k: ComicBg; color: string }[] = [
  { k: 'black', color: '#0E0F11' },
  { k: 'gray', color: '#2A2B2E' },
  { k: 'white', color: '#F7F7F5' },
]
const FITS: { k: ComicFit; label: string }[] = [
  { k: 'width', label: 'fitWidth' },
  { k: 'screen', label: 'fitScreen' },
  { k: 'original', label: 'fitOriginal' },
]

type Panel = null | 'episodes' | 'settings'

/** Comic reader: 条漫 / 翻页 / 日漫, single or double page (PRD §4.8, DRD §7.7). */
export function ComicPage() {
  const { t } = useTranslation()
  const { bookId } = routeApi.useParams()
  const navigate = useNavigate()
  const { data: book } = useQuery(bookQuery(bookId))
  const { data: layout, error } = useQuery(pagesQuery(bookId))
  const { comic: prefs, comicModes, setComic, setComicMode, deviceId } = useSettings()
  const save = useSaveProgress(bookId)

  const pages = useMemo(() => layout?.pages ?? [], [layout])
  const episodes: Episode[] = useMemo(
    () =>
      (layout?.chapters ?? []).map((c) => ({
        title: c.title,
        start: Number(c.href) || 0,
        pageCount: c.pageCount,
      })),
    [layout],
  )
  const auto = useMemo(
    () => defaultMode({ direction: layout?.direction, lang: book?.lang, pages }),
    [layout, book, pages],
  )
  const mode: ReadMode = comicModes[bookId] ?? auto
  const double = prefs.double && mode !== 'scroll'

  const spreads = useMemo(
    () => buildSpreads(pages.length, { double, pages, chapters: pages.map((p) => p.chapter) }),
    [pages, double],
  )
  const [page, setPage] = useState<number | null>(null)
  const [anim, setAnim] = useState<'' | 'next' | 'prev'>('')
  const [panel, setPanel] = useState<Panel>(null)
  const [guide, setGuide] = useState(false)
  const [order, setOrder] = useState<'asc' | 'desc'>('asc')
  const scrollRef = useRef<HTMLDivElement>(null)

  // Resume from saved progress once.
  useEffect(() => {
    if (page !== null || !book || !layout) return
    const saved = Number(book.progress?.locator)
    setPage(Number.isFinite(saved) && saved >= 0 && saved < layout.pages.length ? saved : 0)
  }, [book, layout, page])
  const cur = page ?? 0
  const ep = episodeOf(episodes, cur)
  const episode = episodes[ep]

  // Tap guide on first open and on every mode switch (1.8s, F-CM-04).
  const showGuide = useCallback(() => {
    setGuide(true)
    window.setTimeout(() => setGuide(false), 1800)
  }, [])
  useEffect(() => {
    if (layout) showGuide()
  }, [layout, mode, showGuide])

  // Save progress (debounced) whenever the page changes.
  const lastSave = useRef(Date.now())
  useEffect(() => {
    if (page === null || !pages.length) return
    const id = window.setTimeout(() => {
      const now = Date.now()
      const secs = Math.min(300, Math.round((now - lastSave.current) / 1000))
      lastSave.current = now
      save.mutate({
        locator: String(page),
        percent: percentOf(page, pages.length),
        chapter: episode?.title ?? '',
        deviceId,
        readSeconds: secs,
      })
    }, 1200)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pages.length])

  // Preload the next five pages.
  const width = pageWidthFor(double ? 470 : 940, window.devicePixelRatio)
  useEffect(() => {
    if (page === null) return
    for (const n of preloadPages(spreads[spreadIndexOf(spreads, page)]?.at(-1) ?? page, pages.length)) {
      const img = new Image()
      img.src = urls.page(bookId, n, width)
    }
  }, [page, spreads, pages.length, bookId, width])

  const go = useCallback(
    (delta: 1 | -1) => {
      if (mode === 'scroll') {
        scrollRef.current?.scrollBy({
          top: delta * scrollRef.current.clientHeight * 0.85,
          behavior: 'smooth',
        })
        return
      }
      const next = stepPage(spreads, cur, delta)
      if (next === cur) return
      setAnim(delta > 0 ? 'next' : 'prev')
      setPage(next)
    },
    [mode, spreads, cur],
  )
  const jump = (n: number) => {
    setAnim('')
    setPage(Math.min(Math.max(n, 0), Math.max(pages.length - 1, 0)))
    if (mode === 'scroll') requestAnimationFrame(() => scrollToPage(n))
  }
  const scrollToPage = (n: number) => {
    const el = scrollRef.current?.querySelector<HTMLElement>(`[data-page="${n}"]`)
    if (el && scrollRef.current) scrollRef.current.scrollTop = el.offsetTop
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return setPanel(null)
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      const a = keyAction(e.key, mode)
      if (!a || a === 'menu') return
      if (mode === 'scroll' && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === ' ')) return // native scrolling
      e.preventDefault()
      go(a === 'next' ? 1 : -1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mode, go])

  // 条漫: track the page at the top of the viewport.
  useEffect(() => {
    if (mode !== 'scroll' || !scrollRef.current) return
    const root = scrollRef.current
    const io = new IntersectionObserver(
      (entries) => {
        const vis = entries
          .filter((e) => e.isIntersecting)
          .map((e) => Number((e.target as HTMLElement).dataset.page))
        if (vis.length) setPage(Math.min(...vis))
      },
      { root, rootMargin: '0px 0px -60% 0px' },
    )
    root.querySelectorAll('[data-page]').forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [mode, ep, pages.length])
  useEffect(() => {
    if (mode === 'scroll' && page !== null) requestAnimationFrame(() => scrollToPage(page))
    // only when switching into scroll mode or episode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, ep])

  const setMode = (m: ReadMode) => {
    setComicMode(bookId, m)
    setAnim('')
  }
  const onStageClick = (e: MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    const a = tapAction(e.clientX - r.left, r.width, mode)
    if (a === 'next') go(1)
    else if (a === 'prev') go(-1)
    else setPanel(null)
  }

  const spread = spreads[spreadIndexOf(spreads, cur)] ?? [cur]
  const shown = visualOrder(spread, mode)
  const nums = [...spread].sort((a, b) => a - b).map((n) => n + 1)
  const label = episode?.title || t('comic.episodeLabel', { n: ep + 1 })
  const fitClass = prefs.fit === 'width' ? s.fitWidth : prefs.fit === 'original' ? s.fitOriginal : s.fitScreen
  const thumbsFrom = Math.max(0, Math.min(cur - 3, pages.length - 7))
  const thumbs = pages.slice(thumbsFrom, thumbsFrom + 7)
  const epPages = episode ? pages.slice(episode.start, episode.start + episode.pageCount) : pages
  const nextEp = episodes[ep + 1]
  const epList =
    order === 'asc'
      ? episodes.map((e, i) => [e, i] as const)
      : episodes.map((e, i) => [e, i] as const).reverse()

  return (
    <div className={`${s.comic} cmbg-${prefs.bg}`} data-testid="comic" data-mode={mode}>
      <div className={s.top}>
        <button className="icon-btn" onClick={() => void navigate({ to: '/' })} aria-label={t('common.back')}>
          <Icon name="left" size={20} />
        </button>
        <button
          className={`icon-btn ${panel === 'episodes' ? 'on' : ''}`}
          onClick={() => setPanel(panel === 'episodes' ? null : 'episodes')}
          aria-label={t('comic.episodes')}
        >
          <Icon name="list" size={20} />
        </button>
        <div className={s.title}>
          <b>{book?.title}</b>
          {label}
        </div>
        <div className={`segc ${s.mode}`} role="tablist" aria-label={t('comic.mode')}>
          {MODES.map(({ k, icon }) => (
            <button
              key={k}
              className={mode === k ? 'on' : ''}
              onClick={() => setMode(k)}
              role="tab"
              aria-selected={mode === k}
              data-mode={k}
            >
              <Icon name={icon} size={18} />
              {t(`comic.modes.${k}`)}
            </button>
          ))}
        </div>
        <button
          className="icon-btn"
          disabled={mode === 'scroll'}
          onClick={() => setComic({ double: !prefs.double })}
          aria-label={prefs.double ? t('comic.single') : t('comic.double')}
          title={prefs.double ? t('comic.double') : t('comic.single')}
          data-testid="double-btn"
        >
          <Icon name={double ? 'spread' : 'single'} size={20} />
        </button>
        <span className={s.vsep} />
        <button
          className={`icon-btn ${panel === 'settings' ? 'on' : ''}`}
          onClick={() => setPanel(panel === 'settings' ? null : 'settings')}
          aria-label={t('comic.settings')}
        >
          <Icon name="settings" size={20} />
        </button>
      </div>

      {mode === 'scroll' ? (
        <div className={s.scroll} ref={scrollRef} onClick={() => setPanel(null)}>
          <div className={s.col}>
            {epPages.map((p) => (
              <div
                key={p.index}
                className={s.page}
                data-page={p.index}
                style={{ aspectRatio: p.width && p.height ? `${p.width} / ${p.height}` : undefined }}
              >
                <img
                  src={urls.page(bookId, p.index, pageWidthFor(680, window.devicePixelRatio))}
                  alt=""
                  loading="lazy"
                  decoding="async"
                />
              </div>
            ))}
            <div className={s.end}>
              <small>{label}</small>
              <b>{t('comic.episodeEnd')}</b>
              {nextEp ? (
                <button className="wbtn pri" onClick={() => jump(nextEp.start)}>
                  {t('comic.nextEpisode', { title: nextEp.title || t('comic.episodeLabel', { n: ep + 2 }) })}
                  <Icon name="right" size={18} />
                </button>
              ) : (
                <small>{t('comic.lastEpisode')}</small>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div
          className={`${s.stage} ${fitClass} ${prefs.fit !== 'screen' ? s.scrollable : ''}`}
          onClick={onStageClick}
          data-testid="comic-stage"
        >
          <div
            key={`${spread.join('-')}-${mode}`}
            className={`${s.spread} ${anim === 'next' ? s.inNext : anim === 'prev' ? s.inPrev : ''}`}
            style={{ ['--n' as string]: shown.length }}
          >
            {shown.map((n) => (
              <div key={n} className={s.page} data-page={n}>
                <img src={urls.page(bookId, n, width)} alt={`${n + 1}`} decoding="async" />
              </div>
            ))}
          </div>
        </div>
      )}

      {layout ? (
        <div
          className={`${s.guide} ${mode === 'scroll' ? s.v : ''} ${guide ? s.on : ''}`}
          style={{ top: 56, bottom: 72 }}
          aria-hidden="true"
          data-testid="guide"
          data-visible={guide}
        >
          {mode === 'scroll' ? (
            <div className={s.c}>
              <b>{t('comic.modes.scroll')}</b>
              {t('comic.scrollHint')}
            </div>
          ) : (
            <>
              <div>
                <b>{mode === 'rtl' ? t('comic.guideNext') : t('comic.guidePrev')}</b>
              </div>
              <div className={s.c}>
                <b>{t('comic.guideMenu')}</b>
                {t(`comic.modeDesc.${mode}`)}
              </div>
              <div>
                <b>{mode === 'rtl' ? t('comic.guidePrev') : t('comic.guideNext')}</b>
              </div>
            </>
          )}
        </div>
      ) : null}

      {error ? (
        <div className={s.state}>
          <p>{t('reader.openError')}</p>
          <button className="wbtn pri" onClick={() => void navigate({ to: '/' })}>
            {t('reader.backToShelf')}
          </button>
        </div>
      ) : null}

      <div className={s.foot}>
        {mode === 'scroll' ? (
          <>
            <span>
              {label} · {t('reader.readPercent', { percent: percent(percentOf(cur, pages.length)) })}
            </span>
            <div className="bar">
              <i style={{ width: `${percent(percentOf(cur, pages.length))}%` }} />
            </div>
            <span>{t('comic.scrollHint')}</span>
          </>
        ) : (
          <>
            <button
              className={s.arr}
              onClick={() => go(mode === 'rtl' ? 1 : -1)}
              aria-label="left"
              data-testid="arrow-left"
            >
              <Icon name="left" size={20} />
            </button>
            <div className={`${s.thumbs} ${mode === 'rtl' ? s.rtl : ''}`}>
              {thumbs.map((p) => (
                <button
                  key={p.index}
                  className={`${s.thumb} ${spread.includes(p.index) ? s.on : ''}`}
                  style={{ backgroundImage: `url(${urls.page(bookId, p.index, 360)})` }}
                  onClick={() => jump(p.index)}
                  aria-label={`${p.index + 1}`}
                />
              ))}
            </div>
            {/* 日漫: the slider runs right-to-left (last page on the left, DRD §7.7.4) */}
            <input
              type="range"
              className={`range ${s.slider} ${mode === 'rtl' ? s.rtl : ''}`}
              min={0}
              max={Math.max(pages.length - 1, 0)}
              value={cur}
              style={{ ['--v' as string]: pages.length > 1 ? (cur / (pages.length - 1)) * 100 : 100 }}
              onChange={(e) => jump(Number(e.target.value))}
              aria-label="page"
            />
            <span className={s.no} data-testid="page-no">
              {t('comic.pages', { pages: nums.join('–'), total: pages.length })}
            </span>
            <button
              className={s.arr}
              onClick={() => go(mode === 'rtl' ? -1 : 1)}
              aria-label="right"
              data-testid="arrow-right"
            >
              <Icon name="right" size={20} />
            </button>
          </>
        )}
      </div>

      {panel ? <div className={s.scrim} style={{ top: 56 }} onClick={() => setPanel(null)} /> : null}
      <aside
        className={`drawer ${s.epDrawer} ${panel === 'episodes' ? 'on' : ''}`}
        aria-hidden={panel !== 'episodes'}
      >
        <div className="drawer-h">
          <h4>{t('comic.episodes')}</h4>
          <div className="segc" style={{ width: 120, height: 32 }}>
            {(['asc', 'desc'] as const).map((o) => (
              <button key={o} className={order === o ? 'on' : ''} onClick={() => setOrder(o)}>
                {t(`comic.order.${o}`)}
              </button>
            ))}
          </div>
        </div>
        <div className={`drawer-body ${s.drawerBody}`}>
          {epList.map(([e, i]) => {
            const isCur = i === ep
            const isRead = i < ep
            return (
              <button
                key={i}
                className={`${s.ep} ${isCur ? s.cur : ''} ${isRead ? s.read : ''}`}
                onClick={() => {
                  jump(e.start)
                  setPanel(null)
                }}
              >
                <span
                  className={s.th}
                  style={{ backgroundImage: `url(${urls.page(bookId, e.start, 360)})` }}
                />
                <span className={s.et}>
                  <b>{e.title || t('comic.episodeLabel', { n: i + 1 })}</b>
                  <small>{t('comic.pagesCount', { count: e.pageCount })}</small>
                </span>
                <span className={s.es}>{isCur ? t('comic.epCurrent') : isRead ? t('comic.epRead') : ''}</span>
              </button>
            )
          })}
        </div>
      </aside>

      {panel === 'settings' ? (
        <div className={`pop ${s.popover}`} role="dialog" aria-label={t('comic.settings')}>
          <div className="set-label" style={{ marginTop: 0 }}>
            {t('comic.mode')}
          </div>
          <div className={s.modecards}>
            {MODES.map(({ k, icon }) => (
              <button key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>
                <Icon name={icon} size={28} />
                <b>{t(`comic.modes.${k}`)}</b>
                <small>{t(`comic.modeDesc.${k}`)}</small>
              </button>
            ))}
          </div>
          <div className="set-label">{t('comic.layout')}</div>
          <div className="segc">
            {([false, true] as const).map((d) => (
              <button
                key={String(d)}
                className={prefs.double === d ? 'on' : ''}
                onClick={() => setComic({ double: d })}
              >
                {d ? t('comic.double') : t('comic.single')}
              </button>
            ))}
          </div>
          <div className="set-label">{t('comic.fit')}</div>
          <div className="segc">
            {FITS.map((f) => (
              <button
                key={f.k}
                className={prefs.fit === f.k ? 'on' : ''}
                onClick={() => setComic({ fit: f.k })}
              >
                {t(`comic.${f.label}`)}
              </button>
            ))}
          </div>
          <div className="set-label">{t('comic.background')}</div>
          <div className="themes">
            {BGS.map((b) => (
              <div key={b.k}>
                <button
                  className={`theme-dot ${prefs.bg === b.k ? 'on' : ''}`}
                  style={{ background: b.color }}
                  onClick={() => setComic({ bg: b.k })}
                  aria-label={t(`comic.bg.${b.k}`)}
                />
                <small>{t(`comic.bg.${b.k}`)}</small>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
