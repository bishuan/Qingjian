import { router } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ambient } from '../components/Ambient'
import { Cover } from '../components/Cover'
import { Icon } from '../components/Icon'
import { Sheet } from '../components/Sheet'
import { Glass, Segmented } from '../components/ui'
import { useBook } from '../lib/queries'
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
import { radius, type, usePalette } from '../theme'

/**
 * 播放页 (PRD F-TT-02, DRD §7.5): the cover in the middle, the sentence being
 * read in a white card, a waveform for the chapter (played part in the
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
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 24 }]}>
        <View style={styles.cover}>
          {local ? <Cover book={local} width={168} /> : <View style={{ height: 252 }} />}
        </View>
        <View style={{ alignItems: 'center', gap: 2 }}>
          <Text
            style={[type.title2, { color: p.text1, textAlign: 'center' }]}
            numberOfLines={2}
            testID="listen-title"
          >
            {book?.title ?? ''}
          </Text>
          <Text style={[type.footnote, { color: p.text2 }]} numberOfLines={1}>
            {sentence?.chapter ?? ''}
          </Text>
        </View>

        {/* The sentence being read, whole, on a white card (DRD §7.5.1). */}
        <View style={[styles.card, { backgroundColor: p.dark ? '#26272A' : '#FFFFFF', borderColor: p.line }]}>
          <Text style={[styles.sentence, { color: p.text1 }]} testID="listen-sentence">
            {sentence?.text ?? ''}
          </Text>
          <View style={styles.cardFoot}>
            <Text style={[type.caption, { color: p.text3 }]} testID="listen-state">
              {t(`tts.states.${state}`)}
            </Text>
            <Text style={[type.caption, { color: p.text3 }]} testID="listen-position">
              {items.length ? `${index + 1} / ${items.length}` : ''}
            </Text>
          </View>
        </View>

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

        <View style={{ gap: 8 }}>
          <Text style={[type.footnote, { color: p.text2 }]}>{t('tts.speed')}</Text>
          <Segmented<string>
            testID="listen-speed"
            value={String(speed)}
            onChange={(v) => setSpeed(Number(v))}
            options={SPEEDS.map((s) => ({ value: String(s), label: speedLabel(s) }))}
          />
        </View>

        <Glass style={{ overflow: 'hidden' }}>
          <SettingRow
            icon="volume"
            title={t('tts.voice')}
            value={t(`tts.voices.${voice.label}`)}
            onPress={() => setSheet('voice')}
            testID="listen-voice"
          />
          <SettingRow
            icon="timer"
            title={t('tts.timer')}
            value={timerText}
            onPress={() => setSheet('timer')}
            testID="listen-timer"
            last
          />
        </Glass>

        <View style={styles.footer}>
          <Pressable testID="listen-reader" onPress={() => router.back()} hitSlop={8} style={styles.link}>
            <Text style={[type.callout, { color: p.primaryText, fontWeight: '600' }]}>
              {t('tts.toReader')}
            </Text>
          </Pressable>
          <Pressable
            testID="listen-stop"
            onPress={() => {
              stopListening()
              router.back()
            }}
            hitSlop={8}
            style={styles.link}
          >
            <Text style={[type.callout, { color: p.text2 }]}>{t('tts.close')}</Text>
          </Pressable>
        </View>
      </ScrollView>

      <Sheet
        visible={sheet === 'voice'}
        onClose={() => setSheet(null)}
        background={p.glassStrong}
        handle={p.line}
        testID="listen-voice-sheet"
      >
        <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8 }}>
          {voices().map((v) => (
            <Choice
              key={v.id}
              testID={`voice-${v.id}`}
              label={t(`tts.voices.${v.label}`)}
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
        background={p.glassStrong}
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

function SettingRow({
  icon,
  title,
  value,
  onPress,
  testID,
  last,
}: {
  icon: string
  title: string
  value: string
  onPress(): void
  testID: string
  last?: boolean
}) {
  const p = usePalette()
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { borderBottomColor: p.line, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth },
        pressed && { backgroundColor: p.fill },
      ]}
    >
      <Icon name={icon} size={20} color={p.text2} />
      <Text style={[type.body, { color: p.text1, flex: 1 }]}>{title}</Text>
      <Text style={[type.callout, { color: p.text2 }]} numberOfLines={1} testID={`${testID}-value`}>
        {value}
      </Text>
    </Pressable>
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
  body: { paddingHorizontal: 20, gap: 18, paddingTop: 8 },
  cover: { alignItems: 'center', paddingTop: 4 },
  card: {
    borderRadius: radius.l,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    gap: 10,
    minHeight: 112,
  },
  sentence: { fontSize: 18, lineHeight: 30, fontFamily: 'serif' },
  cardFoot: { flexDirection: 'row', justifyContent: 'space-between' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 36 },
  ctl: { width: 52, height: 52, alignItems: 'center', justifyContent: 'center' },
  play: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
  wave: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', height: 40 },
  waveBar: { width: 3, borderRadius: 2 },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16 },
  choice: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 4,
  },
  manage: { paddingVertical: 14, paddingHorizontal: 4 },
  footer: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4 },
  link: { minHeight: 44, justifyContent: 'center' },
})
