import { router, useLocalSearchParams } from 'expo-router'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../../components/Icon'
import { Bar } from '../../components/TeachPanel'
import { Button, Segmented } from '../../components/ui'
import { useBook } from '../../lib/queries'
import { teachStore, useCourse, useTeachVersion } from '../../lib/teach/runner'
import type { Lesson } from '../../lib/teach/store'
import { radius, type, usePalette } from '../../theme'

/**
 * A book's course (技术方案 §9.1): units and lessons with where the child is
 * and each score, 继续上课, and the 错题本. Works offline.
 */
export default function CourseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { data: book } = useBook(id)
  const { summary, preparing } = useCourse(id)
  const version = useTeachVersion()
  const [tab, setTab] = useState<'course' | 'mistakes'>('course')
  const lessons = useMemo(() => teachStore().lessons(id), [id, version]) // eslint-disable-line react-hooks/exhaustive-deps
  const mistakes = useMemo(() => teachStore().mistakes(id), [id, version]) // eslint-disable-line react-hooks/exhaustive-deps

  const units: { title: string; lessons: Lesson[] }[] = []
  for (const l of lessons) {
    const last = units[units.length - 1]
    if (last && last.lessons[0]!.unitIdx === l.unitIdx) last.lessons.push(l)
    else units.push({ title: l.unitTitle, lessons: [l] })
  }
  const next = summary && summary.progress.next >= 0 ? lessons[summary.progress.next] : undefined
  const open = (l: Lesson) => router.push(`/lesson/${l.id}`)
  const redo = () =>
    Alert.alert(t('teach.redo'), t('teach.redoConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('teach.redo'),
        style: 'destructive',
        onPress: () => {
          teachStore().deleteCourse(id)
          router.back()
        },
      },
    ])

  return (
    <ScrollView
      testID="teach-course-page"
      style={{ backgroundColor: p.bg }}
      contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24, gap: 14 }}
    >
      <Text style={[type.title2, { color: p.text1 }]} numberOfLines={2}>
        {book?.title ?? ''}
      </Text>
      {summary ? (
        <View style={[styles.card, { backgroundColor: p.aiWeak, borderColor: p.aiLine }]}>
          {summary.course.status === 'ready' ? (
            <>
              <Text style={[type.callout, { color: p.text1, fontWeight: '600' }]}>
                {t('teach.ready', { units: summary.units, lessons: summary.progress.total })}
              </Text>
              <Text testID="teach-course-progress" style={[type.footnote, { color: p.text2 }]}>
                {t('teach.readyProgress', { done: summary.progress.done, total: summary.progress.total })}
                {summary.progress.average !== null
                  ? ` · ${t('teach.average', { score: summary.progress.average })}`
                  : ''}
              </Text>
              <Bar p={p} value={summary.progress.percent / 100} />
            </>
          ) : (
            <Text style={[type.footnote, { color: p.text2 }]}>
              {preparing ? t('teach.preparing') : t('teach.paused')} ·{' '}
              {t('teach.progress', {
                phase: t(`teach.phase.${summary.prep.phase}`),
                done: summary.prep.done,
                total: summary.prep.total,
              })}
            </Text>
          )}
        </View>
      ) : null}
      {next ? (
        <Button
          testID="teach-course-continue"
          label={`${t('teach.continue')} · ${next.title}`}
          onPress={() => open(next)}
        />
      ) : null}

      {lessons.length ? (
        <Segmented<'course' | 'mistakes'>
          testID="teach-tab"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'course', label: t('teach.tabs.course') },
            { value: 'mistakes', label: `${t('teach.tabs.mistakes')} ${mistakes.length || ''}`.trim() },
          ]}
        />
      ) : null}

      {tab === 'course'
        ? units.map((u, ui) => (
            <View key={`${ui}-${u.title}`} style={{ gap: 8 }}>
              <Text style={[type.footnote, { color: p.text2, fontWeight: '600' }]}>{u.title}</Text>
              <View style={[styles.group, { backgroundColor: p.surface, borderColor: p.line }]}>
                {u.lessons.map((l, i) => (
                  <Pressable
                    key={l.id}
                    testID={`teach-lesson-${l.idx}`}
                    accessibilityRole="button"
                    onPress={() => open(l)}
                    style={({ pressed }) => [
                      styles.lesson,
                      { borderTopColor: p.line, borderTopWidth: i ? StyleSheet.hairlineWidth : 0 },
                      pressed && { backgroundColor: p.fill },
                    ]}
                  >
                    <View
                      style={[
                        styles.dot,
                        {
                          backgroundColor:
                            l.status === 'done' ? p.primary : l.status === 'active' ? p.ai1 : 'transparent',
                          borderColor: l.status === 'todo' ? p.line : 'transparent',
                        },
                      ]}
                    >
                      {l.status === 'done' ? <Icon name="check" size={14} color={p.onPrimary} /> : null}
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[type.body, { color: p.text1 }]} numberOfLines={2}>
                        {t('teach.lessonN', { n: l.idx + 1 })} · {l.title}
                      </Text>
                      <Text
                        testID={`teach-lesson-${l.idx}-status`}
                        style={[type.caption, { color: p.text3 }]}
                        numberOfLines={1}
                      >
                        {t(`teach.status.${l.status}`)}
                        {l.status === 'done' && l.score >= 0
                          ? ` · ${t('teach.score', { score: l.score })}`
                          : ''}
                      </Text>
                    </View>
                    <Icon name="right" size={18} color={p.text3} />
                  </Pressable>
                ))}
              </View>
            </View>
          ))
        : null}

      {tab === 'mistakes' ? (
        mistakes.length ? (
          mistakes.map((m) => (
            <View
              key={m.id}
              testID="teach-mistake"
              style={[styles.card, { backgroundColor: p.surface, borderColor: p.line }]}
            >
              <Text style={[type.caption, { color: p.text3 }]}>
                {t('teach.lessonN', { n: m.lessonIdx + 1 })} · {m.lessonTitle} ·{' '}
                {t(`teach.types.${m.question.type}`)}
              </Text>
              <Text style={[type.body, { color: p.text1 }]}>{m.question.prompt}</Text>
              {m.question.options.length ? (
                <Text style={[type.footnote, { color: p.text2 }]}>{m.question.options.join('\n')}</Text>
              ) : null}
              <Text style={[type.footnote, { color: p.dangerText }]}>
                {t('teach.yourAnswer')}：{m.response || '—'}
              </Text>
              <Text style={[type.footnote, { color: p.primaryText }]}>
                {t('teach.rightAnswer')}：{m.answer}
              </Text>
              {m.feedback ? <Text style={[type.footnote, { color: p.text2 }]}>{m.feedback}</Text> : null}
              <Pressable
                testID="teach-mistake-learnt"
                accessibilityRole="button"
                onPress={() => teachStore().markReviewed(m.id)}
                style={styles.learnt}
              >
                <Icon name="check" size={16} color={p.primaryText} />
                <Text style={[type.footnote, { color: p.primaryText, fontWeight: '600' }]}>
                  {t('teach.learnt')}
                </Text>
              </Pressable>
            </View>
          ))
        ) : (
          <Text testID="teach-no-mistakes" style={[type.footnote, { color: p.text2, textAlign: 'center' }]}>
            {t('teach.noMistakes')}
          </Text>
        )
      ) : null}

      {summary?.course.status === 'ready' ? (
        <Button testID="teach-redo" kind="text" label={t('teach.redo')} onPress={redo} />
      ) : null}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: radius.m, padding: 14, gap: 8 },
  group: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.m, overflow: 'hidden' },
  lesson: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    minHeight: 60,
    paddingVertical: 8,
  },
  dot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  learnt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-end',
    minHeight: 36,
    paddingHorizontal: 8,
  },
})
