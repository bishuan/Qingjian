import { router } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Text } from 'react-native'
import { AuthScreen } from '../../components/AuthScreen'
import { Button, Field } from '../../components/ui'
import { normalizeServerUrl, probeServer } from '../../lib/sync/server'
import { useSession } from '../../lib/session'
import { type, usePalette } from '../../theme'

/** Optional sync: where is the user's self-hosted Qingjian server? */
export default function ServerScreen() {
  const { t } = useTranslation()
  const p = usePalette()
  const saved = useSession((s) => s.server)
  const [value, setValue] = useState(saved ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const connect = async () => {
    setError('')
    const url = normalizeServerUrl(value)
    if (!url) return setError(t('mobile.serverInvalid'))
    setBusy(true)
    const res = await probeServer(url)
    setBusy(false)
    if (!res.ok)
      return setError(
        t(res.reason === 'notQingjian' ? 'mobile.serverNotQingjian' : 'mobile.serverUnreachable'),
      )
    setValue(url)
    await useSession.getState().setServer(url, res.info.version)
    router.replace({ pathname: '/sync/login', params: { setup: res.info.needsSetup ? '1' : '0' } })
  }

  return (
    <AuthScreen title={t('mobile.serverTitle')} subtitle={t('mobile.serverDesc')}>
      <Field
        testID="server-input"
        label={t('mobile.serverLabel')}
        value={value}
        onChangeText={setValue}
        placeholder={t('mobile.serverPlaceholder')}
        keyboardType="url"
        returnKeyType="go"
        onSubmitEditing={() => void connect()}
        autoFocus={!saved}
        clearable
        clearLabel={t('mobile.clear')}
      />
      {error ? (
        <Text
          testID="server-error"
          accessibilityRole="alert"
          style={[type.footnote, { color: p.dangerText }]}
        >
          {error}
        </Text>
      ) : null}
      <Button
        testID="server-connect"
        label={busy ? t('mobile.connecting') : t('mobile.connect')}
        busy={busy}
        onPress={() => void connect()}
      />
    </AuthScreen>
  )
}
