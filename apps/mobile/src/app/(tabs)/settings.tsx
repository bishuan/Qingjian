import { useQuery } from '@tanstack/react-query'
import * as Application from 'expo-application'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ambient } from '../../components/Ambient'
import { Glass, Row, Segmented } from '../../components/ui'
import { apiFor, unwrap, useApi } from '../../lib/api'
import { useSession } from '../../lib/session'
import { useSettings, type Appearance, type LanguagePref } from '../../lib/settings'
import { type, usePalette } from '../../theme'

/** 设置 (PRD §4.7, App MVP): server, account, display, language, about. */
export default function SettingsScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const api = useApi()
  const server = useSession((s) => s.server) ?? ''
  const user = useSession((s) => s.user)
  const { appearance, setAppearance, language, setLanguage } = useSettings()
  const health = useQuery({
    queryKey: ['health', server],
    queryFn: () => unwrap(apiFor(server).GET('/api/health')),
    staleTime: 60_000,
  })

  const logout = () =>
    Alert.alert(t('auth.logout'), t('mobile.logoutConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('auth.logout'),
        style: 'destructive',
        onPress: async () => {
          await api.POST('/api/auth/logout').catch(() => undefined)
          await useSession.getState().signOut()
        },
      },
    ])
  const changeServer = () =>
    Alert.alert(t('mobile.changeServer'), t('mobile.logoutConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mobile.changeServer'),
        onPress: async () => {
          await api.POST('/api/auth/logout').catch(() => undefined)
          await useSession.getState().forgetServer()
        },
      },
    ])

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

        <Group title={t('mobile.server')}>
          <Row
            title={t('mobile.serverLabel')}
            value={server.replace(/^https?:\/\//, '')}
            testID="settings-server"
          />
          <Row title={t('mobile.serverVersionLabel')} value={health.data?.version ?? '—'} />
          <Row title={t('mobile.changeServer')} onPress={changeServer} testID="settings-change-server" last />
        </Group>

        <Group title={t('mobile.account')}>
          <Row
            title={user?.name ?? '—'}
            value={user ? t(`mobile.role.${user.role}`) : undefined}
            testID="settings-user"
          />
          <Row title={t('auth.logout')} onPress={logout} danger testID="settings-logout" last />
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
