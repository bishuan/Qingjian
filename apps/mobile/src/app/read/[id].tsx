import type { Annotation, HighlightColor } from '@qingjian/api'
import type { Location, ThemeName, TOCItem } from '@qingjian/reader'
import { groupByChapter, marksOf, readerTitle } from '@qingjian/core'
import * as Clipboard from 'expo-clipboard'
import { router, useLocalSearchParams } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  ToastAndroid,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { WebView, type WebViewMessageEvent } from 'react-native-webview'
import { AiSheet, type AiTarget } from '../../components/AiSheet'
import { Icon } from '../../components/Icon'
import { IdeaSheet, NoteCard, NoteSheet, SelectionToolbar } from '../../components/notes'
import { Sheet } from '../../components/Sheet'
import { Button, Segmented } from '../../components/ui'
import {
  HIGHLIGHT_HEX,
  annotationInput,
  useBookAnnotations,
  useDeleteAnnotation,
  useSaveAnnotation,
  useSaveIdea,
  useUpdateAnnotation,
} from '../../lib/notes'
import { TOOLBAR_MARGIN, passageParam, toolbarPosition } from '../../lib/passages'
import { docFile, docUri, ensureDir, fileReader, COVERS_DIR } from '../../lib/library/files'
import { bookProgress, readSeconds, shownPercent } from '../../lib/progress'
import { markOpened, useBook, useSaveProgress, useUpdateBook } from '../../lib/queries'
import { READING_THEMES, readerChrome, readingColours, stepFontSize } from '../../lib/reading'
import { useSettings } from '../../lib/settings'
import { useRemoteProgress } from '../../lib/sync/remote'
import { extractBook } from '../../lib/teach/extract'
import {
  registerProvider,
  setMiniHidden,
  startListening,
  useTts,
  type SentenceProvider,
} from '../../lib/tts/session'
import {
  CHUNK_BYTES,
  READER_URL,
  commandScript,
  fromBase64,
  parseMessage,
  toBase64,
  type BookSectionText,
  type ReaderConfig,
  type Rect,
  type TextSelection,
  type ToReader,
  type TTSBatch,
} from '../../reader/protocol'
import { palette, radius, type } from '../../theme'

type Panel = null | 'toc' | 'appearance' | 'note' | 'idea' | 'ai'

/** What a note or idea sheet is about: a new selection or a tapped highlight. */
interface Target {
  sel?: TextSelection
  note?: Annotation
}

const toast = (msg: string) => ToastAndroid.show(msg, ToastAndroid.SHORT)

// react-native-webview's typings default the class's extra-props parameter to
// `undefined`, which intersects the props down to `never`.
const ReaderWebView = WebView<object>

/**
 * Novel / book reader (PRD §4.3). The page itself is the shared reading
 * engine in a WebView (see reader-web/), loaded from the APK and reading the
 * book from the phone's storage, so it works offline; this screen is the
 * frame around it: immersive header and footer, the menu, contents,
 * appearance, highlights and progress.
 */
export default function ReaderScreen() {
  const {
    id,
    at,
    ai: aiParam,
    listen: listenParam,
  } = useLocalSearchParams<{ id: string; at?: string; ai?: string; listen?: string }>()
  // Opened from a note or an idea: start at its passage and flash it (F-NT-04).
  const jump = useRef(passageParam(at)).current
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const { reader: theme, setReader, deviceId } = useSettings()
  // Wait for a fresh copy: the resume position must not come from a stale cache.
  const { data: book, error: bookError, isFetchedAfterMount } = useBook(id)
  const save = useSaveProgress(id)
  const updateBook = useUpdateBook(id)
  const web = useRef<WebView<object>>(null)
  useEffect(() => markOpened(id), [id])
  // Another device read this book on (live sync): offered, never applied by itself.
  // An offer from before the book was opened is stale: the book opened at the newest position.
  const remote = useRemoteProgress((s) => (s.offer?.bookId === id ? s.offer : null))
  const clearRemote = useRemoteProgress((s) => s.clear)
  useEffect(() => {
    clearRemote(id)
    return () => clearRemote(id)
  }, [id, clearRemote])

  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const stateRef = useRef(state)
  stateRef.current = state
  const [errorText, setErrorText] = useState('')
  const [loc, setLoc] = useState<Location | null>(null)
  const [toc, setToc] = useState<TOCItem[]>([])
  const [menu, setMenu] = useState(false)
  const [panel, setPanel] = useState<Panel>(null)
  const [tocTab, setTocTab] = useState<'toc' | 'notes'>('toc')

  // Highlights, notes and ideas.
  const { data: notesData } = useBookAnnotations(id)
  const notes = useMemo(() => notesData?.annotations ?? [], [notesData])
  const notesRef = useRef(notes)
  notesRef.current = notes
  const saveNote = useSaveAnnotation(id)
  const updateNote = useUpdateAnnotation()
  const deleteNote = useDeleteAnnotation()
  const saveIdea = useSaveIdea()
  const [sel, setSel] = useState<TextSelection | null>(null)
  const [picked, setPicked] = useState<{ note: Annotation; rect: Rect } | null>(null)
  const [target, setTarget] = useState<Target>({})
  // AI 助读: the passage (or page) the sheet is about.
  const [aiTarget, setAiTarget] = useState<AiTarget | null>(null)
  const aiSeq = useRef(0)
  const sectionWaiters = useRef(new Map<number, (text: string) => void>())
  // AI 教学: sections of the book asked for while it reads the whole book.
  const bookWaiters = useRef(new Map<number, (s: BookSectionText | null) => void>())
  // 听书: sentence requests to the page, and whether this book is being listened to.
  const ttsWaiters = useRef(new Map<number, (batch: TTSBatch | null) => void>())
  const listening = useTts((s) => s.book?.id === id)
  const speakingCfi = useTts((s) => (s.book?.id === id ? (s.items[s.index]?.cfi ?? null) : null))
  const [marked, setMarked] = useState<string | null>(null)
  const [webTop, setWebTop] = useState(0)
  const [barSize, setBarSize] = useState({ width: 340, height: 96 })
  const screen = useWindowDimensions()

  const colours = readingColours(theme.name)
  const night = theme.name === 'night'
  const chrome = readerChrome(night)
  // 青瓷 for the current chapter and the 听书 mark: primary on night, primary-text otherwise.
  const celadon = night ? palette(true).primary : palette(false).primaryText

  // The book is opened once: later theme changes are sent as commands.
  const initialTheme = useRef(theme)
  const config = useMemo((): ReaderConfig | null => {
    if (!book || !isFetchedAfterMount) return null
    return {
      file: docUri(book.file),
      format: book.format,
      name: book.fileName,
      lastLocation: jump ?? (book.progress?.locator || null),
      theme: initialTheme.current,
      flash: jump,
      wantCover: book.format === 'pdf' && !book.cover,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id, isFetchedAfterMount])
  const opened = useRef(false)
  /**
   * Safe mode: when the first open fails, the page is loaded again and the
   * book streamed in over the bridge into srcdoc frames (ReaderConfig.safe):
   * a WebView whose file access does not work still opens the book.
   */
  const [safe, setSafe] = useState(false)
  const safeRef = useRef(safe)
  safeRef.current = safe

  const send = useCallback((cmd: ToReader) => web.current?.injectJavaScript(commandScript(cmd)), [])
  const open = () => {
    if (!config || opened.current) return
    opened.current = true
    send({ type: 'open', config: { ...config, safe: safeRef.current } })
  }
  /** An open failed before the book showed: retry once in safe mode, then give up. */
  const openFailed = (message: string) => {
    if (!safeRef.current) {
      console.warn(`[reader] open failed (${message}); retrying in safe mode`)
      opened.current = false
      safeRef.current = true
      setSafe(true)
      return
    }
    console.error(`[reader] ${message}`)
    setErrorText(message)
    setState('error')
  }
  /** The page could not read the file itself: stream it in base64 chunks. */
  const streamFile = async () => {
    if (!book) return
    const r = fileReader(docFile(book.file))
    try {
      for (let at = 0; at < r.size; at += CHUNK_BYTES) {
        const bytes = await r.read(at, CHUNK_BYTES)
        send({ type: 'chunk', data: toBase64(bytes), last: at + CHUNK_BYTES >= r.size })
      }
    } finally {
      r.close()
    }
  }
  /** A PDF's first page, rendered by the page, becomes its shelf cover. */
  const saveCover = async (data: string) => {
    if (!book) return
    ensureDir(COVERS_DIR)
    const rel = `${COVERS_DIR}/${book.id}.jpg`
    const f = docFile(rel)
    f.create({ intermediates: true, overwrite: true })
    await f.write(fromBase64(data))
    updateBook.mutate({ cover: rel })
  }
  useEffect(() => {
    if (state === 'ready') send({ type: 'theme', theme })
  }, [theme, state, send])
  // Draw the book's highlights in the page (and redraw when they change).
  useEffect(() => {
    if (state === 'ready') send({ type: 'highlights', marks: marksOf(notes, HIGHLIGHT_HEX) })
  }, [notes, state, send])

  // Progress: debounce relocations, flush on leave and when the app goes to the background.
  const pending = useRef<{ loc: Location | null; since: number; timer?: ReturnType<typeof setTimeout> }>({
    loc: null,
    since: Date.now(),
  })
  const flush = useCallback(
    (active = true) => {
      const p = pending.current
      clearTimeout(p.timer)
      if (!p.loc) return
      const now = Date.now()
      const body = bookProgress(p.loc, { deviceId, seconds: readSeconds(p.since, now, active) })
      p.since = now
      p.loc = null
      if (body) save.mutate(body)
    },
    [deviceId, save],
  )
  const flushRef = useRef(flush)
  flushRef.current = flush
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') flushRef.current(true)
      else pending.current.since = Date.now()
    })
    return () => {
      sub.remove()
      flushRef.current(true)
    }
  }, [])

  // Hardware back closes panels and the menu before leaving the book.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (panel) setPanel(null)
      else if (sel || picked) {
        setSel(null)
        setPicked(null)
        send({ type: 'clearSelection' })
      } else if (menu) setMenu(false)
      else return false
      return true
    })
    return () => sub.remove()
  }, [panel, menu, sel, picked, send])

  const onMessage = (e: WebViewMessageEvent) => {
    const m = parseMessage(e.nativeEvent.data)
    if (!m) return
    switch (m.type) {
      case 'boot':
        open()
        break
      case 'needFile':
        void streamFile().catch((e: unknown) => {
          console.error(`[reader] stream: ${e instanceof Error ? e.message : String(e)}`)
          setErrorText(String(e))
          setState('error')
        })
        break
      case 'loaded':
        console.log(
          `[reader] ${book?.format} ${(m.bytes / 1048576).toFixed(1)} MB loaded via ${m.via} ` +
            `into ${m.frames} frames in ${m.ms} ms${safeRef.current ? ' (safe mode)' : ''}`,
        )
        break
      case 'cover':
        void saveCover(m.data).catch((e: unknown) => console.warn(`[reader] cover: ${String(e)}`))
        break
      case 'ready':
        setToc(m.toc)
        setState('ready')
        break
      case 'relocate':
        if (book?.format === 'pdf' && m.loc.totalPages && m.loc.totalPages !== book.pageCount)
          updateBook.mutate({ pageCount: m.loc.totalPages })
        setLoc(m.loc)
        pending.current.loc = m.loc
        clearTimeout(pending.current.timer)
        pending.current.timer = setTimeout(() => flushRef.current(true), 1500)
        break
      case 'menu':
        setMenu((v) => !v)
        break
      case 'select':
        setSel(m.selection)
        if (m.selection) {
          setPicked(null)
          setMenu(false)
        }
        break
      case 'mark': {
        const note = notesRef.current.find((n) => n.locator === m.cfi)
        if (note) {
          setSel(null)
          setPicked({ note, rect: m.rect })
        }
        break
      }
      case 'sectionText': {
        const done = sectionWaiters.current.get(m.id)
        sectionWaiters.current.delete(m.id)
        done?.(m.text)
        break
      }
      case 'bookSection': {
        const done = bookWaiters.current.get(m.id)
        bookWaiters.current.delete(m.id)
        done?.(m)
        break
      }
      case 'ttsSegments': {
        const done = ttsWaiters.current.get(m.id)
        ttsWaiters.current.delete(m.id)
        if (done) done(m.batch)
        else console.warn(`[tts] the reading page answered ttsSegments ${m.id} after it timed out`)
        break
      }
      case 'ttsMarked':
        setMarked(m.shown ? m.cfi : null)
        break
      case 'error':
        // Before the book shows: retry in safe mode, then surface it. After:
        // in the log (CI fails on any console.error), never swallowed.
        if (stateRef.current !== 'ready') openFailed(m.message)
        else console.error(`[reader] ${m.message}`)
        break
    }
  }

  // ---- selection toolbar actions (F-RD-04) ----
  const finish = (msg: string) => {
    send({ type: 'clearSelection' })
    setSel(null)
    setPicked(null)
    toast(msg)
  }
  const failed = () => toast(t('notes.saveFailed'))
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
    finish(t('notes.highlighted'))
  }
  const openSheet = (kind: 'note' | 'idea') => {
    setTarget({ sel: sel ?? undefined, note: picked?.note })
    setPanel(kind)
  }
  const copy = () => {
    const text = sel?.text ?? picked?.note.quote ?? ''
    void Clipboard.setStringAsync(text).then(() => finish(t('notes.copied')))
  }
  const removePicked = () => {
    if (!picked) return
    deleteNote.mutate(picked.note.id, { onError: failed })
    finish(t('notes.deleted'))
  }
  const saveNoteSheet = (body: string, tags: string[]) => {
    const { sel: x, note } = target
    if (note) updateNote.mutate({ id: note.id, body, tags }, { onError: failed })
    else if (x)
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
    setPanel(null)
    finish(t(body ? 'notes.saved' : 'notes.highlighted'))
  }
  const saveIdeaSheet = (body: string) => {
    const { sel: x, note } = target
    saveIdea.mutate(
      {
        body,
        bookId: id,
        locator: x?.cfi ?? note?.locator ?? loc?.cfi ?? '',
        chapter: x?.chapter ?? note?.chapter ?? loc?.chapter ?? '',
        quote: x?.text ?? note?.quote ?? '',
      },
      { onError: failed },
    )
    setPanel(null)
    finish(t('ideas.saved'))
  }
  // ---- AI 助读 (PRD §4.4) ----
  const openAi = (autoRun?: AiTarget['autoRun']) => {
    setAiTarget({
      autoRun,
      id: ++aiSeq.current,
      quote: sel?.text ?? picked?.note.quote ?? '',
      chapter: sel?.chapter ?? picked?.note.chapter ?? loc?.chapter ?? '',
      locator: sel?.cfi ?? picked?.note.locator ?? loc?.cfi ?? '',
      position: sel?.fraction ?? picked?.note.position ?? loc?.fraction ?? 0,
    })
    setMenu(false)
    setPanel('ai')
    if (sel || picked) {
      send({ type: 'clearSelection' })
      setSel(null)
      setPicked(null)
    }
  }
  // 带读本章 from the shelf (?ai=guide): open AI 助读 on the chapter once the book shows.
  const guided = useRef(false)
  useEffect(() => {
    if (aiParam !== 'guide' || state !== 'ready' || !loc || guided.current) return
    guided.current = true
    openAi('guide')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiParam, state, loc])
  /** The chapter's text from the reading page (only asked for when 仅发送选中内容 is off). */
  const chapterText = useCallback(
    () =>
      new Promise<string>((resolve) => {
        const id = ++aiSeq.current
        sectionWaiters.current.set(id, resolve)
        send({ type: 'sectionText', id, max: 12000 })
        setTimeout(() => {
          if (sectionWaiters.current.delete(id)) resolve('')
        }, 3000)
      }),
    [send],
  )
  /** AI 教学 · 备课: the whole book's text, section by section, from the reading page. */
  const readBook = useCallback(
    (onProgress: (done: number, total: number) => void) =>
      extractBook(
        (index) =>
          new Promise<BookSectionText | null>((resolve) => {
            const id = ++aiSeq.current
            bookWaiters.current.set(id, resolve)
            send({ type: 'bookSection', id, index })
            setTimeout(() => {
              if (bookWaiters.current.delete(id)) resolve(null)
            }, 10000)
          }),
        onProgress,
      ),
    [send],
  )
  const aiNote = (answer: string) => {
    if (!aiTarget?.locator) return
    saveNote.mutate(
      annotationInput({
        kind: 'ai',
        locator: aiTarget.locator,
        quote: aiTarget.quote.slice(0, 8000),
        chapter: aiTarget.chapter,
        position: aiTarget.position,
        body: answer.slice(0, 20000),
      }),
      { onSuccess: () => toast(t('ai.savedNote')), onError: failed },
    )
  }
  const aiIdea = (answer: string) =>
    saveIdea.mutate(
      {
        body: answer.slice(0, 4000),
        bookId: id,
        locator: aiTarget?.locator ?? '',
        chapter: aiTarget?.chapter ?? '',
        quote: aiTarget?.quote.slice(0, 8000) ?? '',
      },
      { onSuccess: () => toast(t('ideas.saved')), onError: failed },
    )

  // ---- 听书 (PRD §4.5) ----
  /** The reading page splits the book into sentences for the listening session. */
  const provider = useMemo(
    (): SentenceProvider => ({
      bookId: id,
      // No answer in time is not the end of the book (null): it rejects, and
      // the session asks again.
      request: (r) =>
        new Promise<TTSBatch | null>((resolve, reject) => {
          const rid = ++aiSeq.current
          ttsWaiters.current.set(rid, resolve)
          send({ type: 'ttsSegments', id: rid, ...r })
          setTimeout(() => {
            if (ttsWaiters.current.delete(rid))
              reject(
                new Error(`the reading page did not answer ttsSegments ${JSON.stringify(r)} within 20 s`),
              )
          }, 20000)
        }),
    }),
    [id, send],
  )
  // While this book is being listened to and its page is up, the page feeds the session.
  useEffect(() => {
    if (state !== 'ready' || !listening) return
    return registerProvider(provider)
  }, [state, listening, provider])
  // The sentence being read is highlighted and its page turned to (F-TT-05); it
  // stays highlighted when coming back from the player (DRD §7.5.3).
  useEffect(() => {
    if (state !== 'ready') return
    send({ type: 'ttsMark', cfi: speakingCfi })
  }, [state, speakingCfi, send])
  /** Starts listening here: from a selection (朗读), else from the page on screen. */
  const listen = async (from?: string | null) => {
    if (!book || state !== 'ready') return
    setMenu(false)
    if (sel || picked) {
      send({ type: 'clearSelection' })
      setSel(null)
      setPicked(null)
    }
    const cover = book.cover ? docUri(book.cover) : null
    if (await startListening({ id, title: book.title, cover }, provider, from)) router.push('/listen')
  }
  // 听书 from the shelf (?listen=1): start from where the book was left once it shows.
  const listened = useRef(false)
  useEffect(() => {
    if (listenParam !== '1' || state !== 'ready' || !loc || listened.current) return
    listened.current = true
    if (listening) router.push('/listen')
    else void listen()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listenParam, state, loc])
  // The mini player stays out of the way of the menu, panels and the selection toolbar.
  useEffect(() => {
    setMiniHidden(menu || !!panel || !!sel || !!picked)
  }, [menu, panel, sel, picked])
  useEffect(() => () => setMiniHidden(false), [])

  const toolbarRect = sel?.rect ?? picked?.rect
  const bar = toolbarRect
    ? toolbarPosition(toolbarRect, webTop, screen, barSize, { top: insets.top, bottom: insets.bottom })
    : null

  const pct = shownPercent(loc?.fraction ?? book?.progress?.percent, !!loc)
  const title = readerTitle(book?.title, loc?.chapter)
  const footer = loc
    ? loc.totalPages && loc.page
      ? `${t('mobile.pageOf', { page: loc.page, total: loc.totalPages })} · ${pct}%`
      : `${pct}%`
    : ''

  if (bookError || state === 'error') {
    return (
      <View
        style={[styles.center, { backgroundColor: colours.bg, paddingTop: insets.top }]}
        testID="reader-error"
      >
        <Text style={[type.title2, { color: colours.text }]}>{t('reader.openError')}</Text>
        <Text style={[type.callout, { color: colours.sub, textAlign: 'center' }]}>
          {t('reader.openErrorDesc')}
          {errorText ? `\n${errorText}` : ''}
        </Text>
        <Button label={t('reader.backToShelf')} onPress={() => router.back()} />
      </View>
    )
  }

  return (
    <View
      style={[styles.root, { backgroundColor: colours.bg }]}
      testID="reader"
      accessibilityLabel={`reader-${state}`}
    >
      <StatusBar style={night ? 'light' : 'dark'} />
      {/* Immersive header: chapter in rd-sub, 12px (DRD §7.3.1). */}
      <View style={[styles.immersive, styles.head, { paddingTop: insets.top + 4 }]}>
        <Text style={[styles.small, { color: colours.sub, flex: 1 }]} numberOfLines={1}>
          {loc?.chapter || book?.title || ''}
        </Text>
        {listening && marked && marked === speakingCfi ? (
          <View style={styles.speaking} testID="reader-tts-marked">
            <Icon name="headphones" size={12} color={celadon} />
            <Text style={[styles.small, { color: celadon }]}>{t('tts.states.playing')}</Text>
          </View>
        ) : null}
      </View>
      <View style={{ flex: 1 }} onLayout={(e) => setWebTop(e.nativeEvent.layout.y)}>
        {config ? (
          <ReaderWebView
            // Safe mode starts over on a fresh page.
            key={safe ? 'safe' : 'direct'}
            ref={web}
            testID="reader-webview"
            source={{ uri: READER_URL }}
            originWhitelist={['*']}
            onMessage={onMessage}
            // The page boots and asks for the book; opening on load end too covers a lost message.
            onLoadEnd={open}
            javaScriptEnabled
            domStorageEnabled
            // The page (file:///android_asset) reads the book from the App's own files.
            allowFileAccess
            allowFileAccessFromFileURLs
            allowUniversalAccessFromFileURLs
            cacheEnabled={false}
            textZoom={100}
            // Our own toolbar handles selections: no system text-selection menu.
            menuItems={[]}
            setSupportMultipleWindows={false}
            overScrollMode="never"
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            style={{ backgroundColor: colours.bg }}
            containerStyle={{ backgroundColor: colours.bg }}
            onError={(e: { nativeEvent: { description: string } }) =>
              openFailed(`webview: ${e.nativeEvent.description}`)
            }
          />
        ) : null}
        {state === 'loading' ? (
          <View
            style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: colours.bg }]}
            pointerEvents="none"
          >
            <ActivityIndicator color={colours.sub} />
            <Text style={[type.footnote, { color: colours.sub }]}>{t('mobile.loadingBook')}</Text>
          </View>
        ) : null}
      </View>
      <View style={[styles.immersive, { paddingBottom: insets.bottom + 6 }]}>
        <Text style={[styles.small, { color: colours.sub }]} testID="reader-progress">
          {footer}
        </Text>
      </View>

      {remote && state === 'ready' && remote.locator !== loc?.cfi && !panel ? (
        <View
          testID="remote-progress"
          accessibilityRole="alert"
          style={[
            styles.remote,
            { bottom: insets.bottom + 34, backgroundColor: chrome.sheet, borderColor: chrome.line },
          ]}
        >
          <Text style={[type.footnote, { color: chrome.text, flex: 1 }]} numberOfLines={2}>
            {t('reader.remoteProgress', {
              where: [remote.chapter, `${shownPercent(remote.percent, true)}%`].filter(Boolean).join(' · '),
            })}
          </Text>
          <Pressable
            testID="remote-jump"
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => {
              send({ type: 'goTo', target: remote.locator })
              clearRemote(id)
            }}
            style={({ pressed }) => [
              styles.remoteBtn,
              { backgroundColor: palette(false).primaryText, opacity: pressed ? 0.85 : 1 },
            ]}
          >
            <Text style={[type.footnote, { color: '#FFFFFF', fontWeight: '600' }]}>
              {t('reader.remoteJump')}
            </Text>
          </Pressable>
          <Pressable
            testID="remote-stay"
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => clearRemote(id)}
            style={styles.remoteBtn}
          >
            <Text style={[type.footnote, { color: chrome.sub }]}>{t('reader.remoteStay')}</Text>
          </Pressable>
        </View>
      ) : null}

      {bar && (sel || picked) && !panel ? (
        // The holder is as wide as the toolbar may be, so the toolbar never
        // shrinks or wraps for lack of room at the right edge; only the
        // toolbar itself takes touches, and its own size places it.
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            left: bar.left,
            top: bar.top,
            width: screen.width - 2 * TOOLBAR_MARGIN,
          }}
        >
          <SelectionToolbar
            night={night}
            screenWidth={screen.width}
            onLayout={(e) => {
              const { width, height } = e.nativeEvent.layout
              if (Math.abs(width - barSize.width) > 1 || Math.abs(height - barSize.height) > 1)
                setBarSize({ width, height })
            }}
            color={picked?.note.color}
            onHighlight={highlight}
            onNote={() => openSheet('note')}
            onIdea={() => openSheet('idea')}
            onCopy={copy}
            onDelete={picked ? removePicked : undefined}
            onAsk={() => openAi()}
            onRead={
              sel ? () => void listen(sel.cfi) : picked ? () => void listen(picked.note.locator) : undefined
            }
          />
        </View>
      ) : null}

      {menu ? (
        <>
          <View
            style={[
              styles.bar,
              styles.top,
              { paddingTop: insets.top + 6, backgroundColor: chrome.bg, borderColor: chrome.line },
            ]}
          >
            <Pressable
              testID="reader-back"
              accessibilityRole="button"
              accessibilityLabel={t('common.back')}
              onPress={() => router.back()}
              style={styles.iconBtn}
              hitSlop={8}
            >
              <Icon name="left" size={24} color={chrome.text} />
            </Pressable>
            <Text style={[type.title2, { color: chrome.text, flex: 1 }]} numberOfLines={1}>
              {title}
            </Text>
          </View>
          <View
            style={[
              styles.bar,
              styles.bottom,
              { paddingBottom: insets.bottom + 8, backgroundColor: chrome.bg, borderColor: chrome.line },
            ]}
          >
            <Text style={[type.footnote, { color: chrome.sub, textAlign: 'center' }]}>
              {t('mobile.progress', { percent: pct })}
              {loc?.minutesLeftInSection
                ? ` · ${t('common.minutes', { count: loc.minutesLeftInSection })}`
                : ''}
            </Text>
            <View style={styles.tools}>
              <Tool
                icon="left"
                label={t('mobile.prevPage')}
                color={chrome.text}
                onPress={() => send({ type: 'prev' })}
                testID="reader-prev"
              />
              <Tool
                icon="toc"
                label={t('mobile.toc')}
                color={chrome.text}
                onPress={() => setPanel('toc')}
                testID="reader-toc"
              />
              <Tool
                icon="bulb"
                label={t('sel.idea')}
                color={chrome.text}
                onPress={() => {
                  setTarget({})
                  setPanel('idea')
                }}
                testID="reader-idea"
              />
              <Tool
                icon="sparkles"
                label={t('ai.title')}
                color={chrome.text}
                onPress={() => openAi()}
                testID="reader-ai"
              />
              {book?.format === 'pdf' ? null : (
                <Tool
                  icon="headphones"
                  label={t('tts.listen')}
                  color={chrome.text}
                  onPress={() => (listening ? router.push('/listen') : void listen())}
                  testID="reader-listen"
                />
              )}
              <Tool
                icon="type"
                label={t('mobile.appearance')}
                color={chrome.text}
                onPress={() => setPanel('appearance')}
                testID="reader-appearance"
              />
              <Tool
                icon="right"
                label={t('mobile.nextPage')}
                color={chrome.text}
                onPress={() => send({ type: 'next' })}
                testID="reader-next"
              />
            </View>
          </View>
        </>
      ) : null}

      <Sheet
        visible={panel === 'toc'}
        onClose={() => setPanel(null)}
        background={chrome.sheet}
        handle={chrome.line}
        testID="reader-toc-sheet"
      >
        <View style={{ paddingHorizontal: 20, paddingBottom: 8 }}>
          <Segmented<'toc' | 'notes'>
            testID="reader-toc-tabs"
            value={tocTab}
            onChange={setTocTab}
            options={[
              { value: 'toc', label: t('reader.toc') },
              { value: 'notes', label: `${t('reader.notes')} ${notes.length || ''}`.trim() },
            ]}
          />
        </View>
        {tocTab === 'notes' ? (
          notes.length ? (
            <FlatList
              testID="reader-notes"
              data={groupByChapter(notes).flatMap((g) => g.items)}
              keyExtractor={(n) => n.id}
              contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12, gap: 10 }}
              renderItem={({ item }) => (
                <NoteCard
                  note={item}
                  showBook={false}
                  onPress={() => {
                    send({ type: 'flash', cfi: item.locator })
                    setPanel(null)
                    setMenu(false)
                  }}
                />
              )}
            />
          ) : (
            <Text style={[type.callout, { color: chrome.sub, padding: 20 }]}>{t('notes.bookEmpty')}</Text>
          )
        ) : toc.length ? (
          <FlatList
            data={toc}
            keyExtractor={(it, i) => `${i}-${it.href}`}
            renderItem={({ item }) => {
              const cur = !!loc?.chapterHref && item.href === loc.chapterHref
              return (
                <Pressable
                  onPress={() => {
                    send({ type: 'goTo', target: item.href })
                    setPanel(null)
                    setMenu(false)
                  }}
                  style={({ pressed }) => [
                    styles.tocItem,
                    { paddingLeft: 20 + Math.min(item.depth, 2) * 16 },
                    pressed && { backgroundColor: chrome.line },
                  ]}
                >
                  <Text
                    style={[
                      type.body,
                      {
                        color: cur ? celadon : chrome.text,
                        fontWeight: cur ? '600' : '400',
                      },
                    ]}
                    numberOfLines={2}
                  >
                    {item.label || '—'}
                  </Text>
                </Pressable>
              )
            }}
          />
        ) : (
          <Text style={[type.callout, { color: chrome.sub, padding: 20 }]}>{t('reader.noToc')}</Text>
        )}
      </Sheet>

      <Sheet
        visible={panel === 'appearance'}
        onClose={() => setPanel(null)}
        background={chrome.sheet}
        handle={chrome.line}
        testID="reader-appearance-sheet"
      >
        <View style={{ paddingHorizontal: 20, gap: 16, paddingBottom: 8 }}>
          <Text style={[type.title2, { color: chrome.text }]}>{t('reader.settings')}</Text>
          <Text style={[type.footnote, { color: chrome.sub }]}>{t('reader.background')}</Text>
          <View style={styles.dots}>
            {READING_THEMES.map((name: ThemeName) => {
              const c = readingColours(name)
              const on = theme.name === name
              return (
                <Pressable
                  key={name}
                  testID={`reader-theme-${name}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => setReader({ name })}
                  style={styles.dotWrap}
                >
                  {/* DRD §6: the selection ring stays inside the 44×44 target. */}
                  <View style={[styles.dotRing, { borderColor: on ? '#5A9E96' : 'transparent' }]}>
                    <View style={[styles.dot, { backgroundColor: c.bg, borderColor: chrome.line }]}>
                      <Text style={{ color: c.text, fontSize: 13, fontWeight: '600' }}>文</Text>
                    </View>
                  </View>
                  <Text style={[type.caption, { color: chrome.sub }]}>
                    {t(`mobile.readingThemes.${name}`)}
                  </Text>
                </Pressable>
              )
            })}
          </View>
          <Text style={[type.footnote, { color: chrome.sub }]}>{t('reader.fontSize')}</Text>
          <View style={styles.fontRow}>
            <Pressable
              testID="reader-font-smaller"
              accessibilityLabel={t('mobile.fontSmaller')}
              onPress={() => setReader({ fontSize: stepFontSize(theme.fontSize, -1) })}
              style={[styles.fontBtn, { borderColor: chrome.line }]}
            >
              <Text style={{ color: chrome.text, fontSize: 15 }}>A−</Text>
            </Pressable>
            <Text
              style={[type.body, { color: chrome.text, minWidth: 48, textAlign: 'center' }]}
              testID="reader-font-size"
            >
              {theme.fontSize}
            </Text>
            <Pressable
              testID="reader-font-larger"
              accessibilityLabel={t('mobile.fontLarger')}
              onPress={() => setReader({ fontSize: stepFontSize(theme.fontSize, 1) })}
              style={[styles.fontBtn, { borderColor: chrome.line }]}
            >
              <Text style={{ color: chrome.text, fontSize: 19 }}>A+</Text>
            </Pressable>
          </View>
        </View>
      </Sheet>
      <NoteSheet
        key={`note-${target.note?.id ?? target.sel?.cfi ?? ''}`}
        visible={panel === 'note'}
        quote={target.note?.quote ?? target.sel?.text ?? ''}
        initialBody={target.note?.body}
        initialTags={target.note?.tags}
        editing={!!target.note}
        onSave={saveNoteSheet}
        onClose={() => setPanel(null)}
      />
      <AiSheet
        visible={panel === 'ai'}
        target={aiTarget}
        bookTitle={book?.title ?? ''}
        chapterText={chapterText}
        onSaveNote={aiNote}
        onSaveIdea={aiIdea}
        onClose={() => setPanel(null)}
        onOpenSettings={() => {
          setPanel(null)
          router.push('/ai')
        }}
        teach={{
          bookId: id,
          readBook,
          onOpenCourse: () => {
            setPanel(null)
            router.push(`/teach/${id}`)
          },
          onOpenLesson: (lesson) => {
            setPanel(null)
            router.push(`/lesson/${lesson}`)
          },
        }}
      />
      <IdeaSheet
        visible={panel === 'idea'}
        quote={target.sel?.text ?? target.note?.quote}
        onSave={saveIdeaSheet}
        onClose={() => setPanel(null)}
      />
    </View>
  )
}

function Tool({
  icon,
  label,
  color,
  onPress,
  testID,
}: {
  icon: string
  label: string
  color: string
  onPress(): void
  testID: string
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.tool}
    >
      <Icon name={icon} size={24} color={color} />
      <Text style={{ color, fontSize: 11, lineHeight: 14 }}>{label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  remote: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 8,
    borderRadius: radius.l,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 6,
  },
  remoteBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16 },
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 },
  immersive: { paddingHorizontal: 24, minHeight: 22, justifyContent: 'center' },
  small: { fontSize: 12, lineHeight: 16 },
  bar: { position: 'absolute', left: 0, right: 0, paddingHorizontal: 12 },
  top: {
    top: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bottom: { bottom: 0, paddingTop: 10, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  tools: { flexDirection: 'row', justifyContent: 'space-around' },
  tool: { minWidth: 46, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 2 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  speaking: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  tocItem: { paddingVertical: 12, paddingRight: 20 },
  dots: { flexDirection: 'row', justifyContent: 'space-between' },
  dotWrap: { alignItems: 'center', gap: 4 },
  dotRing: { width: 44, height: 44, borderRadius: 22, borderWidth: 2, padding: 3 },
  dot: {
    flex: 1,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fontRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16 },
  fontBtn: {
    width: 64,
    height: 44,
    borderRadius: radius.m,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
