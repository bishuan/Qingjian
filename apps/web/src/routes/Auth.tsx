import { useQueryClient } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Ambient } from '../components/Ambient'
import { Logo } from '../components/Logo'
import { api, errorMessage, unwrap } from '../lib/api'
import { keys } from '../lib/queries'
import s from './Auth.module.css'

function AuthForm({ mode }: { mode: 'setup' | 'login' }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as { next?: string }
  const [name, setName] = useState(mode === 'setup' ? 'admin' : '')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (mode === 'setup' && password !== confirm) return setError(t('auth.mismatch'))
    setBusy(true)
    try {
      const res =
        mode === 'setup'
          ? await unwrap(api.POST('/api/setup', { body: { name, password } }))
          : await unwrap(api.POST('/api/auth/login', { body: { name, password } }))
      qc.setQueryData(keys.me, { user: res.user, multiUser: false })
      await qc.invalidateQueries({ queryKey: keys.setup })
      // First run lands on the (empty) shelf: it offers both import and
      // "add a library", and the shelf is the home page everywhere else too.
      await navigate({ to: mode === 'setup' ? '/' : (search.next ?? '/') })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={s.page}>
      <Ambient />
      <form className={s.card} onSubmit={submit}>
        <div className={s.head}>
          <Logo size={64} />
          <h1>{mode === 'setup' ? t('auth.setupTitle') : t('auth.loginTitle')}</h1>
          {mode === 'setup' ? (
            <p>{t('auth.setupDesc')}</p>
          ) : (
            <div className={s.slogan}>{t('app.slogan')}</div>
          )}
        </div>
        <div className="field">
          <label htmlFor="name">{t('auth.username')}</label>
          <input
            id="name"
            name="username"
            autoComplete="username"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            maxLength={32}
            autoFocus
          />
        </div>
        <div className="field">
          <label htmlFor="password">
            {t('auth.password')}
            {mode === 'setup' ? `（${t('auth.passwordHint')}）` : ''}
          </label>
          <input
            id="password"
            type="password"
            autoComplete={mode === 'setup' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={mode === 'setup' ? 8 : 1}
          />
        </div>
        {mode === 'setup' ? (
          <div className="field">
            <label htmlFor="confirm">{t('auth.confirm')}</label>
            <input
              id="confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              required
              minLength={8}
            />
          </div>
        ) : null}
        <div className="form-error" role="alert">
          {error}
        </div>
        <button className="wbtn pri lg" type="submit" disabled={busy}>
          {mode === 'setup' ? t('auth.create') : t('auth.login')}
        </button>
        {mode === 'setup' ? <p className={s.note}>{t('auth.singleUser')}</p> : null}
      </form>
    </div>
  )
}

export const SetupPage = () => <AuthForm mode="setup" />
export const LoginPage = () => <AuthForm mode="login" />
