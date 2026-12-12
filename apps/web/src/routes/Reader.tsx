import { urls, type Annotation, type HighlightColor } from '@qingjian/api'
import { groupByChapter, marksOf } from '@qingjian/core'
import {
  Reader,
  type Location,
  type Rect,
  type Spread,
  type TextSelection,
  type TOCItem,
  type Zoom,
} from '@qingjian/reader'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import type { TFunction } from 'i18next'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AiPanel, type AiTarget } from '../components/ai/AiPanel'
import { AppearanceControls, ThemeControls } from '../components/AppearanceControls'
import { Icon } from '../components/Icon'
import { ListenBar } from '../components/listen/ListenBar'
import { IdeaCard } from '../components/notes/IdeaCard'
import { NoteCard } from '../components/notes/NoteCard'
import { IdeaComposer, NoteEditor } from '../components/notes/NoteEditor'
import { SelectionBar } from '../components/notes/SelectionBar'
import { api, putCover, unwrap } from '../lib/api'
import { percent, readerTitle } from '../lib/format'
import { bookQuery, isOwnProgress, keys, useBookmarks, useSaveProgress } from '../lib/queries'
import {
  HIGHLIGHT_HEX,
  annotationInput,
  copyText,
  useBookAnnotations,
  useDeleteAnnotation,
  useIdeas,
  useSaveAnnotation,
  useSaveIdea,
  useUpdateAnnotation,
} from '../lib/notes'
import { startListening, stopListening, useListen, type ListenNotice } from '../lib/listen/session'
import { useSettings, useUI } from '../lib/store'
import s from './Reader.module.css'

const routeApi = getRouteApi('/auth/read/$bookId')

type Panel = null | 'toc' | 'settings'

/** The popover over the text: writing a note or an idea. */
type Editor =
  | { mode: 'note'; quote: string; rect: Rect | null; sel?: TextSelection; note?: Annotation }
  | { mode: 'idea'; quote: string; rect: Rect | null; source: IdeaSource }

interface IdeaSource {
  locator: string
  chapter: string
  quote: string
}

/** Margin notes need this much room right of the 680 text column (DRD §7.3.4: 200 wide). */
const MARGIN = { width: 200, gap: 28, height: 92 }
const COLUMN = 680

/** Novel / professional-book reader (PRD §4.3, DRD §7.3). */
export function ReaderPage() {
  const { t } = useTranslation()
  const { bookId } = routeApi.useParams()
  const { at, ai: aiParam, listen: listenParam } = routeApi.useSearch()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { data: book, error: bookError } = useQuery(bookQuery(bookId))
  const { reader: theme, flow, setReader, deviceId, pdf: pdfView, setPDF } = useSettings()
  const showToast = useUI((u) => u.showToast)
  const save = useSaveProgress(bookId)
  const { data: bm } = useBookmarks(bookId)

  const hostRef = useRef<HTMLDivElement>(null)
  const engineRef = useRef<Reader | null>(null)
  const [loc, setLoc] = useState<Location | null>(null)
  const [toc, setToc] = useState<TOCItem[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  /** Fixed-layout book (PDF): real pages, zoom instead of font settings. */
  const [fixed, setFixed] = useState(false)
  const [panel, setPanel] = useState<Panel>(null)
  const [tab, setTab] = useState<'toc' | 'bookmarks' | 'notes'>('toc')
  const [immersive, setImmersive] = useState(false)
  const [slider, setSlider] = useState<number | null>(null)

  // Highlights, notes and ideas (PRD §4.6–4.7).
  const { data: notesData } = useBookAnnotations(bookId)
  const notes = useMemo(() => notesData?.annotations ?? [], [notesData])
  const { data: ideasData } = useIdeas()
  const bookIdeas = useMemo(
    () => (ideasData?.ideas ?? []).filter((i) => i.bookId === bookId),
    [ideasData, bookId],
  )
  const saveNote = useSaveAnnotation(bookId, book?.title)
  const updateNote = useUpdateAnnotation()
  const deleteNote = useDeleteAnnotation()
  const saveIdea = useSaveIdea()
  const [sel, setSel] = useState<TextSelection | null>(null)
  const [picked, setPicked] = useState<{ note: Annotation; rect: Rect } | null>(null)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [side, setSide] = useState<null | 'notes' | 'ideas'>(null)
  // AI 助读 (PRD §4.4): open on a selection, a highlight or the chapter on screen.
  const [ai, setAi] = useState<AiTarget | null>(null)
  const aiSeq = useRef(0)
  const [margins, setMargins] = useState<{ note: Annotation; top: number }[]>([])
  const notesRef = useRef(notes)
  notesRef.current = notes

  // Another device moved the position (技术方案 §8.3): the live update
  // refetches the book; offer the jump, never move the page by itself.
  const seenProgress = useRef(0)
  const [remote, setRemote] = useState<{ locator: string; percent: number; chapter: string } | null>(null)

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

  const remoteAt = book?.progress?.updatedAt ?? 0
  useEffect(() => {
    const p = book?.progress
    if (!p || state !== 'ready') return
    if (!seenProgress.current) {
      seenProgress.current = p.updatedAt
      return
    }
    if (p.updatedAt <= seenProgress.current) return
    seenProgress.current = p.updatedAt
    const here = engineRef.current?.location?.cfi ?? null
    if (isOwnProgress(bookId, p.locator) || p.locator === here) return
    setRemote({ locator: p.locator, percent: p.percent, chapter: p.chapter })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remoteAt, state])

  // Open the book once its metadata is known.
  useEffect(() => {
    if (!book || !hostRef.current) return
    const engine = new Reader(hostRef.current, {
      theme: useSettings.getState().reader,
      flow: useSettings.getState().flow,
      maxInlineSize: 680,
    })
    engineRef.current = engine
    const { zoom, spread } = useSettings.getState().pdf
    engine.setZoom(zoom)
    void engine.setSpread(spread)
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
    engine.on('key', ({ key, metaKey, ctrlKey, shiftKey }) =>
      onKeyRef.current(key, metaKey || ctrlKey, shiftKey),
    )
    engine.on('select', (x) => {
      setSel(x)
      if (x) setPicked(null)
    })
    engine.on('mark', ({ cfi, rect }) => {
      const note = notesRef.current.find((n) => n.locator === cfi)
      if (note) {
        setSel(null)
        setPicked({ note, rect })
      }
    })
    const jumpTo = at || null
    engine
      .open(urls.file(book.id), { lastLocation: jumpTo ?? book.progress?.locator, format: book.format })
      .then(() => {
        if (cancelled) return
        setToc(engine.toc)
        setFixed(engine.fixedLayout)
        setState('ready')
        if (jumpTo) {
          // F-NT-04: back at the passage, blinking; the URL forgets the jump.
          void engine.flash(jumpTo)
          void navigate({ to: '/read/$bookId', params: { bookId: book.id }, search: {}, replace: true })
        }
        if (book.format === 'pdf' && !book.hasCover) void uploadCover(book.id, engine, qc)
      })
      .catch((e: unknown) => {
        console.error(e)
        if (!cancelled) setState('error')
      })
    return () => {
      cancelled = true
      stopListening()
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
  // Draw the book's highlights (and redraw when they change).
  useEffect(() => {
    if (state === 'ready') engineRef.current?.setHighlights(marksOf(notes, HIGHLIGHT_HEX))
  }, [notes, state])
  // Margin notes beside the passages on screen, top-aligned, never overlapping.
  const stageRef = useRef<HTMLDivElement>(null)
  const layoutMargins = useCallback(() => {
    const engine = engineRef.current
    const stage = stageRef.current
    const withText = notesRef.current.filter((n) => n.kind !== 'highlight' && n.body)
    if (
      !engine ||
      !stage ||
      !withText.length ||
      stage.clientWidth < COLUMN + 2 * (MARGIN.width + MARGIN.gap)
    ) {
      setMargins((m) => (m.length ? [] : m))
      return
    }
    const rects = engine.rectsOf(withText.map((n) => n.locator))
    const out: { note: Annotation; top: number }[] = []
    let next = 0
    for (const { cfi, rect } of rects.sort((a, b) => a.rect.y - b.rect.y)) {
      const note = withText.find((n) => n.locator === cfi)
      if (!note) continue
      const top = Math.max(rect.y, next)
      if (top + MARGIN.height > stage.clientHeight) break
      out.push({ note, top })
      next = top + MARGIN.height + 8
    }
    setMargins(out)
  }, [])
  useEffect(() => {
    if (state !== 'ready') return
    // after foliate has laid out the new page / the changed highlights
    const id = requestAnimationFrame(() => requestAnimationFrame(layoutMargins))
    return () => cancelAnimationFrame(id)
  }, [state, loc, notes, side, layoutMargins])
  useEffect(() => {
    const onResize = () => layoutMargins()
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [layoutMargins])
  // A page turn or a new selection makes the toolbar for the old one stale.
  useEffect(() => setPicked(null), [loc?.cfi])
  useEffect(() => engineRef.current?.setZoom(pdfView.zoom), [pdfView.zoom])
  useEffect(() => void engineRef.current?.setSpread(pdfView.spread), [pdfView.spread])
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
  const onKey = (key: string, meta = false, shift = false) => {
    const e = engineRef.current
    if (meta && shift && key.toLowerCase() === 'n') quickIdea()
    else if (meta && !shift && key.toLowerCase() === 'j') toggleAi()
    else if (key === 'Escape' && (editor || sel || picked)) {
      setEditor(null)
      setPicked(null)
      if (!editor) e?.clearSelection()
    } else if (key === 'ArrowLeft' || key === 'PageUp') void e?.prev()
    else if (key === 'ArrowRight' || key === 'PageDown' || key === ' ') void e?.next()
    else if (key === 'Escape' && ai && !panel) setAi(null)
    else if (key === 'Escape') setPanel(null)
    else if (meta && key.toLowerCase() === 'b') setPanel((p) => (p === 'toc' ? null : 'toc'))
    else if (e?.fixedLayout && (key === '+' || key === '=')) zoomBy(1.25)
    else if (e?.fixedLayout && key === '-') zoomBy(0.8)
    else if (e?.fixedLayout && key === '0') setPDF({ zoom: 'fit-page' })
  }
  const zoomBy = (factor: number) => {
    const e = engineRef.current
    if (!e) return
    e.zoomBy(factor)
    setPDF({ zoom: e.zoom })
  }
  const onKeyRef = useRef(onKey)
  onKeyRef.current = onKey
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const k = e.key.toLowerCase()
      if ((e.metaKey || e.ctrlKey) && (k === 'b' || k === 'j' || (e.shiftKey && k === 'n')))
        e.preventDefault()
      onKeyRef.current(e.key, e.metaKey || e.ctrlKey, e.shiftKey)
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

  // ---- selection toolbar actions (F-RD-04) ----
  const done = (msg: string) => {
    engineRef.current?.clearSelection()
    setSel(null)
    setPicked(null)
    showToast(msg)
  }
  const failed = () => showToast(t('notes.saveFailed'))
  const highlight = (color: HighlightColor) => {
    if (picked) {
      updateNote.mutate({ id: picked.note.id, color }, { onError: failed })
      setPicked(null)
      return
    }
    if (!sel) return
    saveNote.mutate(
      annotationInput({
        locator: sel.cfi,
        quote: sel.text,
        chapter: sel.chapter,
        position: sel.fraction,
        color,
      }),
      { onError: failed },
    )
    done(t('notes.highlighted'))
  }
  const writeNote = () => {
    if (picked) setEditor({ mode: 'note', quote: picked.note.quote, rect: picked.rect, note: picked.note })
    else if (sel) setEditor({ mode: 'note', quote: sel.text, rect: sel.rect, sel })
  }
  const ideaSource = (): IdeaSource => ({
    locator: sel?.cfi ?? picked?.note.locator ?? loc?.cfi ?? '',
    chapter: sel?.chapter ?? picked?.note.chapter ?? loc?.chapter ?? '',
    quote: sel?.text ?? picked?.note.quote ?? '',
  })
  const quickIdea = () => {
    const source = ideaSource()
    setEditor({ mode: 'idea', quote: source.quote, rect: sel?.rect ?? picked?.rect ?? null, source })
  }
  const copy = () => {
    const text = sel?.text ?? picked?.note.quote ?? ''
    void copyText(text).then(() => done(t('notes.copied')))
  }
  const removeMarked = () => {
    if (!picked) return
    deleteNote.mutate(picked.note.id, { onError: failed })
    done(t('notes.deleted'))
  }
  const saveEditor = (body: string, tags: string[] = []) => {
    if (!editor) return
    if (editor.mode === 'idea') {
      const src = editor.source
      saveIdea.mutate(
        { body, bookId, locator: src.locator, chapter: src.chapter, quote: src.quote },
        { onError: failed },
      )
      setEditor(null)
      done(t('ideas.saved'))
      return
    }
    if (editor.note) {
      updateNote.mutate({ id: editor.note.id, body, tags }, { onError: failed })
    } else if (editor.sel) {
      const x = editor.sel
      saveNote.mutate(
        annotationInput({
          locator: x.cfi,
          quote: x.text,
          chapter: x.chapter,
          position: x.fraction,
          body,
          tags,
          kind: body ? 'note' : 'highlight',
        }),
        { onError: failed },
      )
    }
    setEditor(null)
    done(t(body ? 'notes.saved' : 'notes.highlighted'))
  }
  // ---- AI 助读 ----
  /** Opens the panel on the selection, the clicked highlight, or the chapter on screen. */
  const openAi = (autoRun?: AiTarget['autoRun']) => {
    const quote = sel?.text ?? picked?.note.quote ?? ''
    setAi({
      id: ++aiSeq.current,
      quote,
      chapter: sel?.chapter ?? picked?.note.chapter ?? loc?.chapter ?? '',
      locator: sel?.cfi ?? picked?.note.locator ?? loc?.cfi ?? '',
      position: sel?.fraction ?? picked?.note.position ?? loc?.fraction ?? 0,
      autoRun,
    })
    setSide(null)
    setPanel(null)
    if (sel || picked) {
      // The passage stays quoted in the panel; the toolbar goes away.
      setSel(null)
      setPicked(null)
      engineRef.current?.clearSelection()
    }
  }
  const toggleAi = () => {
    if (ai && !sel && !picked) setAi(null)
    else openAi()
  }
  const aiNote = (answer: string) => {
    if (!ai?.locator) return
    saveNote.mutate(
      annotationInput({
        kind: 'ai',
        locator: ai.locator,
        quote: ai.quote.slice(0, 8000),
        chapter: ai.chapter,
        position: ai.position,
        body: answer.slice(0, 20000),
      }),
      { onSuccess: () => showToast(t('ai.savedNote')), onError: failed },
    )
  }
  const aiIdea = (answer: string) =>
    saveIdea.mutate(
      {
        body: answer.slice(0, 4000),
        bookId,
        locator: ai?.locator ?? '',
        chapter: ai?.chapter ?? '',
        quote: ai?.quote.slice(0, 8000) ?? '',
      },
      { onSuccess: () => showToast(t('ideas.saved')), onError: failed },
    )
  // 让 AI 带读本章 from the shelf: ?ai=guide opens the panel on the chapter once the book shows.
  const guided = useRef(false)
  useEffect(() => {
    if (aiParam !== 'guide' || state !== 'ready' || !loc || guided.current) return
    guided.current = true
    openAi('guide')
    void navigate({ to: '/read/$bookId', params: { bookId }, search: {}, replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiParam, state, loc])

  // ---- 听书 (PRD §4.5) ----
  const listening = useListen((x) => x.bookId === bookId && x.status !== 'idle')
  const listenNotice = useListen((x) => x.notice)
  const startListen = () => {
    const engine = engineRef.current
    if (!engine || state !== 'ready') return
    if (engine.fixedLayout) return showToast(t('tts.web.pdf'))
    const prefs = useSettings.getState().tts
    const from = sel?.cfi ?? picked?.note.locator ?? null
    if (sel || picked) {
      setSel(null)
      setPicked(null)
      engine.clearSelection()
    }
    void startListening(engine, {
      bookId,
      lang: engine.metadata.language || 'zh',
      engine: prefs.engine,
      voiceURI: prefs.voiceURI,
      speed: prefs.speed,
      from,
      // The position heard is this device's own save, not another device's (no 跳转 offer).
      onProgress: (p) => {
        ownSaves.current.add(p.locator)
        save.mutate({ ...p, deviceId, readSeconds: 0 })
      },
    })
  }
  const toggleListen = () => (listening ? stopListening() : startListen())
  useEffect(() => {
    if (listenNotice) showToast(noticeText(listenNotice, t))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listenNotice?.seq])
  // 听书 from the shelf: ?listen=1 starts once the book shows.
  const listened = useRef(false)
  useEffect(() => {
    if (!listenParam || state !== 'ready' || !loc || listened.current) return
    listened.current = true
    startListen()
    void navigate({ to: '/read/$bookId', params: { bookId }, search: {}, replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listenParam, state, loc])

  const openNote = (n: Annotation) => {
    setPanel(null)
    void engineRef.current?.flash(n.locator)
  }
  const hostOffset = { x: hostRef.current?.offsetLeft ?? 0, y: hostRef.current?.offsetTop ?? 0 }
  const shift = (r: Rect): Rect => ({ ...r, x: r.x + hostOffset.x, y: r.y + hostOffset.y })
  const bounds = { width: stageRef.current?.clientWidth ?? 0, height: stageRef.current?.clientHeight ?? 0 }
  const popoverAt = (r: Rect | null) => {
    const w = 360
    const h = 330
    if (!r) return { left: Math.max(8, (bounds.width - w) / 2), top: 16 }
    const rr = shift(r)
    const left = Math.max(8, Math.min(rr.x + rr.width / 2 - w / 2, bounds.width - w - 8))
    const below = rr.y + rr.height + 12
    const top = below + h < bounds.height ? below : Math.max(8, rr.y - h - 12)
    return { left, top }
  }

  const night = theme.name === 'night'
  const pct = percent(slider ?? loc?.fraction ?? book?.progress?.percent)
  const currentHref = loc?.chapterHref

  return (
    <div
      className={`${s.reader} rd-${theme.name} ${night ? 'dark' : 'light'} ${immersive ? s.immersive : ''} ${fixed ? s.fixed : ''}`}
      data-testid="reader"
      data-state={state}
    >
      <div className={s.col}>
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
          <div className={s.title}>{readerTitle(book?.title, loc?.chapter)}</div>
          <button
            className={`icon-btn ${marked ? 'on' : ''}`}
            onClick={() => void toggleBookmark()}
            aria-label={t('reader.addBookmark')}
            aria-pressed={marked}
          >
            <Icon name="bookmark" size={20} />
          </button>
          <button
            className={`icon-btn ${listening ? 'on' : ''}`}
            onClick={toggleListen}
            aria-label={listening ? t('tts.close') : t('tts.listen')}
            aria-pressed={listening}
            title={listening ? t('tts.close') : t('tts.listen')}
            disabled={fixed}
            data-testid="listen-btn"
          >
            <Icon name="headphones" size={20} />
          </button>
          <button
            className={`icon-btn ${ai ? 'on' : ''}`}
            onClick={toggleAi}
            aria-label={t('ai.title')}
            aria-pressed={!!ai}
            title={`${t('ai.title')} (${t('ai.shortcut')})`}
            data-testid="ai-btn"
          >
            <Icon name="sparkles" size={20} />
          </button>
          <button
            className={`icon-btn ${side ? 'on' : ''}`}
            onClick={() => {
              setSide(side ? null : 'notes')
              setAi(null)
            }}
            aria-label={t('notes.panel')}
            aria-pressed={!!side}
            title={t('notes.panel')}
            data-testid="notes-panel-btn"
          >
            <Icon name="note" size={20} />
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

        <div className={s.stage} ref={stageRef}>
          <div ref={hostRef} className={s.view} data-testid="reader-view" />
          {margins.map(({ note, top }) => (
            <button
              key={note.id}
              className={s.margin}
              style={{ top, left: `calc(50% + ${COLUMN / 2 + MARGIN.gap}px)`, width: MARGIN.width }}
              onClick={() => setEditor({ mode: 'note', quote: note.quote, rect: null, note })}
              data-testid="margin-note"
            >
              <b>{note.kind === 'ai' ? t('notes.filters.ai') : t('notes.myNote')}</b>
              <span>{note.body}</span>
            </button>
          ))}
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
              {tab === 'toc' && state === 'ready' && !toc.length ? (
                <div className={s.empty}>{t('reader.noToc')}</div>
              ) : null}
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
              {tab === 'notes' ? (
                notes.length ? (
                  <div className={s.tocNotes} data-testid="toc-notes">
                    {groupByChapter(notes).map((g, i) => (
                      <section key={`${g.chapter}-${i}`}>
                        <div className="set-label">{g.chapter || t('notes.noChapter')}</div>
                        {g.items.map((n) => (
                          <NoteCard
                            key={n.id}
                            note={n}
                            showBook={false}
                            showSource={false}
                            compact
                            onOpen={() => openNote(n)}
                          />
                        ))}
                      </section>
                    ))}
                  </div>
                ) : (
                  <div className={s.empty}>{t('reader.notesEmpty')}</div>
                )
              ) : null}
            </div>
          </aside>

          {panel === 'settings' ? (
            <div className={`pop ${s.popover}`} role="dialog" aria-label={t('reader.settings')}>
              {fixed ? (
                <PDFControls
                  zoom={pdfView.zoom}
                  spread={pdfView.spread}
                  onZoom={(zoom) => setPDF({ zoom })}
                  onZoomBy={zoomBy}
                  onSpread={(spread) => setPDF({ spread })}
                />
              ) : (
                <AppearanceControls />
              )}
            </div>
          ) : null}

          {(sel || picked) && !editor && state === 'ready' ? (
            <SelectionBar
              rect={shift((sel ?? picked)!.rect)}
              bounds={bounds}
              night={night}
              color={picked?.note.color}
              onHighlight={highlight}
              onNote={writeNote}
              onIdea={quickIdea}
              onCopy={copy}
              onDelete={picked ? removeMarked : undefined}
              onAsk={() => openAi()}
              onListen={fixed ? undefined : startListen}
            />
          ) : null}
          {editor ? (
            <div
              className={`pop ${s.editorPop}`}
              style={popoverAt(editor.rect)}
              role="dialog"
              aria-label={t(editor.mode === 'note' ? 'notes.writeTitle' : 'ideas.quick')}
            >
              {editor.mode === 'note' ? (
                <NoteEditor
                  key={editor.note?.id ?? editor.sel?.cfi}
                  quote={editor.quote}
                  initialBody={editor.note?.body}
                  initialTags={editor.note?.tags}
                  editing={!!editor.note}
                  onSave={saveEditor}
                  onCancel={() => setEditor(null)}
                />
              ) : (
                <IdeaComposer
                  quote={editor.quote}
                  source={book?.title}
                  onSave={(body) => saveEditor(body)}
                  onCancel={() => setEditor(null)}
                />
              )}
            </div>
          ) : null}
        </div>

        {listening ? (
          <ListenBar
            lang={engineRef.current?.metadata.language || 'zh'}
            book={
              book
                ? {
                    title: book.title,
                    author: book.authors[0],
                    cover: book.hasCover ? new URL(urls.cover(book.id), window.location.href).href : null,
                  }
                : undefined
            }
            onClose={stopListening}
          />
        ) : null}
        <div className={s.foot} style={listening ? { display: 'none' } : undefined}>
          <span data-testid="page-label">
            {!loc?.totalPages
              ? '\u00a0'
              : fixed
                ? t('reader.pageOf', { page: loc.page, total: loc.totalPages })
                : t('reader.page', { page: loc.page })}
          </span>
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
          <span data-testid="percent">
            {fixed
              ? `${pct}%`
              : t('reader.percentLeft', { percent: pct, minutes: loc?.minutesLeftInSection ?? 0 })}
          </span>
        </div>
      </div>

      {ai ? (
        <AiPanel
          key={ai.id}
          target={ai}
          bookTitle={book?.title ?? ''}
          chapterText={() => engineRef.current?.sectionText() ?? ''}
          onSaveNote={aiNote}
          onSaveIdea={aiIdea}
          onCopy={(text) => void copyText(text).then(() => showToast(t('notes.copied')))}
          onClose={() => setAi(null)}
          onOpenSettings={() => void navigate({ to: '/settings', search: { tab: 'ai' } })}
        />
      ) : side ? (
        <aside className={s.side} aria-label={t('notes.panel')} data-testid="notes-panel">
          <div className={s.sideHead}>
            <div className="segc">
              {(['notes', 'ideas'] as const).map((k) => (
                <button
                  key={k}
                  className={side === k ? 'on' : ''}
                  onClick={() => setSide(k)}
                  data-testid={`side-tab-${k}`}
                >
                  {t(`nav.${k}`)}
                  <em className={s.count}>{k === 'notes' ? notes.length : bookIdeas.length}</em>
                </button>
              ))}
            </div>
            <button className="icon-btn" onClick={() => setSide(null)} aria-label={t('common.close')}>
              <Icon name="x" size={18} />
            </button>
          </div>
          <div className={s.sideBody}>
            {side === 'notes' ? (
              <>
                {fixed ? <p className={s.hint}>{t('notes.pdfNoMarks')}</p> : null}
                {notes.length ? (
                  groupByChapter(notes).map((g, i) => (
                    <section key={`${g.chapter}-${i}`} className={s.sideGroup}>
                      <div className="set-label">{g.chapter || t('notes.noChapter')}</div>
                      {g.items.map((n) => (
                        <NoteCard
                          key={n.id}
                          note={n}
                          showBook={false}
                          showSource={false}
                          compact
                          onOpen={() => openNote(n)}
                          onEdit={() => setEditor({ mode: 'note', quote: n.quote, rect: null, note: n })}
                          onDelete={() =>
                            deleteNote.mutate(n.id, { onSuccess: () => showToast(t('notes.deleted')) })
                          }
                        />
                      ))}
                    </section>
                  ))
                ) : (
                  <p className={s.hint}>{t('notes.bookEmpty')}</p>
                )}
              </>
            ) : (
              <>
                <SideIdea
                  onSave={(body) =>
                    saveIdea.mutate(
                      { body, bookId, locator: loc?.cfi ?? '', chapter: loc?.chapter ?? '' },
                      { onSuccess: () => showToast(t('ideas.saved')), onError: failed },
                    )
                  }
                />
                {bookIdeas.map((i) => (
                  <IdeaCard
                    key={i.id}
                    idea={i}
                    onSource={i.locator ? () => void engineRef.current?.flash(i.locator!) : undefined}
                  />
                ))}
              </>
            )}
          </div>
        </aside>
      ) : null}
      {remote ? (
        <div className="remote-progress" role="status" data-testid="remote-progress">
          <span>
            {t('reader.remoteProgress', {
              where: [remote.chapter, `${percent(remote.percent)}%`].filter(Boolean).join(' · '),
            })}
          </span>
          <button
            type="button"
            data-testid="remote-jump"
            onClick={() => {
              void engineRef.current?.goTo(remote.locator)
              setRemote(null)
            }}
          >
            {t('reader.remoteJump')}
          </button>
          <button type="button" data-testid="remote-stay" onClick={() => setRemote(null)}>
            {t('reader.remoteStay')}
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** The toast for something the 听书 session wants the reader to know. */
function noticeText(n: ListenNotice, t: TFunction): string {
  switch (n.key) {
    case 'cloudFailed':
      return t('tts.web.cloudFailed', { reason: t(`ai.errors.${n.kind}`) })
    case 'noSpeech':
    case 'speechFailed':
      return t(`tts.web.${n.key}`)
    default:
      return t(`tts.notices.${n.key}`)
  }
}

/** The idea box at the top of the panel's 灵感 tab: Enter saves. */
function SideIdea({ onSave }: { onSave(body: string): void }) {
  const { t } = useTranslation()
  const [v, setV] = useState('')
  const save = () => {
    if (!v.trim()) return
    onSave(v.trim())
    setV('')
  }
  return (
    <div className={s.sideIdea}>
      <textarea
        value={v}
        placeholder={t('ideas.placeholder')}
        aria-label={t('ideas.placeholderShort')}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            save()
          }
        }}
        data-testid="side-idea-input"
      />
      <button className="wbtn pri" onClick={save} disabled={!v.trim()}>
        {t('ideas.save')}
      </button>
    </div>
  )
}

/** Uploads page 1 of a PDF as its shelf cover (the server cannot render PDFs). */
async function uploadCover(id: string, engine: Reader, qc: ReturnType<typeof useQueryClient>) {
  try {
    const blob = await engine.cover()
    if (!blob) return
    await putCover(id, blob)
    void qc.invalidateQueries({ queryKey: keys.books })
  } catch (e) {
    console.warn('cover', e)
  }
}

function PDFControls(props: {
  zoom: Zoom
  spread: Spread
  onZoom(z: Zoom): void
  onZoomBy(f: number): void
  onSpread(s: Spread): void
}) {
  const { t } = useTranslation()
  const { zoom, spread } = props
  return (
    <div data-testid="pdf-controls">
      <ThemeControls first />
      <div className="set-label">{t('reader.pdf.layout')}</div>
      <div className="segc">
        {(['none', 'auto'] as const).map((v) => (
          <button key={v} className={spread === v ? 'on' : ''} onClick={() => props.onSpread(v)}>
            {t(v === 'none' ? 'reader.pdf.single' : 'reader.pdf.double')}
          </button>
        ))}
      </div>
      <div className="set-label">{t('reader.pdf.fit')}</div>
      <div className="segc">
        {(['fit-page', 'fit-width'] as const).map((v) => (
          <button key={v} className={zoom === v ? 'on' : ''} onClick={() => props.onZoom(v)}>
            {t(v === 'fit-page' ? 'reader.pdf.fitPage' : 'reader.pdf.fitWidth')}
          </button>
        ))}
      </div>
      <div className="set-label">{t('reader.pdf.zoom')}</div>
      <div className="fs-row">
        <button className="step" onClick={() => props.onZoomBy(0.8)} aria-label={t('reader.pdf.zoomOut')}>
          −
        </button>
        <div className="val" data-testid="zoom">
          {typeof zoom === 'number'
            ? `${Math.round(zoom * 100)}%`
            : t(zoom === 'fit-page' ? 'reader.pdf.fitPage' : 'reader.pdf.fitWidth')}
        </div>
        <button className="step" onClick={() => props.onZoomBy(1.25)} aria-label={t('reader.pdf.zoomIn')}>
          +
        </button>
      </div>
    </div>
  )
}
