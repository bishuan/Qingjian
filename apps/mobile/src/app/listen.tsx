import { router } from 'expo-router'
import { voiceName } from '../lib/tts/catalog'
import { type ComponentRef, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ambient } from '../components/Ambient'
import { Cover } from '../components/Cover'
import { Icon } from '../components/Icon'
import { Sheet } from '../components/Sheet'
import { Glass, Segmented } from '../components/ui'
import { useBook } from '../lib/queries'
import { checkCloud, useCloud } from '../lib/tts/cloudState'
import {
  chapterProgress,
  SLEEP_CHOICES,
  SPEEDS,
  speedLabel,
  timeLeft,
  type SleepChoice,
} from '../lib/tts/queue'
import {
  next,
  prev,
  setSleep,
  setSpeed,
  setVoice,
  stopListening,
  toggle,
  useTts,
  voices,
} from '../lib/tts/session'
import {
  CARD_CHROME,
  GAP,
  TITLE_HEIGHT,
  lineHeightOf,
  playerLayout,
  sentenceFontSize,
} from '../lib/tts/layout'
import { radius, type, usePalette } from '../theme'

/**
 * 播放页 (PRD F-TT-02, DRD §7.5): the cover in the middle, the sentence being
 * read in a white card of one fixed height, a waveform for the chapter (played part in the
 * primary colour, breathing while the next sentence is prepared), previous /
 * play-pause / next, speed, voice and the sleep timer.
 */
export default function ListenScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const book = useTts((s) => s.book)
  const items = useTts((s) => s.items)
  const index = useTts((s) => s.index)
  const state = useTts((s) => s.state)
  const speed = useTts((s) => s.speed)
  const voice = useTts((s) => s.voice)
  const sleep = useTts((s) => s.sleep)
  const sleepAt = useTts((s) => s.sleepAt)
  const { data: local } = useBook(book?.id ?? '', !!book)
  const [sheet, setSheet] = useState<null | 'voice' | 'timer'>(null)
  const [now, setNow] = useState(Date.now())

  // Whether the sync server's cloud voice can read (no request without a
  // server); subscribing re-renders the voice list when that changes.
  useCloud((s) => s.status.state)
  useEffect(() => {
    void checkCloud()
  }, [])
  // The session ended (closed from the notification): nothing to show.
  useEffect(() => {
    if (!book && router.canGoBack()) router.back()
  }, [book])
  useEffect(() => {
    if (!sleepAt) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [sleepAt])

  const sentence = items[index]
  const playing = state === 'playing' || state === 'loading'
  const progress = chapterProgress(items, index)
  const [area, setArea] = useState({ width: 0, height: 0 })
  const layout = playerLayout(area.height)
  // The text box inside the card: the screen's padding and the card's own.
  const fontSize = sentenceFontSize(
    sentence?.text ?? '',
    Math.max(0, area.width - 40 - 32),
    layout.card - CARD_CHROME,
  )
  const sentenceScroll = useRef<ComponentRef<typeof ScrollView>>(null)
  useEffect(() => {
    sentenceScroll.current?.scrollTo({ y: 0, animated: false })
  }, [index])
  const timerText =
    sleep === 'chapter'
      ? t('tts.timerChapterOn')
      : typeof sleep === 'number'
        ? t('tts.timerLeft', { time: timeLeft(sleepAt, now) })
        : t('tts.timers.off')

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }} testID="listen">
      <Ambient />
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <Pressable
          testID="listen-back"
          accessibilityRole="button"
          accessibilityLabel={t('common.back')}
          onPress={() => router.back()}
          style={styles.iconBtn}
          hitSlop={6}
        >
          <Icon name="down" size={26} color={p.text1} />
        </Pressable>
        <Text style={[type.title2, { color: p.text1, flex: 1, textAlign: 'center' }]}>{t('tts.title')}</Text>
        <View style={styles.iconBtn} />
      </View>
      {/* The upper part takes whatever height the controls leave: the cover
          shrinks (or goes) on a short screen, and the sentence card keeps one
          height for every sentence, so nothing below it ever moves. */}
      <View
        style={styles.top}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout
          setArea((a) =>
            Math.abs(a.width - width) < 1 && Math.abs(a.height - height) < 1 ? a : { width, height },
          )
        }}
        testID="listen-top"
      >
        {layout.cover ? (
          <View style={styles.cover}>
            {local ? (
              <Cover book={local} width={layout.cover} />
            ) : (
              <View style={{ height: Math.round(layout.cover * 1.5) }} />
            )}
          </View>
        ) : null}
        <View style={styles.titles}>
          <Text
            style={[type.title2, { color: p.text1, textAlign: 'center' }]}
            numberOfLines={1}
            testID="listen-title"
          >
            {book?.title ?? ''}
          </Text>
          <Text style={[type.footnote, { color: p.text2 }]} numberOfLines={1}>
            {sentence?.chapter ?? ''}
          </Text>
        </View>

        {/* The sentence being read, whole, on a white card (DRD §7.5.1): a
            long one gets smaller type, and scrolls inside the card if even
            that is not enough. */}
        <View
          style={[
            styles.card,
            { height: layout.card, backgroundColor: p.dark ? '#26272A' : '#FFFFFF', borderColor: p.line },
          ]}
          testID="listen-card"
        >
          <ScrollView
            ref={sentenceScroll}
            style={{ flex: 1 }}
            showsVerticalScrollIndicator={false}
            nestedScrollEnabled
          >
            <Text
              style={[styles.sentence, { color: p.text1, fontSize, lineHeight: lineHeightOf(fontSize) }]}
              testID="listen-sentence"
            >
              {sentence?.text ?? ''}
            </Text>
          </ScrollView>
          <View style={styles.cardFoot}>
            <Text style={[type.caption, { color: p.text3 }]} testID="listen-state">
              {t(`tts.states.${state}`)}
            </Text>
            <Text style={[type.caption, { color: p.text3 }]} testID="listen-position">
              {items.length ? `${index + 1} / ${items.length}` : ''}
            </Text>
          </View>
        </View>
      </View>

      {/* The controls keep their place at the bottom, above the gesture bar. */}
      <View style={[styles.bottom, { paddingBottom: insets.bottom + 8 }]} testID="listen-controls">
        <Waveform seed={book?.id ?? ''} progress={progress} breathing={state === 'loading'} />

        <View style={styles.controls}>
          <Control
            icon="prev"
            label={t('tts.prev')}
            onPress={prev}
            testID="listen-prev"
            disabled={index <= 0}
          />
          <Pressable
            testID="listen-toggle"
            accessibilityRole="button"
            accessibilityLabel={playing ? t('tts.pause') : t('tts.play')}
            accessibilityState={{ selected: playing }}
            onPress={toggle}
            style={({ pressed }) => [
              styles.play,
              { backgroundColor: pressed ? p.primaryPressed : p.primary },
            ]}
          >
            <Icon name={playing ? 'pause' : 'play'} size={30} color={p.onPrimary} />
          </Pressable>
          <Control
            icon="next"
            label={t('tts.next')}
            onPress={next}
            testID="listen-next"
            disabled={index >= items.length - 1}
          />
        </View>

        <View style={styles.speedRow}>
          <Text style={[type.footnote, { color: p.text2 }]}>{t('tts.speed')}</Text>
          <View style={{ flex: 1 }}>
            <Segmented<string>
              testID="listen-speed"
              value={String(speed)}
              onChange={(v) => setSpeed(Number(v))}
              options={SPEEDS.map((s) => ({ value: String(s), label: speedLabel(s) }))}
            />
          </View>
        </View>

        <View style={styles.settings}>
          <SettingTile
            icon="volume"
            title={t('tts.voice')}
            value={voiceName(t, voice)}
            onPress={() => setSheet('voice')}
            testID="listen-voice"
          />
          <SettingTile
            icon="timer"
            title={t('tts.timer')}
            value={timerText}
            onPress={() => setSheet('timer')}
            testID="listen-timer"
          />
        </View>

        <View style={styles.footer}>
          <Pressable testID="listen-reader" onPress={() => router.back()} hitSlop={8} style={styles.link}>
            <Text style={[type.callout, { color: p.primaryText, fontWeight: '600' }]}>
              {t('tts.toReader')}
            </Text>
          </Pressable>
          <Pressable
            testID="listen-stop"
            // The session ending takes the player away (the effect above): a
            // second router.back() here closed the book behind it too.
            onPress={stopListening}
            hitSlop={8}
            style={styles.link}
          >
            <Text style={[type.callout, { color: p.text2 }]}>{t('tts.close')}</Text>
          </Pressable>
        </View>
      </View>

      <Sheet
        visible={sheet === 'voice'}
        onClose={() => setSheet(null)}
        background={p.sheet}
        handle={p.line}
        testID="listen-voice-sheet"
      >
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          {voices().map((v) => (
            <Choice
              key={v.id}
              testID={`voice-${v.id}`}
              label={voiceName(t, v)}
              on={v.id === voice.id}
              onPress={() => {
                setVoice(v)
                setSheet(null)
              }}
            />
          ))}
          <Pressable
            testID="listen-manage-voices"
            onPress={() => {
              setSheet(null)
              router.push('/tts')
            }}
            style={styles.manage}
          >
            <Text style={[type.callout, { color: p.primaryText, fontWeight: '600' }]}>
              {t('tts.settings.packs')} ›
            </Text>
          </Pressable>
        </ScrollView>
      </Sheet>
      <Sheet
        visible={sheet === 'timer'}
        onClose={() => setSheet(null)}
        background={p.sheet}
        handle={p.line}
        testID="listen-timer-sheet"
      >
        <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          {SLEEP_CHOICES.map((c: SleepChoice) => (
            <Choice
              key={String(c)}
              testID={`timer-${c}`}
              label={
                c === 'off'
                  ? t('tts.timers.off')
                  : c === 'chapter'
                    ? t('tts.timers.chapter')
                    : t('tts.timers.minutes', { count: c })
              }
              on={c === sleep}
              onPress={() => {
                setSleep(c)
                setSheet(null)
              }}
            />
          ))}
        </View>
      </Sheet>
    </View>
  )
}

function Control({
  icon,
  label,
  onPress,
  testID,
  disabled,
}: {
  icon: string
  label: string
  onPress(): void
  testID: string
  disabled?: boolean
}) {
  const p = usePalette()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.ctl, { opacity: disabled ? 0.35 : pressed ? 0.6 : 1 }]}
    >
      <Icon name={icon} size={28} color={p.text1} />
    </Pressable>
  )
}

/** Voice or timer: a glass tile, title over its current value. */
function SettingTile({
  icon,
  title,
  value,
  onPress,
  testID,
}: {
  icon: string
  title: string
  value: string
  onPress(): void
  testID: string
}) {
  const p = usePalette()
  return (
    <Glass style={styles.tileGlass}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${title} ${value}`}
        onPress={onPress}
        style={({ pressed }) => [styles.tile, pressed && { backgroundColor: p.fill }]}
      >
        <Icon name={icon} size={20} color={p.text2} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[type.caption, { color: p.text2 }]} numberOfLines={1}>
            {title}
          </Text>
          <Text style={[type.callout, { color: p.text1 }]} numberOfLines={1} testID={`${testID}-value`}>
            {value}
          </Text>
        </View>
      </Pressable>
    </Glass>
  )
}

function Choice({
  label,
  on,
  onPress,
  testID,
}: {
  label: string
  on: boolean
  onPress(): void
  testID: string
}) {
  const p = usePalette()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.choice,
        { borderBottomColor: p.line },
        pressed && { backgroundColor: p.fill },
      ]}
    >
      <Text
        style={[type.body, { color: on ? p.primaryText : p.text1, fontWeight: on ? '600' : '400', flex: 1 }]}
      >
        {label}
      </Text>
      {on ? <Icon name="check" size={20} color={p.primaryText} /> : null}
    </Pressable>
  )
}

/** Bars of the chapter; the heard part in the primary colour (DRD §7.5.2). */
function Waveform({ seed, progress, breathing }: { seed: string; progress: number; breathing: boolean }) {
  const p = usePalette()
  const bars = useMemo(() => {
    let h = 2166136261
    for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
    return Array.from({ length: 48 }, (_, i) => {
      h = Math.imul(h ^ (i + 1), 16777619)
      const r = ((h >>> 0) % 1000) / 1000
      return 0.25 + 0.75 * Math.abs(Math.sin(i * 0.45 + r * 2)) * (0.55 + r * 0.45)
    })
  }, [seed])
  const pulse = useRef(new Animated.Value(1)).current
  useEffect(() => {
    if (!breathing) {
      pulse.setValue(1)
      return
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    )
    loop.start()
    return () => loop.stop()
  }, [breathing, pulse])
  const played = Math.round(progress * bars.length)
  return (
    <Animated.View
      style={[styles.wave, { opacity: pulse }]}
      accessibilityRole="progressbar"
      accessibilityLabel={`${Math.round(progress * 100)}%`}
      testID="listen-wave"
    >
      {bars.map((b, i) => (
        <View
          key={i}
          style={[styles.waveBar, { height: 6 + b * 30, backgroundColor: i < played ? p.primary : p.line }]}
        />
      ))}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  top: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
    paddingHorizontal: 20,
    justifyContent: 'center',
    gap: GAP,
  },
  cover: { alignItems: 'center' },
  titles: { height: TITLE_HEIGHT, alignItems: 'center', justifyContent: 'center', gap: 2 },
  card: {
    borderRadius: radius.l,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    gap: 8,
  },
  sentence: { fontFamily: 'serif' },
  cardFoot: { flexDirection: 'row', justifyContent: 'space-between', height: 16, alignItems: 'center' },
  bottom: { paddingHorizontal: 20, paddingTop: 8, gap: 12 },
  speedRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  settings: { flexDirection: 'row', gap: 12 },
  tileGlass: { flex: 1, overflow: 'hidden' },
  tile: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 36 },
  ctl: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  play: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
  wave: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 40 },
  waveBar: { width: 3, borderRadius: 2 },
  choice: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
  },
  manage: { paddingVertical: 14, paddingHorizontal: 4 },
  footer: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4 },
  link: { minHeight: 40, justifyContent: 'center' },
})
