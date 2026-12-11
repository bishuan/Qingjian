import type { TFunction } from 'i18next'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from 'react-native'
import { summarize, useImports, type ImportJob } from '../lib/library/importer'
import { radius, type, usePalette } from '../theme'
import { Icon } from './Icon'
import { Button } from './ui'

/** How long a batch that went fine stays at 100% before the dialog closes itself. */
const AUTO_CLOSE_MS = 700

/**
 * The import dialog: an opaque card over a dark scrim while books are being
 * imported (count, current file, one progress bar for the whole batch), then
 * the files that could not be imported, if any. A batch that went fine closes
 * itself with a toast. "后台导入" (or back) hides it; a pill on the shelf
 * shows the count and brings it back. Mounted once, in the root layout, so
 * "open with", the picker and server downloads all report here.
 */
export function ImportDialog() {
  const { t } = useTranslation()
  const p = usePalette()
  const jobs = useImports((s) => s.jobs)
  const minimized = useImports((s) => s.minimized)
  const sum = summarize(jobs)
  const clean = !sum.busy && sum.total > 0 && sum.failed === 0

  // Finished without failures: say how it went in a toast and get out of the way.
  useEffect(() => {
    if (!clean) return
    const timer = setTimeout(
      () => {
        ToastAndroid.show(doneText(t, sum.added, sum.duplicate), ToastAndroid.SHORT)
        useImports.getState().dismiss()
      },
      minimized ? 0 : AUTO_CLOSE_MS,
    )
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the counts are final once clean
  }, [clean])

  // Failures that finished in the background bring the dialog back to say so.
  useEffect(() => {
    if (!sum.busy && sum.failed > 0 && minimized) useImports.getState().restore()
  }, [sum.busy, sum.failed, minimized])

  const visible = sum.total > 0 && !minimized
  const failed = jobs.filter((j) => j.status === 'failed')

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      animationType="fade"
      onRequestClose={() => (sum.busy ? useImports.getState().minimize() : useImports.getState().dismiss())}
    >
      <View style={styles.scrim}>
        <View
          testID="import-dialog"
          accessibilityViewIsModal
          style={[styles.card, { backgroundColor: p.surface, borderColor: p.line }]}
        >
          {sum.busy || clean ? (
            <View testID="import-progress" style={styles.body}>
              <View style={styles.head}>
                {sum.busy ? (
                  <ActivityIndicator color={p.primary} />
                ) : (
                  <Icon name="check" size={22} color={p.primary} />
                )}
                <Text style={[type.title2, { color: p.text1 }]}>
                  {sum.busy ? t('mobile.importing') : t('mobile.importFinished')}
                </Text>
              </View>
              <Text testID="import-count" style={[type.footnote, { color: p.text2 }]}>
                {t('mobile.importCount', { done: sum.finished, total: sum.total })}
              </Text>
              <View style={[styles.bar, { backgroundColor: p.fill }]}>
                <View
                  style={{
                    width: `${Math.round(sum.fraction * 100)}%`,
                    height: '100%',
                    borderRadius: 3,
                    backgroundColor: p.primary,
                  }}
                />
              </View>
              <Text style={[type.caption, { color: p.text2 }]} numberOfLines={1}>
                {sum.current ? `${sum.current.name} · ${stageText(t, sum.current)}` : ' '}
              </Text>
              {sum.busy ? (
                <Button
                  testID="import-background"
                  kind="secondary"
                  label={t('mobile.importBackground')}
                  onPress={() => useImports.getState().minimize()}
                />
              ) : null}
            </View>
          ) : (
            <View testID="import-result" style={styles.body}>
              <View style={styles.head}>
                <Icon name="info" size={22} color={p.dangerText} />
                <Text style={[type.title2, { color: p.text1, flex: 1 }]}>
                  {t('mobile.importResult', { added: sum.added + sum.duplicate, failed: sum.failed })}
                </Text>
              </View>
              {sum.duplicate ? (
                <Text style={[type.footnote, { color: p.text2 }]}>
                  {t('mobile.importDuplicates', { count: sum.duplicate })}
                </Text>
              ) : null}
              <ScrollView style={styles.list} contentContainerStyle={{ gap: 0 }}>
                {failed.map((j) => (
                  <View
                    key={j.id}
                    testID="import-job-failed"
                    accessibilityLabel={`${j.name} ${errorText(t, j)}`}
                    style={[styles.row, { borderTopColor: p.line }]}
                  >
                    <Text style={[type.footnote, { color: p.text1 }]} numberOfLines={2}>
                      {j.name}
                    </Text>
                    <Text testID="import-error" style={[type.caption, { color: p.dangerText }]}>
                      {errorText(t, j)}
                    </Text>
                  </View>
                ))}
              </ScrollView>
              <Button
                testID="import-close"
                label={t('mobile.importOk')}
                onPress={() => useImports.getState().dismiss()}
              />
            </View>
          )}
        </View>
      </View>
    </Modal>
  )
}

/** On the shelf while a batch runs in the background: "正在导入 3/12", tap to reopen. */
export function ImportPill() {
  const { t } = useTranslation()
  const p = usePalette()
  const jobs = useImports((s) => s.jobs)
  const minimized = useImports((s) => s.minimized)
  const sum = summarize(jobs)
  if (!minimized || !sum.busy) return null
  return (
    <Pressable
      testID="import-pill"
      accessibilityRole="button"
      onPress={() => useImports.getState().restore()}
      style={[styles.pill, { backgroundColor: p.surface, borderColor: p.line }]}
    >
      <ActivityIndicator size="small" color={p.primary} />
      <Text style={[type.footnote, { color: p.text1 }]}>
        {t('mobile.importing')} {t('mobile.importCount', { done: sum.finished, total: sum.total })}
      </Text>
    </Pressable>
  )
}

type T = TFunction

const stageText = (t: T, j: ImportJob) =>
  j.status === 'queued'
    ? t('mobile.importQueued')
    : t(`mobile.importStage.${j.stage ?? 'copy'}`, { percent: Math.round((j.progress ?? 0) * 100) })

const errorText = (t: T, j: ImportJob) => t(`mobile.importErrors.${j.error?.code ?? 'failed'}`)

const doneText = (t: T, added: number, duplicate: number) =>
  added && duplicate
    ? t('mobile.importToastMixed', { added, duplicate })
    : added
      ? t('mobile.importToast', { count: added })
      : t('mobile.importDuplicates', { count: duplicate })

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,.5)',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  card: {
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 12,
    overflow: 'hidden',
  },
  body: { padding: 20, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bar: { height: 6, borderRadius: 3, overflow: 'hidden' },
  list: { maxHeight: 280 },
  row: { paddingVertical: 10, gap: 2, borderTopWidth: StyleSheet.hairlineWidth },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.full,
    borderWidth: StyleSheet.hairlineWidth,
  },
})
