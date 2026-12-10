import { urls, type Annotation, type HighlightColor } from '@qingjian/api'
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
import { Icon } from '../../components/Icon'
import { IdeaSheet, NoteCard, NoteSheet, SelectionToolbar } from '../../components/notes'
import { Sheet } from '../../components/Sheet'
import { Button, Segmented } from '../../components/ui'
import { READER_HTML } from '../../generated/reader-html'
import {
  HIGHLIGHT_HEX,
  annotationInput,
  useBookAnnotations,
  useDeleteAnnotation,
  useSaveAnnotation,
  useSaveIdea,
  useUpdateAnnotation,
} from '../../lib/notes'
import { passageParam, toolbarPosition } from '../../lib/passages'
import { bookProgress, readSeconds, shownPercent } from '../../lib/progress'
import { useBook, useSaveProgress } from '../../lib/queries'
import { READING_THEMES, readingColours, stepFontSize } from '../../lib/reading'
import { useSession } from '../../lib/session'
import { useSettings } from '../../lib/settings'
import {
  commandScript,
  parseMessage,
  readerDocument,
  type Rect,
  type TextSelection,
  type ToReader,
} from '../../reader/protocol'
import { radius, type } from '../../theme'

type Panel = null | 'toc' | 'appearance' | 'note' | 'idea'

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
 * engine in a WebView (see reader-web/); this screen is the frame around it:
 * immersive header and footer, the menu, contents, appearance and progress.
 */
export default function ReaderScreen() {
  const { id, at } = useLocalSearchParams<{ id: string; at?: string }>()
  // Opened from a note or an idea: start at its passage and flash it (F-NT-04).
  const jump = useRef(passageParam(at)).current
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const server = useSession((s) => s.server) ?? ''
  const token = useSession((s) => s.token) ?? ''
  const { reader: theme, setReader, deviceId } = useSettings()
  // Wait for a fresh copy: the resume position must not come from a stale cache.
  const { data: book, error: bookError, isFetchedAfterMount } = useBook(id)
  const save = useSaveProgress(id)
  const web = useRef<WebView<object>>(null)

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
  const saveNote = useSaveAnnotation(id, book?.title)
  const updateNote = useUpdateAnnotation()
  const deleteNote = useDeleteAnnotation()
  const saveIdea = useSaveIdea()
  const [sel, setSel] = useState<TextSelection | null>(null)
  const [picked, setPicked] = useState<{ note: Annotation; rect: Rect } | null>(null)
  const [target, setTarget] = useState<Target>({})
  const [webTop, setWebTop] = useState(0)
  const [barSize, setBarSize] = useState({ width: 340, height: 96 })
  const screen = useWindowDimensions()

  const colours = readingColours(theme.name)
  const night = theme.name === 'night'
  const chrome = night
    ? { bg: 'rgba(22,24,27,.94)', text: '#ECEBE8', sub: '#A9ACB3', line: 'rgba(255,255,255,.10)' }
    : { bg: 'rgba(255,255,255,.94)', text: '#1C1D1F', sub: '#5F646C', line: 'rgba(0,0,0,.08)' }

  // The page is built once per book: later theme changes are sent as commands.
  const initialTheme = useRef(theme)
  const source = useMemo(() => {
    if (!book || !isFetchedAfterMount) return null
    return {
      html: readerDocument(READER_HTML, {
        fileUrl: urls.file(book.id),
        token,
        format: book.format,
        lastLocation: jump ?? (book.progress?.locator || null),
        theme: initialTheme.current,
        flash: jump,
      }),
      baseUrl: `${server}/`,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book?.id, isFetchedAfterMount, server, token])

  const send = useCallback((cmd: ToReader) => web.current?.injectJavaScript(commandScript(cmd)), [])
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
      case 'ready':
        setToc(m.toc)
        setState('ready')
        break
      case 'relocate':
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
      case 'error':
        // Surfaced in the log (CI fails on any) and on screen; never swallowed.
        console.error(`[reader] ${m.message}`)
        if (stateRef.current !== 'ready') {
          setErrorText(m.message)
          setState('error')
        }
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
      <View style={[styles.immersive, { paddingTop: insets.top + 4 }]}>
        <Text style={[styles.small, { color: colours.sub }]} numberOfLines={1}>
          {loc?.chapter || book?.title || ''}
        </Text>
      </View>
      <View style={{ flex: 1 }} onLayout={(e) => setWebTop(e.nativeEvent.layout.y)}>
        {source ? (
          <ReaderWebView
            ref={web}
            testID="reader-webview"
            source={source}
            originWhitelist={['*']}
            onMessage={onMessage}
            javaScriptEnabled
            domStorageEnabled
            mixedContentMode="always"
            textZoom={100}
            // Our own toolbar handles selections: no system text-selection menu.
            menuItems={[]}
            setSupportMultipleWindows={false}
            overScrollMode="never"
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            style={{ backgroundColor: colours.bg }}
            containerStyle={{ backgroundColor: colours.bg }}
            onError={(e: { nativeEvent: { description: string } }) => {
              console.error(`[reader] webview: ${e.nativeEvent.description}`)
              setErrorText(e.nativeEvent.description)
              setState('error')
            }}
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

      {bar && (sel || picked) && !panel ? (
        <View
          style={{ position: 'absolute', left: bar.left, top: bar.top }}
          onLayout={(e) => {
            const { width, height } = e.nativeEvent.layout
            if (Math.abs(width - barSize.width) > 1 || Math.abs(height - barSize.height) > 1)
              setBarSize({ width, height })
          }}
        >
          <SelectionToolbar
            night={night}
            color={picked?.note.color}
            onHighlight={highlight}
            onNote={() => openSheet('note')}
            onIdea={() => openSheet('idea')}
            onCopy={copy}
            onDelete={picked ? removePicked : undefined}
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
        background={chrome.bg}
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
                        color: cur ? (night ? '#7CC2B8' : '#2F6E67') : chrome.text,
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
        background={chrome.bg}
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
  tool: { minWidth: 64, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 2 },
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
