import type { QueryClient } from '@tanstack/react-query'
import { SYSTEM_VOICE, voiceById, voiceName } from '../lib/tts/catalog'
import { router, usePathname } from 'expo-router'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, Text, ToastAndroid, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { lib } from '../lib/db/expo'
import { refreshLibrary, useBook } from '../lib/queries'
import { setProgressSink, stopListening, toggle, useTts } from '../lib/tts/session'
import { type, usePalette } from '../theme'
import { Cover } from './Cover'
import { Icon } from './Icon'

/**
 * Everything 听书 shows outside its own screen: the mini player (F-TT-06, a
 * capsule at the bottom of the App: above the tab bar on the tabs, above
 * the footer in the reader), the toasts of the session, and listening
 * progress written to the library.
 */
export function TtsHost({ queryClient }: { queryClient: QueryClient }) {
  const { t } = useTranslation()
  const notice = useTts((s) => s.notice)

  useEffect(() => {
    setProgressSink((bookId, body) => {
      try {
        lib().saveProgress(bookId, body)
        refreshLibrary(queryClient)
      } catch (e) {
        console.warn(`[tts] progress: ${e instanceof Error ? e.message : String(e)}`)
      }
    })
    return () => setProgressSink(null)
  }, [queryClient])

  useEffect(() => {
    if (!notice) return
    const text = t(`tts.notices.${notice.key}`, {
      reason: notice.reason ? t(`tts.cloudReasons.${notice.reason}`) : '',
      voice: notice.voice ? voiceName(t, voiceById(notice.voice) ?? SYSTEM_VOICE) : '',
    })
    ToastAndroid.show(text, notice.reason ? ToastAndroid.LONG : ToastAndroid.SHORT)
  }, [notice, t])

  return <MiniBar />
}

const TABS = new Set(['/', '/notes', '/ideas', '/settings'])

function MiniBar() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const path = usePathname()
  const book = useTts((s) => s.book)
  const sentence = useTts((s) => s.items[s.index])
  const state = useTts((s) => s.state)
  const hidden = useTts((s) => s.miniHidden)
  const { data: local } = useBook(book?.id ?? '', !!book)

  if (
    !book ||
    hidden ||
    path === '/listen' ||
    path.startsWith('/comic') ||
    path.startsWith('/sync') ||
    path === '/ai'
  )
    return null
  const bottom = TABS.has(path)
    ? insets.bottom + 49 + 10
    : path.startsWith('/read')
      ? insets.bottom + 28
      : insets.bottom + 12
  const playing = state === 'playing' || state === 'loading'

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom }]}>
      <Pressable
        testID="tts-mini"
        accessibilityRole="button"
        accessibilityLabel={t('tts.title')}
        onPress={() => router.push('/listen')}
        style={[
          styles.bar,
          {
            backgroundColor: p.glassStrong,
            borderColor: p.glassBorder,
            shadowColor: p.dark ? '#000' : '#1E3C37',
          },
        ]}
      >
        {local ? (
          <Cover book={local} width={30} />
        ) : (
          <View style={[styles.coverStub, { backgroundColor: p.fill }]}>
            <Icon name="headphones" size={16} color={p.text2} />
          </View>
        )}
        <View style={{ flex: 1, gap: 1 }}>
          <Text
            style={[type.footnote, { color: p.text1, fontWeight: '600' }]}
            numberOfLines={1}
            testID="tts-mini-text"
          >
            {sentence?.text ?? book.title}
          </Text>
          <Text style={[type.caption, { color: p.text2 }]} numberOfLines={1}>
            {[book.title, sentence?.chapter].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <Pressable
          testID="tts-mini-toggle"
          accessibilityRole="button"
          accessibilityLabel={playing ? t('tts.pause') : t('tts.play')}
          accessibilityState={{ selected: playing }}
          onPress={toggle}
          hitSlop={4}
          style={[styles.btn, { backgroundColor: p.primary }]}
        >
          <Icon name={playing ? 'pause' : 'play'} size={20} color={p.onPrimary} />
        </Pressable>
        <Pressable
          testID="tts-mini-close"
          accessibilityRole="button"
          accessibilityLabel={t('tts.close')}
          onPress={stopListening}
          hitSlop={4}
          style={styles.btn}
        >
          <Icon name="x" size={20} color={p.text2} />
        </Pressable>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, right: 12 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 10,
    paddingRight: 6,
    paddingVertical: 6,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth * 2,
    shadowOpacity: 0.16,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  coverStub: { width: 30, height: 45, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  btn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
})
