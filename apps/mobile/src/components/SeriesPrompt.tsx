import { compareTitles } from '@qingjian/core'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useSeriesAsk } from '../lib/library/seriesAsk'
import { useBooks } from '../lib/queries'
import { radius, type, usePalette } from '../theme'
import { Button, Chip } from './ui'

/**
 * 系列导入: after files are picked, asks whether they belong to a series. 否
 * imports them as standalone books; 是 files them under a series the user picks
 * or creates and the middle level they name freely (人物 / 季 / 卷).
 */
export function SeriesPrompt() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const sources = useSeriesAsk((s) => s.sources)
  const answer = useSeriesAsk((s) => s.answer)
  const cancel = useSeriesAsk((s) => s.cancel)
  const { data } = useBooks()
  const [step, setStep] = useState<'ask' | 'series'>('ask')
  const [series, setSeries] = useState('')
  const [volume, setVolume] = useState('')
  const open = !!sources?.length

  useEffect(() => {
    if (!open) return
    setStep('ask')
    setSeries('')
    setVolume('')
  }, [open])

  const known = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const b of data?.books ?? []) {
      if (!b.inSeries) continue
      const v = m.get(b.series) ?? new Set<string>()
      if (b.volume) v.add(b.volume)
      m.set(b.series, v)
    }
    return m
  }, [data])
  const names = [...known.keys()].sort(compareTitles)
  const volumes = [...(known.get(series.trim()) ?? [])].sort(compareTitles)
  const what = sources?.length === 1 ? sources[0]!.name : t('series.files', { count: sources?.length ?? 0 })
  const input = [type.body, styles.input, { color: p.text1, borderColor: p.line, backgroundColor: p.fill }]

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={cancel}>
      <Pressable style={styles.scrim} onPress={cancel} testID="series-prompt-scrim">
        <Pressable
          testID="series-prompt"
          style={[
            styles.sheet,
            { marginBottom: insets.bottom + 12, backgroundColor: p.surface, borderColor: p.line },
          ]}
        >
          {step === 'ask' ? (
            <>
              <Text style={[type.title2, { color: p.text1 }]}>{t('series.ask')}</Text>
              <Text style={[type.callout, { color: p.text1, fontWeight: '600' }]} numberOfLines={2}>
                {what}
              </Text>
              <Text style={[type.footnote, { color: p.text2 }]}>{t('series.askDesc')}</Text>
              <View style={styles.acts}>
                <Button testID="series-no" kind="secondary" label={t('series.no')} onPress={() => answer()} />
                <Button testID="series-yes" label={t('series.yes')} onPress={() => setStep('series')} />
              </View>
            </>
          ) : (
            <>
              <Text style={[type.title2, { color: p.text1 }]}>{t('series.title')}</Text>
              <Text style={[type.footnote, { color: p.text2 }]}>{t('series.name')}</Text>
              <TextInput
                testID="series-name"
                autoFocus
                value={series}
                onChangeText={setSeries}
                maxLength={100}
                placeholder={t('series.namePlaceholder')}
                placeholderTextColor={p.text3}
                style={input}
              />
              {names.length ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chips}
                >
                  {names.map((n) => (
                    <Chip
                      key={n}
                      testID={`series-existing-${n}`}
                      label={n}
                      on={series.trim() === n}
                      onPress={() => setSeries(n)}
                    />
                  ))}
                </ScrollView>
              ) : null}
              <Text style={[type.footnote, { color: p.text2 }]}>{t('series.volume')}</Text>
              <TextInput
                testID="series-volume"
                value={volume}
                onChangeText={setVolume}
                maxLength={100}
                placeholder={t('series.volumePlaceholder')}
                placeholderTextColor={p.text3}
                style={input}
              />
              {volumes.length ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chips}
                >
                  {volumes.map((n) => (
                    <Chip key={n} label={n} on={volume.trim() === n} onPress={() => setVolume(n)} />
                  ))}
                </ScrollView>
              ) : null}
              <Text style={[type.caption, { color: p.text3 }]}>{t('series.volumeHint')}</Text>
              <View style={styles.acts}>
                <Button kind="secondary" label={t('series.back')} onPress={() => setStep('ask')} />
                <Button
                  testID="series-import"
                  label={t('series.import')}
                  disabled={!series.trim()}
                  onPress={() => answer({ series, volume })}
                />
              </View>
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,.5)', justifyContent: 'flex-end', paddingHorizontal: 12 },
  sheet: {
    gap: 10,
    padding: 20,
    borderRadius: radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
    elevation: 12,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.m,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  chips: { gap: 8 },
  acts: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 6 },
})
