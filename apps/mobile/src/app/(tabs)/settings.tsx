import { formatBytes } from '@qingjian/core'
import * as Application from 'expo-application'
import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ambient } from '../../components/Ambient'
import { Glass, Row, Segmented } from '../../components/ui'
import { isConfigured, useAiConfig } from '../../lib/ai'
import { PACK_VOICES } from '../../lib/tts/catalog'
import { useBooks, useReadingStats } from '../../lib/queries'
import { useSession } from '../../lib/session'
import { useSettings, type Appearance, type LanguagePref } from '../../lib/settings'
import { useSync } from '../../lib/sync/client'
import { type, usePalette } from '../../theme'

const minutes = (s: number) => Math.round(s / 60)

/** 设置 (PRD §4.7): the library on this phone, reading stats, optional sync, display, about. */
export default function SettingsScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const { appearance, setAppearance, language, setLanguage } = useSettings()
  const server = useSession((s) => s.server)
  const token = useSession((s) => s.token)
  const live = useSync((s) => s.live)
  const { data } = useBooks()
  const { data: stats } = useReadingStats()
  const ai = useAiConfig()
  const ttsVoice = useSettings((s) => s.tts.voice)
  const ttsVoiceLabel = t(
    `tts.voices.${PACK_VOICES.find((v) => v.id === ttsVoice)?.label ?? (ttsVoice === 'system' ? 'system' : 'auto')}`,
  )
  const books = data?.books ?? []
  const size = books.reduce((n, b) => n + b.size, 0)

  const appVersion = `${Application.nativeApplicationVersion ?? '—'} (${Application.nativeBuildVersion ?? '—'})`

  return (
    <View style={{ flex: 1 }}>
      <Ambient />
      <ScrollView
        testID="settings-scroll"
        contentContainerStyle={{
          paddingTop: insets.top + 16,
          paddingHorizontal: 20,
          paddingBottom: 32,
          gap: 8,
        }}
      >
        <Text style={[type.largeTitle, { color: p.text1, marginBottom: 8 }]}>{t('settings.title')}</Text>

        <Group title={t('mobile.library')}>
          <Row
            title={t('mobile.libraryCount', { count: books.length })}
            value={formatBytes(size)}
            testID="settings-library"
          />
          <Row
            title={t('mobile.statsToday')}
            value={t('mobile.minutes', { count: minutes(stats?.todaySeconds ?? 0) })}
            testID="settings-stats-today"
          />
          <Row
            title={t('mobile.statsWeek')}
            value={t('mobile.minutes', { count: minutes(stats?.weekSeconds ?? 0) })}
          />
          <Row
            title={t('mobile.statsStreak')}
            value={t('mobile.days', { count: stats?.streakDays ?? 0 })}
            last
          />
        </Group>
        <Text style={[type.caption, { color: p.text3, marginHorizontal: 16 }]}>{t('mobile.localDesc')}</Text>

        <Group title={t('mobile.sync')}>
          <Row
            title={t('mobile.sync')}
            value={
              server && token
                ? server.replace(/^https?:\/\//, '') +
                  (live === 'connected' ? ` · ${t('mobile.liveConnected')}` : '')
                : t('mobile.syncOff')
            }
            onPress={() => router.push('/sync')}
            testID="settings-sync"
            last
          />
        </Group>

        <Group title={t('ai.settings.title')}>
          <Row
            title={t('ai.settings.title')}
            value={isConfigured(ai) ? t('ai.settings.configured', { model: ai.model }) : t('ai.settings.off')}
            onPress={() => router.push('/ai')}
            testID="settings-ai"
            last
          />
        </Group>
        <Text style={[type.caption, { color: p.text3, marginHorizontal: 16 }]}>
          {t('ai.settings.network')}
        </Text>

        <Group title={t('tts.settings.title')}>
          <Row
            title={t('tts.settings.row')}
            value={ttsVoiceLabel}
            onPress={() => router.push('/tts')}
            testID="settings-tts"
            last
          />
        </Group>

        <Group title={t('mobile.display')}>
          <View style={styles.pad}>
            <Text style={[type.footnote, { color: p.text2 }]}>{t('mobile.theme')}</Text>
            <Segmented<Appearance>
              testID="settings-theme"
              value={appearance}
              onChange={setAppearance}
              options={(['system', 'light', 'dark'] as const).map((v) => ({
                value: v,
                label: t(`mobile.themes.${v}`),
              }))}
            />
          </View>
          <View style={[styles.pad, { paddingTop: 0 }]}>
            <Text style={[type.footnote, { color: p.text2 }]}>{t('mobile.language')}</Text>
            <Segmented<LanguagePref>
              testID="settings-language"
              value={language}
              onChange={setLanguage}
              options={(['system', 'zh-CN', 'en'] as const).map((v) => ({
                value: v,
                label: t(`mobile.languages.${v}`),
              }))}
            />
          </View>
        </Group>

        <Group title={t('mobile.about')}>
          <Row title={t('mobile.appVersion')} value={appVersion} testID="settings-version" />
          <Row title={t('app.name')} value={t('app.slogan')} last />
        </Group>
      </ScrollView>
    </View>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const p = usePalette()
  return (
    <View style={{ gap: 6, marginTop: 12 }}>
      <Text style={[type.footnote, { color: p.text2, marginLeft: 16 }]}>{title}</Text>
      <Glass style={{ overflow: 'hidden' }}>{children}</Glass>
    </View>
  )
}

const styles = StyleSheet.create({ pad: { padding: 16, gap: 8 } })
