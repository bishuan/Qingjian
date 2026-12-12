import { useQuery, useQueryClient } from '@tanstack/react-query'
import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, Glass, Row } from '../../components/ui'
import { apiFor, unwrap } from '../../lib/api'
import { timeLabel } from '../../lib/notes'
import { refreshLibrary } from '../../lib/queries'
import { useSession } from '../../lib/session'
import { lastSyncAt, useSync } from '../../lib/sync/client'
import { type, usePalette } from '../../theme'

/**
 * 同步（可选）(F-ST-04): connect a self-hosted server to download books from
 * its library and sync progress, highlights, notes and ideas. The App works
 * the same without it.
 */
export default function SyncScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const insets = useSafeAreaInsets()
  const qc = useQueryClient()
  const server = useSession((s) => s.server)
  const token = useSession((s) => s.token)
  const user = useSession((s) => s.user)
  const expired = useSession((s) => s.expired)
  const { running, result, error, lastAt, run, live } = useSync()
  const connected = !!server && !!token
  const health = useQuery({
    queryKey: ['health', server],
    queryFn: () => unwrap(apiFor(server ?? '').GET('/api/health')),
    enabled: !!server,
    staleTime: 60_000,
    retry: false,
  })
  const last = lastAt ?? lastSyncAt()

  // A finished sync changed the library.
  useEffect(() => {
    if (result) refreshLibrary(qc)
  }, [result, qc])

  const disconnect = () =>
    Alert.alert(t('mobile.syncDisconnect'), t('mobile.syncDisconnectConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('mobile.syncDisconnect'),
        style: 'destructive',
        onPress: async () => {
          if (server && token)
            await apiFor(server, token)
              .POST('/api/auth/logout')
              .catch(() => undefined)
          await useSession.getState().forgetServer()
        },
      },
    ])

  const status = running
    ? t('mobile.syncing')
    : error
      ? t('mobile.syncFailed', { detail: error })
      : result
        ? t('mobile.syncResult', { up: result.up, down: result.down }) +
          (result.linked ? t('mobile.syncLinked', { count: result.linked }) : '') +
          (result.conflicts ? t('mobile.syncConflicts', { count: result.conflicts }) : '')
        : last
          ? t('mobile.syncLast', { time: timeLabel(last, t) })
          : t('mobile.syncNever')

  const liveLabel = {
    off: t('mobile.liveOff'),
    connecting: t('mobile.liveConnecting'),
    connected: t('mobile.liveConnected'),
    offline: t('mobile.liveOffline'),
    unauthorized: t('mobile.liveUnauthorized'),
  }[live]

  return (
    <ScrollView
      testID="sync-screen"
      contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 24, gap: 8 }}
    >
      <Text style={[type.callout, { color: p.text2 }]}>{t('mobile.syncDesc')}</Text>
      {!connected ? (
        <View style={{ gap: 12, marginTop: 16 }}>
          {expired && server ? (
            <Text style={[type.footnote, { color: p.dangerText }]}>{t('mobile.sessionExpired')}</Text>
          ) : null}
          <Button
            testID="sync-connect"
            label={expired && server ? t('auth.login') : t('mobile.syncConnect')}
            onPress={() => router.push(expired && server ? '/sync/login' : '/sync/server')}
          />
          <Text style={[type.footnote, { color: p.text3, textAlign: 'center' }]}>
            {t('mobile.localDesc')}
          </Text>
        </View>
      ) : (
        <>
          <Group title={t('mobile.server')}>
            <Row
              title={t('mobile.serverLabel')}
              value={(server ?? '').replace(/^https?:\/\//, '')}
              testID="sync-server"
            />
            <Row title={t('mobile.serverVersionLabel')} value={health.data?.version ?? '—'} />
            <Row title={t('mobile.account')} value={user?.name ?? '—'} testID="sync-user" last />
          </Group>
          <Group title={t('mobile.serverLibrary')}>
            <Row
              title={t('mobile.serverLibrary')}
              value="›"
              onPress={() => router.push('/sync/library')}
              testID="sync-library"
              last
            />
          </Group>
          <Group title={t('mobile.sync')}>
            <Row title={t('mobile.syncLive')} value={liveLabel} testID="sync-live" />
            <Row
              title={t('mobile.syncLastLabel')}
              value={last ? timeLabel(last, t) : t('mobile.syncNever')}
              testID="sync-last"
            />
            <View style={{ padding: 16, gap: 12 }}>
              <Text testID="sync-status" style={[type.footnote, { color: error ? p.dangerText : p.text2 }]}>
                {status}
              </Text>
              <Button
                testID="sync-now"
                label={t('mobile.syncNow')}
                busy={running}
                onPress={() => void run()}
              />
              <Text style={[type.caption, { color: p.text3 }]}>{t('mobile.syncScope')}</Text>
            </View>
          </Group>
          <Group title={t('mobile.account')}>
            <Row
              title={t('mobile.syncDisconnect')}
              onPress={disconnect}
              danger
              testID="sync-disconnect"
              last
            />
          </Group>
        </>
      )}
    </ScrollView>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const p = usePalette()
  return (
    <View style={{ gap: 6, marginTop: 12 }}>
      <Text style={[type.footnote, { color: p.text2, marginLeft: 16 }]}>{title}</Text>
      <Glass style={styles.group}>{children}</Glass>
    </View>
  )
}

const styles = StyleSheet.create({ group: { overflow: 'hidden' } })
