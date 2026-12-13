import { prepRequestEstimate, type AiLang } from '@qingjian/core'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { isConfigured, useAiConfig } from '../lib/ai'
import { pausePrep, startPrep, teachStore, useCourse, useTeachVersion } from '../lib/teach/runner'
import type { BookSection } from '../lib/teach/store'
import { radius, type, usePalette, type Palette } from '../theme'
import { Icon } from './Icon'

/**
 * 教学 in the AI sheet (技术方案 §9.1): 备课 for the book (read on the phone,
 * confirmed, then run by AI in the background with its progress), and once
 * the course is ready, where the child is and 继续上课.
 */
export function TeachPanel({
  bookId,
  bookTitle,
  readBook,
  onOpenSettings,
  onOpenCourse,
  onOpenLesson,
}: {
  bookId: string
  bookTitle: string
  /** Reads the whole book's text from the reading page. */
  readBook(onProgress: (done: number, total: number) => void): Promise<BookSection[]>
  onOpenSettings(): void
  onOpenCourse(): void
  onOpenLesson(lessonId: string): void
}) {
  const { t, i18n } = useTranslation()
  const p = usePalette()
  const cfg = useAiConfig()
  const configured = isConfigured(cfg)
  const lang: AiLang = i18n.language === 'en' ? 'en' : 'zh-CN'
  const { summary, preparing } = useCourse(bookId)
  const version = useTeachVersion()
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null)
  const [problem, setProblem] = useState('')

  const lessons = useMemo(
    () => (summary?.course.status === 'ready' ? teachStore().lessons(bookId) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bookId, summary?.course.status, version],
  )
  const chunkCount = useMemo(
    () => (summary ? teachStore().chunks(bookId).length : 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bookId, summary?.course.createdAt],
  )

  const prepare = async () => {
    setProblem('')
    setReading({ done: 0, total: 1 })
    try {
      const sections = await readBook((done, total) => setReading({ done, total }))
      if (!sections.length) {
        setProblem(t('teach.noText'))
        return
      }
      teachStore().createCourse(bookId, sections, cfg.model)
    } catch (e) {
      console.warn(`[teach] read the book: ${e instanceof Error ? e.message : String(e)}`)
      setProblem(t('teach.extractFailed'))
    } finally {
      setReading(null)
    }
  }
  const run = () => void startPrep(bookId, bookTitle, lang)

  const course = summary?.course
  const status = course?.status

  return (
    <ScrollView testID="teach-panel" contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      {!configured ? (
        <View
          testID="ai-not-configured"
          style={[styles.card, { backgroundColor: p.aiWeak, borderColor: p.aiLine }]}
        >
          <Text style={[type.callout, { color: p.text1, fontWeight: '600' }]}>
            {t('ai.notConfiguredTitle')}
          </Text>
          <Text style={[type.footnote, { color: p.text2 }]}>{t('ai.notConfiguredDesc')}</Text>
          <Primary p={p} testID="ai-open-settings" label={t('ai.openSettings')} onPress={onOpenSettings} />
        </View>
      ) : null}

      {!course || status === 'extracted' ? (
        <View style={{ gap: 10 }}>
          <Text style={[type.body, { color: p.text1 }]}>{t('teach.intro')}</Text>
          <Text style={[type.footnote, { color: p.text2 }]}>{t('teach.privacy')}</Text>
        </View>
      ) : null}

      {!course && !reading ? (
        <Primary
          p={p}
          testID="teach-prepare"
          icon="sparkles"
          label={t('teach.prepare')}
          disabled={!configured}
          onPress={() => void prepare()}
        />
      ) : null}

      {reading ? (
        <View testID="teach-extracting" style={{ gap: 8 }}>
          <Text style={[type.footnote, { color: p.text2 }]}>
            {t('teach.extracting', { done: reading.done, total: reading.total })}
          </Text>
          <Bar p={p} value={reading.total ? reading.done / reading.total : 0} />
        </View>
      ) : null}

      {problem ? (
        <Text testID="teach-problem" style={[type.footnote, { color: p.dangerText }]}>
          {problem}
        </Text>
      ) : null}

      {course && status === 'extracted' ? (
        <View
          testID="teach-confirm-card"
          style={[styles.card, { backgroundColor: p.aiWeak, borderColor: p.aiLine }]}
        >
          <Text style={[type.callout, { color: p.text1, fontWeight: '600' }]}>{t('teach.confirmTitle')}</Text>
          <Text style={[type.footnote, { color: p.text2 }]}>
            {t('teach.confirmDesc', {
              chars: course.chars.toLocaleString(),
              chunks: chunkCount,
              calls: prepRequestEstimate(chunkCount),
            })}
          </Text>
          <View style={styles.row}>
            <Primary
              p={p}
              testID="teach-confirm"
              label={t('teach.confirm')}
              disabled={!configured}
              onPress={run}
            />
            <Pressable
              testID="teach-cancel"
              accessibilityRole="button"
              onPress={() => teachStore().deleteCourse(bookId)}
              style={styles.textBtn}
            >
              <Text style={[type.callout, { color: p.primaryText }]}>{t('teach.cancel')}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {course &&
      summary &&
      (status === 'reading' || status === 'planning' || status === 'paused' || status === 'error') ? (
        <View testID="teach-prep" style={[styles.card, { backgroundColor: p.surface, borderColor: p.line }]}>
          <Text testID="teach-prep-progress" style={[type.callout, { color: p.text1, fontWeight: '600' }]}>
            {t('teach.progress', {
              phase: t(`teach.phase.${summary.prep.phase}`),
              done: summary.prep.done,
              total: summary.prep.total,
            })}
          </Text>
          <Bar p={p} value={summary.prep.percent / 100} />
          {/* Reading / planning with nothing running (the App was closed part way) shows as paused. */}
          {preparing ? (
            <>
              <Text style={[type.footnote, { color: p.text2 }]}>{t('teach.background')}</Text>
              <Secondary
                p={p}
                testID="teach-pause"
                label={t('teach.pause')}
                onPress={() => pausePrep(bookId)}
              />
            </>
          ) : (
            <>
              <Text
                testID="teach-stopped"
                style={[type.footnote, { color: status === 'error' ? p.dangerText : p.text2 }]}
              >
                {status === 'error'
                  ? t('teach.failed', { reason: t(`ai.errors.${course.error || 'unknown'}`) })
                  : t('teach.paused')}
              </Text>
              <Primary
                p={p}
                testID="teach-resume"
                label={t('teach.resume')}
                disabled={!configured}
                onPress={run}
              />
            </>
          )}
        </View>
      ) : null}

      {course && summary && status === 'ready' ? (
        <View testID="teach-ready" style={{ gap: 12 }}>
          <View style={[styles.card, { backgroundColor: p.aiWeak, borderColor: p.aiLine }]}>
            <Text style={[type.callout, { color: p.text1, fontWeight: '600' }]}>
              {t('teach.ready', { units: summary.units, lessons: summary.progress.total })}
            </Text>
            <Text testID="teach-ready-progress" style={[type.footnote, { color: p.text2 }]}>
              {t('teach.readyProgress', { done: summary.progress.done, total: summary.progress.total })}
              {summary.progress.average !== null
                ? ` · ${t('teach.average', { score: summary.progress.average })}`
                : ''}
            </Text>
            <Bar p={p} value={summary.progress.percent / 100} />
          </View>
          {summary.progress.next >= 0 && lessons[summary.progress.next] ? (
            <View style={{ gap: 6 }}>
              <Text style={[type.caption, { color: p.text3 }]}>{t('teach.nextLesson')}</Text>
              <Text style={[type.body, { color: p.text1, fontWeight: '600' }]} numberOfLines={2}>
                {lessons[summary.progress.next]!.unitTitle} · {lessons[summary.progress.next]!.title}
              </Text>
              <Primary
                p={p}
                testID="teach-continue"
                icon="play"
                label={t('teach.continue')}
                onPress={() => onOpenLesson(lessons[summary.progress.next]!.id)}
              />
            </View>
          ) : (
            <Text style={[type.footnote, { color: p.text2 }]}>{t('teach.allDone')}</Text>
          )}
          <Secondary p={p} testID="teach-course" label={t('teach.course')} onPress={onOpenCourse} />
        </View>
      ) : null}
    </ScrollView>
  )
}

/** A thin progress bar in the AI colours. */
export function Bar({ p, value }: { p: Palette; value: number }) {
  const v = Math.max(0, Math.min(1, value))
  return (
    <View style={[styles.bar, { backgroundColor: p.fill }]}>
      <View style={[styles.barFill, { backgroundColor: p.ai1, width: `${Math.round(v * 100)}%` }]} />
    </View>
  )
}

function Primary(props: {
  p: Palette
  label: string
  onPress(): void
  testID: string
  icon?: string
  disabled?: boolean
}) {
  const { p } = props
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.primary,
        { backgroundColor: pressed ? p.primaryPressed : p.primary, opacity: props.disabled ? 0.5 : 1 },
      ]}
    >
      {props.icon ? <Icon name={props.icon} size={18} color={p.onPrimary} /> : null}
      <Text style={[type.callout, { color: p.onPrimary, fontWeight: '600' }]}>{props.label}</Text>
    </Pressable>
  )
}

function Secondary(props: { p: Palette; label: string; onPress(): void; testID: string }) {
  const { p } = props
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      onPress={props.onPress}
      style={({ pressed }) => [styles.primary, { backgroundColor: p.fill, opacity: pressed ? 0.7 : 1 }]}
    >
      <Text style={[type.callout, { color: p.text1, fontWeight: '600' }]}>{props.label}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16, gap: 14 },
  card: { borderWidth: 1, borderRadius: radius.m, padding: 14, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 },
  textBtn: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  primary: {
    minHeight: 44,
    borderRadius: radius.m,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    alignSelf: 'stretch',
  },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3 },
})
