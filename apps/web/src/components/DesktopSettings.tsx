/**
 * Settings that exist only in the desktop app (apps/desktop): connection
 * mode (the local library replicating to an optional sync server), the
 * system tray and the update check. They talk to /desktop/api on the
 * desktop's embedded server, never to the library API.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  checkUpdate,
  connectSync,
  desktop,
  disconnectSync,
  getPrefs,
  getSync,
  getUpdate,
  openRelease,
  setPrefs,
  syncNow,
  type DesktopPrefs,
} from '../lib/desktop'
import { timeLabel } from '../lib/notes'
import { useUI } from '../lib/store'
import s from '../routes/Settings.module.css'
import { Confirm } from './Confirm'

export const desktopKeys = {
  sync: ['desktop', 'sync'] as const,
  prefs: ['desktop', 'prefs'] as const,
  update: ['desktop', 'update'] as const,
}

export function DesktopSync() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const showToast = useUI((u) => u.showToast)
  const { data: st } = useQuery({
    queryKey: desktopKeys.sync,
    queryFn: getSync,
    refetchInterval: (q) => (q.state.data?.connected ? 2000 : false),
  })
  const [server, setServer] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<'connect' | 'sync' | 'disconnect' | null>(null)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const set = (v: Awaited<ReturnType<typeof getSync>>) => qc.setQueryData(desktopKeys.sync, v)
  const { data: prefs } = useQuery({ queryKey: desktopKeys.prefs, queryFn: getPrefs })
  const savePrefs = async (p: Partial<DesktopPrefs>) => {
    try {
      qc.setQueryData(desktopKeys.prefs, await setPrefs(p))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const connect = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy('connect')
    try {
      set(await connectSync(server.trim() || st?.server || '', name.trim() || st?.user || '', password))
      setPassword('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }
  const runNow = async () => {
    setError('')
    setBusy('sync')
    try {
      set(await syncNow())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      void qc.invalidateQueries({ queryKey: desktopKeys.sync })
    } finally {
      setBusy(null)
    }
  }
  const disconnect = async () => {
    setBusy('disconnect')
    try {
      set(await disconnectSync())
      setConfirm(false)
      showToast(t('desktop.disconnected'))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  const live = st?.connected && st.state !== 'unauthorized'
  const r = st?.lastResult
  return (
    <div className={s.form} style={{ maxWidth: 520 }} data-testid="desktop-sync">
      <div>
        <div className="set-label" style={{ marginTop: 0 }}>
          {t('desktop.syncTitle')}
        </div>
        <p className={s.desc}>{t('desktop.syncDesc')}</p>
        <p className={s.desc}>{t('desktop.syncScope')}</p>
      </div>
      {live ? (
        <>
          <div className="group">
            <div className="row">
              <span className="rt" data-testid="sync-connected">
                {t('desktop.connected', { server: st.server, user: st.user })}
              </span>
            </div>
            <div className="row">
              <span className="rt" data-testid="sync-state" data-state={st.state}>
                {t(`desktop.states.${st.state}`)}
              </span>
              <span className="rv">
                {st.lastSyncAt
                  ? t('desktop.lastSync', { time: timeLabel(st.lastSyncAt, t) })
                  : t('desktop.never')}
              </span>
            </div>
            {r ? (
              <div className="row">
                <span className="rv" data-testid="sync-result">
                  {t('desktop.result', { up: r.up, down: r.down, linked: r.linked })}
                  {r.conflicts ? ` · ${t('desktop.conflicts', { count: r.conflicts })}` : ''}
                </span>
              </div>
            ) : null}
          </div>
          <div className="set-label">{t('desktop.transfersTitle')}</div>
          <div className="group">
            {(['autoDownload', 'autoUpload'] as const).map((k) => (
              <div className="row" key={k}>
                <span className="rt">{t(`desktop.${k}`)}</span>
                <button
                  className={`switch ${prefs?.[k] ? 'on' : ''}`}
                  role="switch"
                  aria-checked={!!prefs?.[k]}
                  aria-label={t(`desktop.${k}`)}
                  disabled={!prefs}
                  onClick={() => void savePrefs({ [k]: !prefs?.[k] })}
                  data-testid={k === 'autoDownload' ? 'auto-download' : 'auto-upload'}
                />
              </div>
            ))}
          </div>
          <p className={s.desc}>{t('desktop.transfersDesc')}</p>
          {st.error ? (
            <div className="form-error" role="alert">
              {t('desktop.failed', { detail: st.error })}
            </div>
          ) : null}
          {error ? (
            <div className="form-error" role="alert">
              {error}
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="wbtn"
              disabled={!!busy || st.running}
              onClick={() => void runNow()}
              data-testid="sync-now"
            >
              {busy === 'sync' || st.running ? t('desktop.syncing') : t('desktop.syncNow')}
            </button>
            <button
              className="wbtn sec"
              disabled={!!busy}
              onClick={() => setConfirm(true)}
              data-testid="sync-disconnect"
            >
              {t('desktop.disconnect')}
            </button>
          </div>
        </>
      ) : (
        <form className={s.form} onSubmit={(e) => void connect(e)} data-testid="sync-form">
          {st?.connected ? (
            <div className="form-error" role="alert">
              {t('desktop.states.unauthorized')}
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="sync-server">{t('desktop.server')}</label>
            <input
              id="sync-server"
              value={server}
              onChange={(e) => setServer(e.target.value)}
              placeholder={st?.server || t('desktop.serverPlaceholder')}
              autoComplete="url"
              spellCheck={false}
              data-testid="sync-server"
            />
          </div>
          <div className="field">
            <label htmlFor="sync-user">{t('desktop.username')}</label>
            <input
              id="sync-user"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={st?.user || ''}
              autoComplete="username"
              spellCheck={false}
              data-testid="sync-user"
            />
          </div>
          <div className="field">
            <label htmlFor="sync-password">{t('desktop.password')}</label>
            <input
              id="sync-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              data-testid="sync-password"
            />
          </div>
          {error ? (
            <div className="form-error" role="alert" data-testid="sync-error">
              {error}
            </div>
          ) : null}
          <button
            className="wbtn"
            type="submit"
            disabled={!!busy || !password || !(server.trim() || st?.server) || !(name.trim() || st?.user)}
            style={{ alignSelf: 'flex-start' }}
            data-testid="sync-connect"
          >
            {busy === 'connect'
              ? t('desktop.connecting')
              : st?.connected
                ? t('desktop.reconnect')
                : t('desktop.connect')}
          </button>
        </form>
      )}
      {st ? (
        <p className={s.desc}>
          {t(st.credentials === 'keyring' ? 'desktop.credentialsKeyring' : 'desktop.credentialsFile')}
        </p>
      ) : null}
      {confirm ? (
        <Confirm
          title={t('desktop.disconnect')}
          body={t('desktop.disconnectConfirm')}
          action={t('desktop.disconnect')}
          busy={busy === 'disconnect'}
          onConfirm={() => void disconnect()}
          onCancel={() => setConfirm(false)}
        />
      ) : null}
    </div>
  )
}

export function DesktopWindow() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const { data: prefs } = useQuery({ queryKey: desktopKeys.prefs, queryFn: getPrefs })
  const { data: upd } = useQuery({ queryKey: desktopKeys.update, queryFn: getUpdate })
  const [checking, setChecking] = useState(false)
  const tray = !!desktop?.tray
  const save = async (p: Partial<DesktopPrefs>) => {
    qc.setQueryData(desktopKeys.prefs, await setPrefs(p))
    void qc.invalidateQueries({ queryKey: desktopKeys.update })
  }
  const check = async () => {
    setChecking(true)
    try {
      qc.setQueryData(desktopKeys.update, await checkUpdate())
    } finally {
      setChecking(false)
    }
  }
  const last = upd?.last
  return (
    <div className={s.form} style={{ maxWidth: 520 }} data-testid="desktop-window">
      <div className="set-label" style={{ marginTop: 0 }}>
        {t('desktop.trayTitle')}
      </div>
      <div className="group">
        <div className="row">
          <span className="rt">{t('desktop.closeToTray')}</span>
          <button
            className={`switch ${prefs?.closeToTray && tray ? 'on' : ''}`}
            role="switch"
            aria-checked={!!prefs?.closeToTray && tray}
            aria-label={t('desktop.closeToTray')}
            disabled={!tray || !prefs}
            onClick={() => void save({ closeToTray: !prefs?.closeToTray })}
            data-testid="close-to-tray"
          />
        </div>
      </div>
      <p className={s.desc}>{t(tray ? 'desktop.closeToTrayDesc' : 'desktop.noTray')}</p>

      <div className="set-label">{t('desktop.updateTitle')}</div>
      <div className="group">
        <div className="row">
          <span className="rt">{t('desktop.checkUpdates')}</span>
          <button
            className={`switch ${prefs?.checkUpdates ? 'on' : ''}`}
            role="switch"
            aria-checked={!!prefs?.checkUpdates}
            aria-label={t('desktop.checkUpdates')}
            disabled={!prefs}
            onClick={() => void save({ checkUpdates: !prefs?.checkUpdates })}
            data-testid="check-updates"
          />
        </div>
        {last ? (
          <div className="row">
            <span className="rv" data-testid="update-status">
              {last.error
                ? t('desktop.checkFailed', { detail: last.error })
                : last.newer
                  ? t('desktop.available', { version: last.latest })
                  : t('desktop.upToDate', { version: last.current })}
            </span>
            {last.newer && last.url ? (
              <button className="wbtn sec" onClick={() => void openRelease(last.url!)}>
                {t('desktop.view')}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
      <p className={s.desc}>{t('desktop.checkUpdatesDesc')}</p>
      <button
        className="wbtn sec"
        style={{ alignSelf: 'flex-start' }}
        disabled={checking}
        onClick={() => void check()}
        data-testid="check-now"
      >
        {checking ? t('desktop.checking') : t('desktop.checkNow')}
      </button>
    </div>
  )
}
