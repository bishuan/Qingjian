import { urls } from '@qingjian/api'
import {
  defaultMode,
  episodeOf,
  pageLabel,
  pageWidthFor,
  preloadPages,
  tapAction,
  type Episode,
  type ReadMode,
} from '@qingjian/comic'
import { FlashList, type FlashListRef, type ViewToken } from '@shopify/flash-list'
import { Image } from 'expo-image'
import { router, useLocalSearchParams } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  PixelRatio,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from 'react-native'
import PagerView from 'react-native-pager-view'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../../components/Icon'
import { Button } from '../../components/ui'
import { comicProgress, comicResumePage, readSeconds, shownPercent } from '../../lib/progress'
import { useBook, usePages, useSaveProgress } from '../../lib/queries'
import { authHeaders, useSession } from '../../lib/session'
import { useSettings } from '../../lib/settings'
import { comicBackground, radius, type } from '../../theme'

const MODES: ReadMode[] = ['scroll', 'ltr', 'rtl']
/** Pages kept rendered on each side of the current one in paged mode. */
const WINDOW = 3

/** Comic reader (PRD §4.8, DRD §7.7): native paging (翻页 / 日漫) and a vertical strip (条漫). */
export default function ComicScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const server = useSession((s) => s.server) ?? ''
  const token = useSession((s) => s.token)
  const { comicModes, setComicMode, deviceId } = useSettings()
  const { data: book, error: bookError, isFetchedAfterMount } = useBook(id)
  const { data: layout, error: pagesError } = usePages(id)
  const save = useSaveProgress(id)

  const pages = useMemo(() => layout?.pages ?? [], [layout])
  const count = pages.length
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
    [layout, book?.lang, pages],
  )
  const mode: ReadMode = comicModes[id] ?? auto
  const headers = useMemo(() => authHeaders(token), [token])
  const imageWidth = pageWidthFor(width, PixelRatio.get())
  const pageUrl = useCallback((n: number) => urls.page(id, n, imageWidth, server), [id, imageWidth, server])

  const [page, setPage] = useState<number | null>(null)
  const [menu, setMenu] = useState(false)
  useEffect(() => {
    if (page === null && book && isFetchedAfterMount && layout)
      setPage(comicResumePage(book.progress?.locator, layout.pages.length))
  }, [book, isFetchedAfterMount, layout, page])
  const cur = page ?? 0

  // Preload the next pages (技术方案 §6.2: 5 ahead) into the disk cache.
  useEffect(() => {
    if (page === null || !count) return
    const next = preloadPages(page, count).map(pageUrl)
    if (next.length) void Image.prefetch(next, { cachePolicy: 'disk', headers })
  }, [page, count, pageUrl, headers])

  // Progress: save a moment after the page settles; flush on leave / background.
  const since = useRef(Date.now())
  const last = useRef<number | null>(null)
  const flush = useCallback(
    (p: number | null, active = true) => {
      if (p === null || !count || last.current === p) return
      const now = Date.now()
      const ep = episodes[episodeOf(episodes, p)]
      save.mutate(
        comicProgress(p, count, {
          deviceId,
          seconds: readSeconds(since.current, now, active),
          chapter: ep?.title,
        }),
      )
      since.current = now
      last.current = p
    },
    [count, deviceId, episodes, save],
  )
  const flushRef = useRef(flush)
  flushRef.current = flush
  const pageRef = useRef(page)
  pageRef.current = page
  useEffect(() => {
    if (page === null) return
    const timer = setTimeout(() => flushRef.current(page), 1200)
    return () => clearTimeout(timer)
  }, [page])
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') flushRef.current(pageRef.current)
      else since.current = Date.now()
    })
    return () => {
      sub.remove()
      flushRef.current(pageRef.current)
    }
  }, [])
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!menu) return false
      setMenu(false)
      return true
    })
    return () => sub.remove()
  }, [menu])

  const pager = useRef<PagerView>(null)
  const list = useRef<FlashListRef<(typeof pages)[number]>>(null)
  const goTo = (n: number) => {
    const target = Math.min(Math.max(n, 0), count - 1)
    if (mode === 'scroll') list.current?.scrollToIndex({ index: target, animated: true })
    else pager.current?.setPage(target)
    setPage(target)
  }
  const onTap = (e: GestureResponderEvent) => {
    const action = tapAction(e.nativeEvent.locationX, width, mode)
    if (action === 'menu') setMenu((v) => !v)
    else goTo(cur + (action === 'next' ? 1 : -1))
  }

  const label = pageLabel(episodes, cur)
  const episode = episodes[label.episode]
  // DRD §7.7.2 page pill: 第 N 话 · 页码 (the episode's own number when its title has one).
  const episodeName = episode?.title.split(' · ')[0] || t('comic.episodeLabel', { n: label.episode + 1 })
  const pill = episode
    ? `${episodeName} · ${t('comic.pages', { pages: label.page, total: label.total })}`
    : t('comic.pages', { pages: cur + 1, total: count })

  if (bookError || pagesError) {
    return (
      <View style={[styles.center, { backgroundColor: comicBackground }]} testID="comic-error">
        <Text style={[type.title2, { color: '#ECEBE8' }]}>{t('reader.openError')}</Text>
        <Button label={t('reader.backToShelf')} onPress={() => router.back()} />
      </View>
    )
  }

  const image = (n: number, style: object) => (
    <Image
      source={{ uri: pageUrl(n), headers }}
      style={style}
      contentFit="contain"
      cachePolicy="disk"
      recyclingKey={`${id}-${n}`}
      accessibilityLabel={t('comic.pages', { pages: n + 1, total: count })}
    />
  )

  return (
    <View
      style={[styles.root, { backgroundColor: comicBackground }]}
      testID="comic"
      accessibilityLabel={`comic-${mode}`}
    >
      <StatusBar style="light" />
      {page === null || !layout ? (
        <View style={styles.center}>
          <ActivityIndicator color="#A9ACB3" />
        </View>
      ) : mode === 'scroll' ? (
        <FlashList
          ref={list}
          testID="comic-strip"
          data={pages}
          keyExtractor={(p) => String(p.index)}
          initialScrollIndex={cur}
          onViewableItemsChanged={({
            viewableItems,
          }: {
            viewableItems: ViewToken<(typeof pages)[number]>[]
          }) => {
            const first = viewableItems.find((v) => v.isViewable)?.index
            if (typeof first === 'number') setPage(first)
          }}
          viewabilityConfig={{ itemVisiblePercentThreshold: 50 }}
          renderItem={({ item }) => (
            <Pressable onPress={onTap}>
              {image(item.index, {
                width,
                height: item.width > 0 ? Math.round((width * item.height) / item.width) : width * 1.4,
              })}
            </Pressable>
          )}
        />
      ) : (
        <PagerView
          key={mode}
          ref={pager}
          testID="comic-pager"
          style={{ flex: 1 }}
          initialPage={cur}
          layoutDirection={mode === 'rtl' ? 'rtl' : 'ltr'}
          offscreenPageLimit={1}
          onPageSelected={(e) => setPage(e.nativeEvent.position)}
        >
          {pages.map((p) => (
            <Pressable key={p.index} onPress={onTap} style={styles.page} testID={`comic-page-${p.index}`}>
              {Math.abs(p.index - cur) <= WINDOW ? image(p.index, { width, height }) : null}
            </Pressable>
          ))}
        </PagerView>
      )}

      {/* Immersive: only the page pill (DRD §7.7.2). */}
      {!menu && layout ? (
        <View style={[styles.pill, { bottom: insets.bottom + 12 }]} pointerEvents="none">
          <Text style={styles.pillText} testID="comic-page-label">
            {pill}
          </Text>
        </View>
      ) : null}

      {menu ? (
        <>
          <View style={[styles.bar, { top: 0, paddingTop: insets.top + 6 }]}>
            <Pressable
              testID="comic-back"
              accessibilityRole="button"
              accessibilityLabel={t('common.back')}
              onPress={() => router.back()}
              style={styles.iconBtn}
              hitSlop={8}
            >
              <Icon name="left" size={24} color="#ECEBE8" />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={[type.title2, { color: '#ECEBE8' }]} numberOfLines={1}>
                {book?.title}
              </Text>
              {episode ? (
                <Text style={[type.caption, { color: '#A9ACB3' }]} numberOfLines={1}>
                  {episode.title}
                </Text>
              ) : null}
            </View>
          </View>
          <View style={[styles.bar, styles.bottom, { bottom: 0, paddingBottom: insets.bottom + 10 }]}>
            <Text style={[type.footnote, { color: '#A9ACB3', textAlign: 'center' }]} testID="comic-menu-page">
              {pill} · {shownPercent(count > 1 ? cur / (count - 1) : 1)}%
            </Text>
            <View style={styles.row}>
              <Pressable
                testID="comic-prev"
                accessibilityLabel={t('comic.guidePrev')}
                onPress={() => goTo(cur - 1)}
                style={styles.iconBtn}
              >
                <Icon name={mode === 'rtl' ? 'right' : 'left'} size={24} color="#ECEBE8" />
              </Pressable>
              <View style={styles.modes}>
                {MODES.map((m) => {
                  const on = m === mode
                  return (
                    <Pressable
                      key={m}
                      testID={`comic-mode-${m}`}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      onPress={() => setComicMode(id, m)}
                      style={[styles.mode, on && { backgroundColor: 'rgba(255,255,255,.16)' }]}
                    >
                      <Text
                        style={[
                          type.footnote,
                          { color: on ? '#FFFFFF' : '#A9ACB3', fontWeight: on ? '600' : '400' },
                        ]}
                      >
                        {t(`comic.modes.${m}`)}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
              <Pressable
                testID="comic-next"
                accessibilityLabel={t('comic.guideNext')}
                onPress={() => goTo(cur + 1)}
                style={styles.iconBtn}
              >
                <Icon name={mode === 'rtl' ? 'left' : 'right'} size={24} color="#ECEBE8" />
              </Pressable>
            </View>
          </View>
        </>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24 },
  page: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pill: {
    position: 'absolute',
    alignSelf: 'center',
    backgroundColor: 'rgba(22,24,27,.72)',
    borderColor: 'rgba(255,255,255,.08)',
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: 14,
    paddingVertical: 5,
  },
  pillText: { color: '#ECEBE8', fontSize: 12, lineHeight: 16 },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 8,
    backgroundColor: 'rgba(22,24,27,.90)',
    borderColor: 'rgba(255,255,255,.08)',
  },
  bottom: { flexDirection: 'column', alignItems: 'stretch', paddingTop: 10, gap: 8, borderTopWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  modes: {
    flexDirection: 'row',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,.06)',
    borderRadius: 10,
    padding: 2,
  },
  mode: { minWidth: 64, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
})
