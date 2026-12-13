import {
  AI_COMMANDS,
  AI_STYLES,
  AiConversation,
  type AiCommand,
  type AiExchange,
  type AiLang,
} from '@qingjian/core'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentRef,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { askDirect, isConfigured, useAiConfig } from '../lib/ai'
import type { BookSection } from '../lib/teach/store'
import { radius, type, usePalette, type Palette } from '../theme'
import { Icon } from './Icon'
import { Sheet } from './Sheet'
import { TeachPanel } from './TeachPanel'

/** AI 助读's height as a share of the window (within the 78% bound). */
export const AI_SHEET_FILL = 0.74

/** What AI 助读 was opened on: a selection, a highlight or the page. */
export interface AiTarget {
  id: number
  quote: string
  chapter: string
  locator: string
  position: number
  autoRun?: AiCommand
}

/** 教学 in the sheet: the book and what the reading page offers it. */
export interface AiTeach {
  bookId: string
  readBook(onProgress: (done: number, total: number) => void): Promise<BookSection[]>
  onOpenCourse(): void
  onOpenLesson(lessonId: string): void
}

export type AiMode = 'guide' | 'teach'

/**
 * AI 助读 in a bottom sheet (PRD §4.4): the quoted passage, quick commands,
 * the streamed conversation with follow-ups, and 存为笔记 / 记为灵感 on each
 * answer. Requests go from the phone straight to the user's endpoint. With
 * `teach`, a switch at the top turns the sheet into 教学 (TeachPanel).
 */
export function AiSheet({
  visible,
  target,
  bookTitle,
  chapterText,
  onSaveNote,
  onSaveIdea,
  onClose,
  onOpenSettings,
  teach,
}: {
  visible: boolean
  target: AiTarget | null
  bookTitle: string
  teach?: AiTeach
  /** Asks the reading page for the chapter's text (only when 仅发送选中内容 is off). */
  chapterText(): Promise<string>
  onSaveNote(answer: string): void
  onSaveIdea(answer: string): void
  onClose(): void
  onOpenSettings(): void
}) {
  const p = usePalette()
  const { t } = useTranslation()
  const [mode, setMode] = useState<AiMode>('guide')
  // A new target from a selection or 带读本章 is about the passage: 助读.
  const [seen, setSeen] = useState(target?.id)
  if (target?.id !== seen) {
    setSeen(target?.id)
    if (target?.autoRun) setMode('guide')
  }
  const modeSwitch = teach ? <ModeSwitch mode={mode} onChange={setMode} /> : undefined
  // A fixed height (not sized by its content) so the question field stays at
  // the bottom, above the gesture bar and the keyboard (see lib/sheet.ts).
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      background={p.sheet}
      handle={p.line}
      testID="ai-sheet"
      fill={AI_SHEET_FILL}
    >
      {teach && mode === 'teach' ? (
        <View style={{ flex: 1 }}>
          <View style={styles.head}>
            <AiMark />
            {modeSwitch}
            <View style={{ flex: 1 }} />
            <Pressable
              testID="ai-close"
              accessibilityRole="button"
              accessibilityLabel={t('common.close')}
              onPress={onClose}
              hitSlop={8}
              style={styles.iconBtn}
            >
              <Icon name="x" size={22} color={p.text2} />
            </Pressable>
          </View>
          <TeachPanel
            bookId={teach.bookId}
            bookTitle={bookTitle}
            readBook={teach.readBook}
            onOpenSettings={onOpenSettings}
            onOpenCourse={teach.onOpenCourse}
            onOpenLesson={teach.onOpenLesson}
          />
        </View>
      ) : null}
      {/* 助读 stays mounted (hidden) while 教学 shows, so switching back keeps the conversation. */}
      {target ? (
        <View style={mode === 'teach' && teach ? styles.hidden : styles.fill}>
          <Conversation
            key={target.id}
            modeSwitch={modeSwitch}
            target={target}
            bookTitle={bookTitle}
            chapterText={chapterText}
            onSaveNote={onSaveNote}
            onSaveIdea={onSaveIdea}
            onClose={onClose}
            onOpenSettings={onOpenSettings}
          />
        </View>
      ) : null}
    </Sheet>
  )
}

function Conversation({
  target,
  bookTitle,
  chapterText,
  onSaveNote,
  onSaveIdea,
  onClose,
  onOpenSettings,
  modeSwitch,
}: {
  modeSwitch?: ReactNode
  target: AiTarget
  bookTitle: string
  chapterText(): Promise<string>
  onSaveNote(answer: string): void
  onSaveIdea(answer: string): void
  onClose(): void
  onOpenSettings(): void
}) {
  const { t, i18n } = useTranslation()
  const p = usePalette()
  const cfg = useAiConfig()
  const configured = isConfigured(cfg)
  const lang: AiLang = i18n.language === 'en' ? 'en' : 'zh-CN'

  const [chapter, setChapter] = useState<string | null>(cfg.selectionOnly ? '' : null)
  useEffect(() => {
    if (chapter !== null) return
    void chapterText()
      .catch(() => '')
      .then((text) => setChapter(text))
  }, [chapter, chapterText])

  const conv = useMemo(
    () =>
      chapter === null
        ? null
        : new AiConversation(
            askDirect,
            { bookTitle, chapter: target.chapter, quote: target.quote, chapterText: chapter || undefined },
            { lang, style: cfg.style },
          ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chapter === null],
  )
  useEffect(() => conv?.setStyle(cfg.style), [conv, cfg.style])
  useEffect(() => () => conv?.stop(), [conv])
  const empty = useRef<readonly AiExchange[]>([]).current
  const exchanges = useSyncExternalStore(
    conv?.subscribe ?? (() => () => {}),
    conv?.getSnapshot ?? (() => empty),
  )
  const busy = exchanges.some((x) => x.status === 'waiting' || x.status === 'streaming')

  const autoRan = useRef(false)
  useEffect(() => {
    if (conv && target.autoRun && configured && !autoRan.current) {
      autoRan.current = true
      void conv.ask({ command: target.autoRun })
    }
  }, [conv, target.autoRun, configured])

  const [question, setQuestion] = useState('')
  const send = () => {
    if (!conv || !question.trim() || busy) return
    void conv.ask({ question: question.trim() })
    setQuestion('')
  }
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.head}>
        <AiMark />
        {modeSwitch ? (
          <>
            {modeSwitch}
            <View style={{ flex: 1 }} />
          </>
        ) : (
          <Text style={[type.title2, { color: p.text1, flex: 1 }]}>{t('ai.title')}</Text>
        )}
        <Pressable
          testID="ai-close"
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
          onPress={onClose}
          hitSlop={8}
          style={styles.iconBtn}
        >
          <Icon name="x" size={22} color={p.text2} />
        </Pressable>
      </View>
      <View style={[styles.styles, { backgroundColor: p.fill }]} accessibilityLabel={t('ai.style')}>
        {AI_STYLES.map((st) => {
          const on = cfg.style === st
          return (
            <Pressable
              key={st}
              testID={`ai-style-${st}`}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => cfg.setStyle(st)}
              style={[styles.style, on && { backgroundColor: p.dark ? '#3A3B40' : '#FFFFFF', elevation: 1 }]}
            >
              <Text
                style={[type.footnote, { color: on ? p.text1 : p.text2, fontWeight: on ? '600' : '400' }]}
              >
                {t(`ai.styles.${st}`)}
              </Text>
            </Pressable>
          )
        })}
      </View>

      <ScrollView
        ref={scroll}
        testID="ai-scroll"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.body}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
      >
        {target.quote ? (
          <View style={{ gap: 6 }}>
            <Text style={[type.caption, { color: p.text3 }]}>{t('ai.quote')}</Text>
            <Text
              testID="ai-quote"
              style={[styles.quote, { borderLeftColor: p.ai1, color: p.text1 }]}
              numberOfLines={5}
            >
              {target.quote}
            </Text>
          </View>
        ) : (
          <Text testID="ai-no-quote" style={[type.footnote, { color: p.text2 }]}>
            {t('ai.noQuote')}
            {target.chapter ? ` · ${target.chapter}` : ''}
          </Text>
        )}

        {!configured ? (
          <View
            testID="ai-not-configured"
            style={[styles.setup, { backgroundColor: p.aiWeak, borderColor: p.aiLine }]}
          >
            <Text style={[type.callout, { color: p.text1, fontWeight: '600' }]}>
              {t('ai.notConfiguredTitle')}
            </Text>
            <Text style={[type.footnote, { color: p.text2 }]}>{t('ai.notConfiguredDesc')}</Text>
            <Text style={[type.caption, { color: p.text3 }]}>{t('ai.settings.network')}</Text>
            <Pressable
              testID="ai-open-settings"
              accessibilityRole="button"
              onPress={onOpenSettings}
              style={[styles.primary, { backgroundColor: p.primary }]}
            >
              <Text style={[type.callout, { color: p.onPrimary, fontWeight: '600' }]}>
                {t('ai.openSettings')}
              </Text>
            </Pressable>
          </View>
        ) : null}

        <View style={styles.chips}>
          {AI_COMMANDS.map((c) => {
            const disabled = busy || !configured || !conv
            return (
              <Pressable
                key={c}
                testID={`ai-cmd-${c}`}
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={() => void conv?.ask({ command: c })}
                style={[
                  styles.chip,
                  { backgroundColor: p.aiWeak, borderColor: p.aiLine, opacity: disabled ? 0.5 : 1 },
                ]}
              >
                <Text style={[type.footnote, { color: p.aiText, fontWeight: '500' }]}>
                  {t(`ai.commands.${c}`)}
                </Text>
              </Pressable>
            )
          })}
        </View>
        {cfg.selectionOnly && exchanges.some((x) => 'command' in x.ask && x.ask.command === 'summary') ? (
          <Text style={[type.caption, { color: p.text2 }]}>{t('ai.summaryHint')}</Text>
        ) : null}

        {exchanges.map((x, i) => (
          <View key={x.id} style={{ gap: 8 }}>
            <View style={[styles.ask, { backgroundColor: p.fill }]}>
              <Text testID="ai-ask" style={[type.callout, { color: p.text1 }]}>
                {'command' in x.ask ? t(`ai.commands.${x.ask.command}`) : x.ask.question}
              </Text>
            </View>
            <View
              testID="ai-answer"
              accessibilityLabel={`ai-answer-${x.status}`}
              style={[styles.answer, { borderLeftColor: p.aiLine }]}
            >
              {x.status === 'waiting' ? (
                <Dots p={p} label={t('ai.thinking')} />
              ) : x.answer ? (
                <Text
                  selectable
                  testID={
                    x.status === 'done'
                      ? 'ai-answer-text'
                      : x.status === 'streaming'
                        ? 'ai-answer-partial'
                        : undefined
                  }
                  style={[type.body, { color: p.text1 }]}
                >
                  {plain(x.answer)}
                </Text>
              ) : null}
              {x.status === 'error' ? (
                <View
                  testID="ai-error"
                  style={[styles.error, { backgroundColor: p.dark ? 'rgba(229,115,115,.14)' : '#FBEAEA' }]}
                >
                  <Icon name="info" size={16} color={p.dangerText} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[type.footnote, { color: p.dangerText, fontWeight: '600' }]}>
                      {t(`ai.errors.${x.error?.kind ?? 'unknown'}`)}
                    </Text>
                    {x.error?.message && x.error.message !== x.error.kind ? (
                      <Text style={[type.caption, { color: p.text2 }]} numberOfLines={3}>
                        {x.error.message}
                      </Text>
                    ) : null}
                  </View>
                  {i === exchanges.length - 1 ? (
                    <Pressable
                      testID="ai-retry"
                      accessibilityRole="button"
                      onPress={() => void conv?.retry()}
                      style={styles.retry}
                    >
                      <Text style={[type.footnote, { color: p.primaryText, fontWeight: '600' }]}>
                        {t('ai.retry')}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
              {x.status === 'stopped' && i === exchanges.length - 1 ? (
                <Pressable
                  testID="ai-retry"
                  accessibilityRole="button"
                  onPress={() => void conv?.retry()}
                  style={styles.retry}
                >
                  <Text style={[type.footnote, { color: p.primaryText, fontWeight: '600' }]}>
                    {t('ai.retry')}
                  </Text>
                </Pressable>
              ) : null}
              {x.status === 'done' && x.answer ? (
                <View style={styles.acts}>
                  <Action
                    testID="ai-save-note"
                    icon="note"
                    label={t('ai.saveNote')}
                    p={p}
                    onPress={() => onSaveNote(x.answer)}
                  />
                  <Action
                    testID="ai-save-idea"
                    icon="bulb"
                    label={t('ai.saveIdea')}
                    p={p}
                    onPress={() => onSaveIdea(x.answer)}
                  />
                  <Text style={[type.caption, { color: p.text3, flex: 1, textAlign: 'right' }]}>
                    {t('ai.disclaimer')}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        ))}
      </ScrollView>

      <View testID="ai-foot" style={[styles.foot, { borderTopColor: p.line }]}>
        <TextInput
          testID="ai-input"
          value={question}
          onChangeText={setQuestion}
          placeholder={t('ai.placeholder')}
          placeholderTextColor={p.text3}
          editable={configured}
          multiline
          onSubmitEditing={send}
          blurOnSubmit
          style={[
            type.body,
            styles.input,
            { color: p.text1, backgroundColor: p.surface, borderColor: p.line },
          ]}
        />
        <Pressable
          testID={busy ? 'ai-stop' : 'ai-send'}
          accessibilityRole="button"
          accessibilityLabel={t(busy ? 'ai.stop' : 'ai.send')}
          disabled={!busy && (!question.trim() || !configured)}
          onPress={busy ? () => conv?.stop() : send}
          style={[
            styles.send,
            { backgroundColor: p.ai1, opacity: !busy && (!question.trim() || !configured) ? 0.45 : 1 },
          ]}
        >
          <Icon name={busy ? 'pause' : 'send'} size={20} color={p.aiOn} />
        </Pressable>
      </View>
      {/* Marks the bottom edge of the question row for the E2E check that the
          whole row is on screen as soon as the sheet opens. */}
      <View testID="ai-foot-end" collapsable={false} style={styles.footEnd} />
    </View>
  )
}

/** 助读 | 教学 at the top of the sheet. */
function ModeSwitch({ mode, onChange }: { mode: AiMode; onChange(m: AiMode): void }) {
  const { t } = useTranslation()
  const p = usePalette()
  return (
    <View style={[styles.modes, { backgroundColor: p.fill }]} accessibilityRole="tablist">
      {(['guide', 'teach'] as const).map((m) => {
        const on = mode === m
        return (
          <Pressable
            key={m}
            testID={`ai-mode-${m}`}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(m)}
            style={[styles.mode, on && { backgroundColor: p.dark ? '#3A3B40' : '#FFFFFF', elevation: 1 }]}
          >
            <Text style={[type.callout, { color: on ? p.text1 : p.text2, fontWeight: on ? '600' : '400' }]}>
              {t(`teach.mode.${m}`)}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

/** The AI mark: sparkles on the celadon→periwinkle gradient, dark ink (DRD AI tokens). */
function AiMark() {
  const p = usePalette()
  return (
    <View style={styles.mark}>
      <Svg width={28} height={28} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="qjAi" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={p.ai1} />
            <Stop offset="1" stopColor={p.ai2} />
          </LinearGradient>
        </Defs>
        <Rect width={28} height={28} rx={9} fill="url(#qjAi)" />
      </Svg>
      <Icon name="sparkles" size={18} color={p.aiOn} />
    </View>
  )
}

/** 三点加载动画 (F-AI-09). */
function Dots({ p, label }: { p: Palette; label: string }) {
  const v = useRef(new Animated.Value(0)).current
  useEffect(() => {
    const loop = Animated.loop(
      Animated.timing(v, { toValue: 1, duration: 1100, easing: Easing.linear, useNativeDriver: true }),
    )
    loop.start()
    return () => loop.stop()
  }, [v])
  const colors = [p.ai1, '#7FABBF', p.ai2]
  return (
    <View testID="ai-thinking" accessibilityLabel={label} style={styles.dots}>
      {colors.map((c, i) => (
        <Animated.View
          key={i}
          style={[
            styles.dot,
            {
              backgroundColor: c,
              opacity: v.interpolate({
                inputRange: [0, 0.2 + i * 0.15, 0.4 + i * 0.15, 1],
                outputRange: [0.4, 1, 0.4, 0.4],
                extrapolate: 'clamp',
              }),
            },
          ]}
        />
      ))}
    </View>
  )
}

function Action(props: { testID: string; icon: string; label: string; p: Palette; onPress(): void }) {
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      onPress={props.onPress}
      style={({ pressed }) => [styles.action, { borderColor: props.p.line, opacity: pressed ? 0.6 : 1 }]}
    >
      <Icon name={props.icon} size={18} color={props.p.text1} />
      <Text style={[type.footnote, { color: props.p.text1 }]}>{props.label}</Text>
    </Pressable>
  )
}

/** The answer as plain text: **bold** and # heading markers dropped, lists kept. */
export const plain = (md: string): string =>
  md
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ')

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, paddingBottom: 8 },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  mark: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  fill: { flex: 1 },
  hidden: { display: 'none' },
  modes: { flexDirection: 'row', height: 36, borderRadius: 10, padding: 2, width: 168 },
  mode: { flex: 1, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  styles: { flexDirection: 'row', marginHorizontal: 20, height: 34, borderRadius: 10, padding: 2 },
  style: { flex: 1, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16, gap: 12 },
  quote: { borderLeftWidth: 3, paddingLeft: 12, fontFamily: 'serif', fontSize: 15, lineHeight: 24 },
  setup: { borderWidth: 1, borderRadius: radius.m, padding: 14, gap: 6, alignItems: 'flex-start' },
  primary: {
    minHeight: 40,
    borderRadius: radius.s,
    paddingHorizontal: 16,
    justifyContent: 'center',
    marginTop: 4,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { height: 34, borderRadius: 17, paddingHorizontal: 14, justifyContent: 'center', borderWidth: 1 },
  ask: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    borderRadius: 14,
    borderBottomRightRadius: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  answer: { borderLeftWidth: 2, paddingLeft: 12, gap: 8 },
  error: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', borderRadius: radius.m, padding: 10 },
  retry: { minHeight: 32, paddingHorizontal: 10, justifyContent: 'center', alignSelf: 'flex-start' },
  acts: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: radius.s,
    borderWidth: 1,
  },
  dots: { flexDirection: 'row', gap: 6, paddingVertical: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  foot: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footEnd: { height: 1 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 110,
    borderRadius: radius.m,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  send: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
})
