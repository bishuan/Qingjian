import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { useImports, type ImportJob } from '../lib/library/importer'
import { type, usePalette } from '../theme'
import { Icon } from './Icon'
import { Glass } from './ui'

/** Per-file import progress and errors, shown on the shelf while there are any. */
export function ImportPanel() {
  const { t } = useTranslation()
  const p = usePalette()
  const jobs = useImports((s) => s.jobs)
  if (!jobs.length) return null
  const busy = jobs.some((j) => j.status === 'queued' || j.status === 'working')
  return (
    <Glass style={styles.panel}>
      <View testID="import-panel" style={styles.head}>
        <Text style={[type.title2, { color: p.text1, flex: 1 }]}>{t('mobile.importTitle')}</Text>
        {busy ? (
          <ActivityIndicator color={p.primary} />
        ) : (
          <Pressable
            testID="import-clear"
            accessibilityRole="button"
            onPress={() => useImports.getState().dismiss()}
            hitSlop={10}
            style={styles.clear}
          >
            <Text style={[type.footnote, { color: p.primaryText, fontWeight: '600' }]}>
              {t('mobile.importClear')}
            </Text>
          </Pressable>
        )}
      </View>
      {jobs.map((j) => (
        <Job key={j.id} job={j} />
      ))}
    </Glass>
  )
}

function Job({ job }: { job: ImportJob }) {
  const { t } = useTranslation()
  const p = usePalette()
  const failed = job.status === 'failed'
  const text =
    job.status === 'queued'
      ? t('mobile.importQueued')
      : job.status === 'working'
        ? t(`mobile.importStage.${job.stage ?? 'copy'}`, { percent: Math.round((job.progress ?? 0) * 100) })
        : job.status === 'done'
          ? t('mobile.importDone')
          : job.status === 'duplicate'
            ? t('mobile.importDuplicate')
            : t(`mobile.importErrors.${job.error?.code ?? 'failed'}`)
  const icon = failed ? 'info' : job.status === 'done' || job.status === 'duplicate' ? 'check' : 'import'
  return (
    <View
      testID={`import-job-${job.status}`}
      accessibilityLabel={`${job.name} ${text}`}
      style={[styles.job, { borderTopColor: p.line }]}
    >
      <Icon
        name={icon}
        size={18}
        color={failed ? p.dangerText : job.status === 'done' ? p.primary : p.text2}
      />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[type.footnote, { color: p.text1 }]} numberOfLines={1}>
          {job.name}
        </Text>
        <Text
          testID={failed ? 'import-error' : undefined}
          style={[type.caption, { color: failed ? p.dangerText : p.text2 }]}
          numberOfLines={3}
        >
          {text}
        </Text>
        {job.status === 'working' && job.stage === 'pages' ? (
          <View style={[styles.bar, { backgroundColor: p.fill }]}>
            <View
              style={{
                width: `${Math.round((job.progress ?? 0) * 100)}%`,
                height: '100%',
                backgroundColor: p.accent,
              }}
            />
          </View>
        ) : null}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 14, paddingVertical: 10, gap: 0 },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 36 },
  clear: { minHeight: 32, justifyContent: 'center' },
  job: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  bar: { height: 3, borderRadius: 2, overflow: 'hidden', marginTop: 4 },
})
