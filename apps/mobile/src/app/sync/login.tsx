import type { User } from '@qingjian/api'
import { useQuery } from '@tanstack/react-query'
import { Redirect, router, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Text } from 'react-native'
import { AuthScreen } from '../../components/AuthScreen'
import { Button, Field } from '../../components/ui'
import { apiFor, errorMessage, unwrap } from '../../lib/api'
import { useSession } from '../../lib/session'
import { type, usePalette } from '../../theme'

/** Optional sync: sign in, or create the first administrator on a fresh server (mirrors web Auth.tsx). */
export default function LoginScreen() {
  const server = useSession((s) => s.server)
  if (!server) return <Redirect href="/sync/server" />
  return <AuthForm server={server} />
}

function AuthForm({ server }: { server: string }) {
  const { t } = useTranslation()
  const p = usePalette()
  const params = useLocalSearchParams<{ setup?: string }>()
  const expired = useSession((s) => s.expired)
  const status = useQuery({
    queryKey: ['setup', server],
    queryFn: () => unwrap(apiFor(server).GET('/api/setup')),
    staleTime: 10_000,
  })
  const setup = status.data ? status.data.needsSetup : params.setup === '1'
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const shownName = name || (setup ? 'admin' : '')

  const submit = async () => {
    setError('')
    if (!shownName || !password) return
    if (setup && password.length < 8) return setError(t('auth.passwordHint'))
    if (setup && password !== confirm) return setError(t('auth.mismatch'))
    setBusy(true)
    try {
      const api = apiFor(server)
      const body = { name: shownName, password }
      const res = setup
        ? await unwrap(api.POST('/api/setup', { body }))
        : await unwrap(api.POST('/api/auth/login', { body }))
      await useSession.getState().signIn(res.token, res.user as User)
      // Back to the sync page, which now shows the server library and 立即同步.
      router.dismissTo('/sync')
    } catch (e) {
      setError(errorMessage(e, t('errors.unknown')))
      void status.refetch()
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthScreen
      title={setup ? t('auth.setupTitle') : t('auth.loginTitle')}
      subtitle={setup ? t('auth.setupDesc') : t('app.slogan')}
    >
      {expired && !setup ? (
        <Text style={[type.footnote, { color: p.text2, textAlign: 'center' }]}>
          {t('mobile.sessionExpired')}
        </Text>
      ) : null}
      <Field
        testID="login-name"
        label={t('auth.username')}
        value={shownName}
        onChangeText={setName}
        autoComplete="username"
        textContentType="username"
        maxLength={32}
        returnKeyType="next"
      />
      <Field
        testID="login-password"
        label={setup ? `${t('auth.password')}（${t('auth.passwordHint')}）` : t('auth.password')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete={setup ? 'new-password' : 'current-password'}
        returnKeyType={setup ? 'next' : 'go'}
        onSubmitEditing={setup ? undefined : () => void submit()}
      />
      {setup ? (
        <Field
          testID="login-confirm"
          label={t('auth.confirm')}
          value={confirm}
          onChangeText={setConfirm}
          secureTextEntry
          autoComplete="new-password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
      ) : null}
      {error ? (
        <Text testID="login-error" accessibilityRole="alert" style={[type.footnote, { color: p.dangerText }]}>
          {error}
        </Text>
      ) : null}
      <Button
        testID="login-submit"
        label={setup ? t('auth.create') : t('auth.login')}
        busy={busy}
        onPress={() => void submit()}
      />
      {setup ? (
        <Text style={[type.footnote, { color: p.text2, textAlign: 'center' }]}>{t('auth.singleUser')}</Text>
      ) : null}
      <Button
        testID="login-change-server"
        kind="text"
        label={`${t('mobile.changeServer')} · ${server.replace(/^https?:\/\//, '')}`}
        onPress={() => router.replace('/sync/server')}
      />
    </AuthScreen>
  )
}
