import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Pressable, ScrollView, StyleSheet, Text, ToastAndroid, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Icon } from '../components/Icon'
import { Button, Field, Glass, Segmented } from '../components/ui'
import {
  CLOUD_VOICE,
  DEFAULT_MIRROR,
  PACKS,
  PACK_VOICES,
  SYSTEM_VOICE,
  downloadBytes,
  megabytes,
  normalizeMirror,
  voiceName,
  type Voice,
  type VoicePack,
} from '../lib/tts/catalog'
import {
  cancelDownload,
  deletePack,
  downloadPack,
  installedPacks,
  refreshPacks,
  usePacks,
} from '../lib/tts/packs'
import { checkCloud, useCloud } from '../lib/tts/cloudState'
import { SPEEDS, speedLabel } from '../lib/tts/queue'
import { previewVoice, setVoice, useTts } from '../lib/tts/session'
import { useSettings } from '../lib/settings'
import { type, usePalette } from '../theme'

/**
 * 设置 → 听书: the default voice, the voice packs of the built-in engine
 * (size, licence, download / progress / retry / delete; nothing ships in the
 * APK) and where they are downloaded from. The cloud voice of the sync
 * server is listed too, and can be chosen only while that server (connected
 * and signed in under 设置 → 同步) has a speech endpoint set up.
 */
export default function TtsSettingsScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const prefs = useSettings((s) => s.tts)
  const setTts = useSettings((s) => s.setTts)
  const engine = usePacks((s) => s.engine)
  const status = usePacks((s) => s.status)
  const [mirror, setMirror] = useState(prefs.mirror)
  const [mirrorError, setMirrorError] = useState('')
  const cloud = useCloud((s) => s.status)
  const cloudChecking = useCloud((s) => s.checking)
  useEffect(refreshPacks, [])
  useEffect(() => {
    void checkCloud()
  }, [])

  const installed = installedPacks({ status })
  const cloudDesc =
    cloud.state === 'ready'
      ? t('tts.voices.cloudDesc')
      : cloudChecking || cloud.state === 'unknown'
        ? t('tts.cloudChecking')
        : cloud.reason === 'noServer'
          ? t('tts.cloudNeedsServer')
          : t('tts.cloudOff', { reason: t(`tts.cloudReasons.${cloud.reason}`) })
  const choices = [
    { id: 'auto', label: 'auto', desc: t('tts.voices.autoDesc'), disabled: false },
    {
      id: SYSTEM_VOICE.id,
      label: SYSTEM_VOICE.label,
      desc: t('tts.voices.systemDesc'),
      disabled: false,
      voice: SYSTEM_VOICE as Voice | undefined,
    },
    ...(engine ? PACK_VOICES.filter((v) => v.pack && installed.has(v.pack)) : []).map((v) => ({
      id: v.id,
      label: v.label,
      n: v.n,
      voice: v as Voice | undefined,
      desc: t(`tts.packs.${PACKS.find((x) => x.id === v.pack)!.tier}`),
      disabled: false,
    })),
    { id: CLOUD_VOICE.id, label: CLOUD_VOICE.label, desc: cloudDesc, disabled: cloud.state !== 'ready' },
  ]
  const choose = (id: string) => {
    setTts({ voice: id })
    // Listening now: switch to it right away.
    const live = useTts.getState()
    const v =
      PACK_VOICES.find((x) => x.id === id) ??
      (id === 'system' ? SYSTEM_VOICE : id === 'cloud' ? CLOUD_VOICE : null)
    if (live.book && v) setVoice(v)
  }
  const preview = (v: Voice) => {
    if (!previewVoice(v, t('tts.settings.previewText'), t('tts.settings.preview')))
      ToastAndroid.show(t('tts.settings.previewBusy'), ToastAndroid.SHORT)
  }
  const noPack = engine && installed.size === 0
  const saveMirror = () => {
    const m = normalizeMirror(mirror)
    if (m === null) return setMirrorError(t('tts.settings.mirrorInvalid'))
    setMirrorError('')
    setMirror(m)
    setTts({ mirror: m })
    ToastAndroid.show(t('tts.settings.mirrorSaved'), ToastAndroid.SHORT)
  }

  return (
    <ScrollView
      testID="tts-settings"
      style={{ backgroundColor: p.bg }}
      contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 32, gap: 8 }}
      keyboardShouldPersistTaps="handled"
    >
      {noPack ? (
        <Text style={[type.callout, { color: p.text2, marginHorizontal: 16 }]} testID="tts-using-system">
          {t('tts.settings.usingSystem')}
        </Text>
      ) : null}
      <Section title={t('tts.settings.defaultVoice')}>
        {choices.map((c, i) => {
          const on = prefs.voice === c.id
          return (
            <Pressable
              key={c.id}
              testID={`tts-voice-${c.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected: on, disabled: c.disabled }}
              disabled={c.disabled}
              onPress={() => choose(c.id)}
              style={({ pressed }) => [
                styles.row,
                {
                  borderBottomColor: p.line,
                  borderBottomWidth: i === choices.length - 1 ? 0 : StyleSheet.hairlineWidth,
                },
                pressed && { backgroundColor: p.fill },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    type.body,
                    {
                      color: on ? p.primaryText : c.disabled ? p.text3 : p.text1,
                      fontWeight: on ? '600' : '400',
                    },
                  ]}
                >
                  {voiceName(t, c)}
                </Text>
                <Text style={[type.caption, { color: p.text2 }]} testID={`tts-voice-${c.id}-desc`}>
                  {c.desc}
                </Text>
              </View>
              {'voice' in c && c.voice ? (
                <Pressable
                  testID={`tts-preview-${c.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={t('tts.settings.preview')}
                  hitSlop={8}
                  onPress={() => preview(c.voice!)}
                  style={({ pressed }) => [
                    styles.preview,
                    { borderColor: p.line },
                    pressed && { backgroundColor: p.fill },
                  ]}
                >
                  <Text style={[type.footnote, { color: p.primaryText }]}>{t('tts.settings.preview')}</Text>
                </Pressable>
              ) : null}
              {on ? <Icon name="check" size={20} color={p.primaryText} /> : null}
            </Pressable>
          )
        })}
      </Section>

      <Section title={t('tts.settings.speed')}>
        <View style={{ padding: 16 }}>
          <Segmented<string>
            testID="tts-speed"
            value={String(prefs.speed)}
            onChange={(v) => setTts({ speed: Number(v) })}
            options={SPEEDS.map((s) => ({ value: String(s), label: speedLabel(s) }))}
          />
        </View>
      </Section>

      <Section title={t('tts.settings.packs')}>
        {!engine ? (
          <Text style={[type.callout, { color: p.text2, padding: 16 }]} testID="tts-not-supported">
            {t('tts.settings.notSupported')}
          </Text>
        ) : null}
        {PACKS.map((pack, i) => (
          <PackRow
            key={pack.id}
            pack={pack}
            mirror={prefs.mirror}
            disabled={!engine}
            last={i === PACKS.length - 1}
          />
        ))}
      </Section>
      <Text style={[type.caption, { color: p.text3, marginHorizontal: 16 }]}>{t('tts.settings.engine')}</Text>

      <Section title={t('tts.settings.mirror')}>
        <View style={{ padding: 16, gap: 10 }}>
          <Field
            label={t('tts.settings.mirror')}
            value={mirror}
            onChangeText={setMirror}
            placeholder={DEFAULT_MIRROR}
            keyboardType="url"
            testID="tts-mirror"
            clearable
            clearLabel={t('mobile.clear')}
          />
          {mirrorError ? <Text style={[type.footnote, { color: p.dangerText }]}>{mirrorError}</Text> : null}
          <Text style={[type.caption, { color: p.text2 }]}>{t('tts.settings.mirrorHint')}</Text>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Button label={t('common.save')} onPress={saveMirror} testID="tts-mirror-save" />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label={t('tts.settings.mirrorReset')}
                kind="secondary"
                onPress={() => {
                  setMirror('')
                  setMirrorError('')
                  setTts({ mirror: '' })
                }}
              />
            </View>
          </View>
        </View>
      </Section>
    </ScrollView>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const p = usePalette()
  return (
    <View style={{ gap: 6, marginTop: 12 }}>
      <Text style={[type.footnote, { color: p.text2, marginLeft: 16 }]}>{title}</Text>
      <Glass style={{ overflow: 'hidden' }}>{children}</Glass>
    </View>
  )
}

function PackRow({
  pack,
  mirror,
  disabled,
  last,
}: {
  pack: VoicePack
  mirror: string
  disabled: boolean
  last: boolean
}) {
  const { t } = useTranslation()
  const p = usePalette()
  const st = usePacks((s) => s.status[pack.id])
  const progress = usePacks((s) => s.progress[pack.id])
  const error = usePacks((s) => s.errors[pack.id])
  const name = t(`tts.packs.${pack.tier}`)
  const pct = progress ? Math.floor((progress.received / Math.max(1, progress.total)) * 100) : 0
  const busy = !!progress || !!st?.downloading

  const remove = () =>
    Alert.alert(t('tts.settings.removeConfirm', { name }), t('tts.settings.removeDesc'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('tts.settings.remove'), style: 'destructive', onPress: () => deletePack(pack.id) },
    ])

  let line = ''
  if (progress?.phase === 'download') line = t('tts.settings.downloading', { percent: pct })
  else if (progress?.phase === 'verify') line = t('tts.settings.verifying')
  else if (progress?.phase === 'extract') line = t('tts.settings.extracting')
  else if (error) line = t('tts.settings.failed', { message: error })
  else if (st?.installed) line = t('tts.settings.installed')
  else if (st?.partial) line = t('tts.settings.resumable', { size: megabytes(st.partial) })

  return (
    <View
      testID={`tts-pack-${pack.id}`}
      style={[
        styles.pack,
        { borderBottomColor: p.line, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth },
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[type.title2, { color: p.text1 }]}>{name}</Text>
        {pack.recommended ? (
          <View style={[styles.badge, { backgroundColor: p.primaryWeak }]}>
            <Text style={[type.caption, { color: p.primaryText, fontWeight: '600' }]}>
              {t('tts.recommended')}
            </Text>
          </View>
        ) : null}
      </View>
      <Text style={[type.callout, { color: p.text2 }]}>{t(`tts.packDesc.${pack.tier}`)}</Text>
      <Text style={[type.caption, { color: p.text2 }]} testID={`tts-pack-${pack.id}-size`}>
        {t('tts.settings.size', {
          download: megabytes(downloadBytes(pack)),
          installed: megabytes(pack.installedBytes),
        })}
      </Text>
      <Text style={[type.caption, { color: p.text3 }]}>
        {t('tts.settings.license', { license: pack.license, source: pack.source })}
      </Text>
      {progress ? (
        <View style={[styles.track, { backgroundColor: p.fill }]}>
          <View
            style={{
              width: `${progress.phase === 'download' ? pct : 100}%`,
              height: '100%',
              borderRadius: 2,
              backgroundColor: p.primary,
              opacity: progress.phase === 'download' ? 1 : 0.5,
            }}
          />
        </View>
      ) : null}
      {line ? (
        <Text
          style={[type.footnote, { color: error && !progress ? p.dangerText : p.text2 }]}
          testID={`tts-pack-${pack.id}-state`}
          numberOfLines={2}
        >
          {line}
        </Text>
      ) : null}
      <View style={styles.actions}>
        {busy ? (
          <Button
            label={t('tts.settings.cancel')}
            kind="secondary"
            onPress={() => cancelDownload(pack.id)}
            testID={`tts-pack-${pack.id}-cancel`}
          />
        ) : st?.installed ? (
          <Button
            label={t('tts.settings.remove')}
            kind="secondary"
            onPress={remove}
            testID={`tts-pack-${pack.id}-delete`}
          />
        ) : (
          <Button
            label={error || st?.partial ? t('tts.settings.retry') : t('tts.settings.download')}
            onPress={() => downloadPack(pack.id, mirror)}
            disabled={disabled}
            testID={`tts-pack-${pack.id}-download`}
          />
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  preview: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginRight: 8,
  },
  row: {
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  pack: { padding: 16, gap: 4 },
  badge: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  track: { height: 4, borderRadius: 2, marginTop: 6, overflow: 'hidden' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 8 },
})
