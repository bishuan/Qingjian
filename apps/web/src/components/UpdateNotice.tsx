/**
 * Desktop app only: a quiet notice in the corner when GitHub has a newer
 * release (the desktop checks at startup unless turned off in Settings).
 * It links to the release page; the app never updates itself.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { desktop, getUpdate, openRelease, setPrefs } from '../lib/desktop'
import { desktopKeys } from './DesktopSettings'
import { Icon } from './Icon'
import s from './UpdateNotice.module.css'

export function UpdateNotice() {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const { data } = useQuery({
    queryKey: desktopKeys.update,
    queryFn: getUpdate,
    enabled: !!desktop,
    // The startup check runs a few seconds after launch: ask until it has answered.
    refetchInterval: (q) => (q.state.data && (q.state.data.last || !q.state.data.enabled) ? false : 3000),
  })
  const last = data?.last
  if (!data?.notice || !last?.latest || !last.url) return null
  const dismiss = async () => {
    await setPrefs({ dismissedUpdate: last.latest })
    void qc.invalidateQueries({ queryKey: desktopKeys.update })
    void qc.invalidateQueries({ queryKey: desktopKeys.prefs })
  }
  return (
    <div className={s.notice} role="status" data-testid="update-notice">
      <span>
        <b>{t('desktop.available', { version: last.latest })}</b>
      </span>
      <a
        className={s.view}
        href={last.url}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => {
          e.preventDefault()
          void openRelease(last.url!)
        }}
        data-testid="update-view"
      >
        {t('desktop.view')}
      </a>
      <button
        className="icon-btn"
        aria-label={t('desktop.dismiss')}
        title={t('desktop.dismiss')}
        onClick={() => void dismiss()}
        data-testid="update-dismiss"
      >
        <Icon name="x" size={16} />
      </button>
    </div>
  )
}
