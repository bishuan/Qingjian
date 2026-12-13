import {
  AiError,
  lessonSteps,
  nextCursor,
  shownSegments,
  type AiErrorKind,
  type AiLang,
  type LessonEvent,
  type LessonSegment,
} from '@qingjian/core'
import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../../components/Icon'
import { Bar } from '../../components/TeachPanel'
import { Button } from '../../components/ui'
import { useBook } from '../../lib/queries'
import { ensureScript, gradeAnswer } from '../../lib/teach/lesson'
import { Aborted } from '../../lib/teach/prep'
import { teachAi, teachStore, useTeachVersion } from '../../lib/teach/runner'
import type { Answer } from '../../lib/teach/store'
import { teachVoice } from '../../lib/teach/voice'
import { radius, type, usePalette, type Palette } from '../../theme'

const kindOf = (e: unknown): AiErrorKind =>
  e instanceof AiError ? e.kind : e instanceof Aborted ? 'unknown' : 'bad_response'

/**
 * 上课 (技术方案 §9.1): 开场 → for each part 讲解 → 提问 → the child answers →
 * 批改 (right or wrong, feedback, the right answer) → … → 总结 and the score.
 * Every step is saved, so leaving and coming back carries on where it was.
 */
export default function LessonScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t, i18n } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const lang: AiLang = i18n.language === 'en' ? 'en' : 'zh-CN'
  const version = useTeachVersion()
  const store = teachStore()
  const lesson = useMemo(() => store.lesson(id), [id, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const { data: book } = useBook(lesson?.bookId ?? '', !!lesson)
  const bookTitle = book?.title ?? ''
  const answers = useMemo(() => (lesson ? store.answers(lesson.id, lesson.attempt) : []), [lesson, store])

  // Opening the lesson starts it (or carries on with the attempt under way).
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    store.startLesson(id)
  }, [id, store])

  // The script: written by AI the first time the lesson is opened.
  const [writing, setWriting] = useState(false)
  const [writeError, setWriteError] = useState<AiErrorKind | null>(null)
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => () => ctl.current?.abort(), [])
  const write = () => {
    if (!lesson || lesson.script || writing || !book) return
    setWriting(true)
    setWriteError(null)
    ctl.current = new AbortController()
    ensureScript(store, lesson, teachAi(bookTitle, lang, ctl.current.signal))
      .catch((e: unknown) => {
        if (!ctl.current?.signal.aborted) setWriteError(kindOf(e))
      })
      .finally(() => setWriting(false))
  }
  useEffect(() => {
    if (lesson && lesson.status === 'active' && !lesson.script && !writeError) write()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson?.status, lesson?.script, book])

  const [typed, setTyped] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [grading, setGrading] = useState(false)
  const [gradeError, setGradeError] = useState<AiErrorKind | null>(null)
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)

  if (!lesson) return <View style={{ flex: 1, backgroundColor: p.bg }} />
  const script = lesson.script
  const cursor = lesson.cursor
  const n = script?.segments.length ?? 0
  const steps = script ? lessonSteps(script, cursor) : { done: 0, total: 1 }

  const move = (ev: LessonEvent) => {
    if (!script) return
    const next = nextCursor(script, cursor, ev)
    store.saveCursor(lesson.id, next)
    // Reaching the summary ends the lesson: its score counts from here on.
    if (next.step === 'summary' && lesson.status !== 'done') store.finishLesson(lesson.id)
  }
  const segment: LessonSegment | undefined = script?.segments[cursor.segment]
  const submit = () => {
    if (!segment || grading) return
    const response = segment.question.type === 'choice' ? (picked ?? '') : typed
    if (!response.trim()) return
    setGrading(true)
    setGradeError(null)
    ctl.current = new AbortController()
    gradeAnswer(store, lesson, cursor.segment, response, teachAi(bookTitle, lang, ctl.current.signal))
      .then(() => {
        setTyped('')
        setPicked(null)
        move('answered')
      })
      .catch((e: unknown) => {
        if (!ctl.current?.signal.aborted) setGradeError(kindOf(e))
      })
      .finally(() => setGrading(false))
  }
  const answerOf = (i: number): Answer | undefined => answers.find((a) => a.segment === i)
  const voice = teachVoice()

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: p.bg }} behavior="height">
      <View testID="lesson-page" style={[styles.top, { borderBottomColor: p.line }]}>
        <Text style={[type.caption, { color: p.text3 }]} numberOfLines={1}>
          {lesson.unitTitle} · {t('teach.lessonN', { n: lesson.idx + 1 })}
        </Text>
        <Text testID="lesson-title" style={[type.title2, { color: p.text1 }]} numberOfLines={2}>
          {lesson.title}
        </Text>
        <Bar p={p} value={steps.done / steps.total} />
      </View>

      <ScrollView
        ref={scroll}
        testID="lesson-scroll"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.body}
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
      >
        {!script ? (
          writeError ? (
            <View
              testID="lesson-write-error"
              style={[styles.card, { backgroundColor: p.surface, borderColor: p.line }]}
            >
              <Text style={[type.footnote, { color: p.dangerText }]}>
                {t('teach.writeFailed', { reason: t(`ai.errors.${writeError}`) })}
              </Text>
              <Button testID="lesson-write-retry" kind="secondary" label={t('teach.retry')} onPress={write} />
            </View>
          ) : (
            <View testID="lesson-writing" style={styles.writing}>
              <ActivityIndicator color={p.ai1} />
              <Text style={[type.footnote, { color: p.text2 }]}>{t('teach.writing')}</Text>
            </View>
          )
        ) : (
          <>
            {script.intro ? (
              <Bubble
                p={p}
                testID="lesson-intro"
                text={script.intro}
                voice={!!voice}
                label={t('teach.read')}
              />
            ) : null}
            {script.segments.slice(0, shownSegments(cursor, n)).map((s, i) => {
              const answer = answerOf(i)
              const asking = cursor.segment === i && cursor.step === 'question'
              const past = cursor.segment > i || cursor.step === 'summary' || cursor.step === 'done'
              const showQuestion = past || (cursor.segment === i && cursor.step !== 'explain')
              return (
                <View key={i} style={{ gap: 12 }}>
                  <Bubble
                    p={p}
                    testID={`lesson-explain-${i}`}
                    text={s.explain}
                    voice={!!voice}
                    label={t('teach.read')}
                  />
                  {showQuestion ? (
                    <View
                      testID={`lesson-question-${i}`}
                      style={[styles.card, { backgroundColor: p.aiWeak, borderColor: p.aiLine }]}
                    >
                      <Text style={[type.caption, { color: p.aiText, fontWeight: '600' }]}>
                        {t(`teach.types.${s.question.type}`)}
                      </Text>
                      <Text style={[type.body, { color: p.text1 }]}>{s.question.prompt}</Text>
                      {s.question.type === 'choice'
                        ? s.question.options.map((o, oi) => {
                            const letter = 'ABCDEFGH'[oi]!
                            const chosen = asking ? picked === letter : answer?.response === letter
                            const right = !asking && answer && s.question.answer === letter
                            return (
                              <Pressable
                                key={letter}
                                testID={`lesson-option-${letter}`}
                                accessibilityRole="button"
                                accessibilityState={{ selected: chosen, disabled: !asking }}
                                disabled={!asking || grading}
                                onPress={() => setPicked(letter)}
                                style={[
                                  styles.option,
                                  {
                                    borderColor: right ? p.primary : chosen ? p.ai1 : p.line,
                                    backgroundColor: chosen ? p.surface : 'transparent',
                                  },
                                ]}
                              >
                                <Text style={[type.callout, { color: p.text1, flex: 1 }]}>{o}</Text>
                                {right ? <Icon name="check" size={18} color={p.primaryText} /> : null}
                              </Pressable>
                            )
                          })
                        : null}
                    </View>
                  ) : null}
                  {answer && !asking ? <Feedback p={p} answer={answer} index={i} /> : null}
                </View>
              )
            })}
            {cursor.step === 'summary' || cursor.step === 'done' ? (
              <View
                testID="lesson-summary"
                style={[styles.card, { backgroundColor: p.surface, borderColor: p.line }]}
              >
                <Text style={[type.title2, { color: p.text1 }]}>{t('teach.summaryTitle')}</Text>
                {script.summary ? (
                  <Text style={[type.body, { color: p.text1 }]}>{script.summary}</Text>
                ) : null}
                {lesson.score >= 0 ? (
                  <Text
                    testID="lesson-score"
                    style={[type.callout, { color: p.primaryText, fontWeight: '600' }]}
                  >
                    {t('teach.lessonScore', { score: lesson.score })}
                  </Text>
                ) : null}
                <Text style={[type.caption, { color: p.text3 }]}>{t('teach.disclaimer')}</Text>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {script ? (
        <View
          testID="lesson-foot"
          style={[
            styles.foot,
            { borderTopColor: p.line, paddingBottom: insets.bottom + 12, backgroundColor: p.bg },
          ]}
        >
          {gradeError ? (
            <Text testID="lesson-grade-error" style={[type.footnote, { color: p.dangerText }]}>
              {t('teach.gradeFailed', { reason: t(`ai.errors.${gradeError}`) })}
            </Text>
          ) : null}
          {cursor.step === 'question' && segment ? (
            segment.question.type === 'choice' ? (
              <Button
                testID="lesson-submit"
                label={grading ? t('teach.grading') : t('teach.submit')}
                busy={grading}
                disabled={!picked}
                onPress={submit}
              />
            ) : (
              <View style={styles.inputRow}>
                <TextInput
                  testID="lesson-input"
                  value={typed}
                  onChangeText={setTyped}
                  placeholder={t('teach.placeholder')}
                  placeholderTextColor={p.text3}
                  multiline
                  editable={!grading}
                  style={[
                    type.body,
                    styles.input,
                    { color: p.text1, backgroundColor: p.surface, borderColor: p.line },
                  ]}
                />
                <Pressable
                  testID="lesson-submit"
                  accessibilityRole="button"
                  accessibilityLabel={t('teach.submit')}
                  disabled={grading || !typed.trim()}
                  onPress={submit}
                  style={[
                    styles.send,
                    { backgroundColor: p.ai1, opacity: grading || !typed.trim() ? 0.45 : 1 },
                  ]}
                >
                  {grading ? (
                    <ActivityIndicator color={p.aiOn} />
                  ) : (
                    <Icon name="send" size={20} color={p.aiOn} />
                  )}
                </Pressable>
              </View>
            )
          ) : cursor.step === 'summary' || cursor.step === 'done' ? (
            <Button
              testID="lesson-finish"
              label={t('teach.finish')}
              onPress={() => {
                if (cursor.step === 'summary') move('next')
                router.back()
              }}
            />
          ) : (
            <Button
              testID="lesson-next"
              label={
                cursor.step === 'feedback' && cursor.segment + 1 >= n
                  ? t('teach.toSummary')
                  : t('teach.nextStep')
              }
              onPress={() => move('next')}
            />
          )}
        </View>
      ) : null}
    </KeyboardAvoidingView>
  )
}

/** A piece of the lecture, with 朗读 when a voice is plugged in (lib/teach/voice.ts). */
function Bubble({
  p,
  text,
  testID,
  voice,
  label,
}: {
  p: Palette
  text: string
  testID: string
  voice: boolean
  label: string
}) {
  return (
    <View testID={testID} style={[styles.bubble, { borderLeftColor: p.ai1 }]}>
      <Text selectable style={[type.body, { color: p.text1 }]}>
        {text}
      </Text>
      {voice ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={() => void teachVoice()?.speak(text)}
          style={styles.read}
          hitSlop={8}
        >
          <Icon name="volume" size={18} color={p.text2} />
        </Pressable>
      ) : null}
    </View>
  )
}

function Feedback({ p, answer, index }: { p: Palette; answer: Answer; index: number }) {
  const { t } = useTranslation()
  return (
    <View
      testID={`lesson-feedback-${index}`}
      accessibilityLabel={answer.correct ? 'lesson-feedback-correct' : 'lesson-feedback-wrong'}
      style={[
        styles.card,
        {
          backgroundColor: answer.correct ? p.primaryWeak : p.dark ? 'rgba(229,115,115,.14)' : '#FBEAEA',
          borderColor: 'transparent',
        },
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Icon
          name={answer.correct ? 'check' : 'info'}
          size={18}
          color={answer.correct ? p.primaryText : p.dangerText}
        />
        <Text
          testID={answer.correct ? 'lesson-correct' : 'lesson-wrong'}
          style={[
            type.callout,
            { color: answer.correct ? p.primaryText : p.dangerText, fontWeight: '600', flex: 1 },
          ]}
        >
          {answer.correct ? t('teach.correct') : t('teach.wrong')}
        </Text>
        <Text style={[type.footnote, { color: p.text2 }]}>{t('teach.score', { score: answer.score })}</Text>
      </View>
      <Text style={[type.footnote, { color: p.text2 }]}>
        {t('teach.yourAnswer')}：{answer.response}
      </Text>
      {answer.feedback ? (
        <Text testID={`lesson-feedback-text-${index}`} style={[type.body, { color: p.text1 }]}>
          {answer.feedback}
        </Text>
      ) : null}
      {answer.answer ? (
        <Text
          testID={`lesson-answer-${index}`}
          style={[type.footnote, { color: p.text1, fontWeight: '600' }]}
        >
          {t('teach.answerIs', { answer: answer.answer })}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  top: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  body: { padding: 20, gap: 14 },
  writing: { alignItems: 'center', gap: 10, paddingVertical: 40 },
  card: { borderWidth: 1, borderRadius: radius.m, padding: 14, gap: 8 },
  bubble: { borderLeftWidth: 3, paddingLeft: 12, gap: 6 },
  read: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    borderRadius: radius.s,
    borderWidth: 1.5,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  foot: { paddingHorizontal: 16, paddingTop: 10, gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderRadius: radius.m,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  send: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
})
