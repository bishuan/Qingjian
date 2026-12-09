import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Logo } from './Logo'

const KEY = 'qingjian.splashShown'

/** F-SP-01..03: brand splash, once per browser session, skippable, ≤ 2.2s. */
export function Splash() {
  const { t } = useTranslation()
  const [state, setState] = useState<'on' | 'out' | 'gone'>(() =>
    typeof sessionStorage !== 'undefined' && sessionStorage.getItem(KEY) ? 'gone' : 'on',
  )
  useEffect(() => {
    if (state !== 'on') return
    sessionStorage.setItem(KEY, '1')
    const a = setTimeout(() => setState('out'), 1700)
    return () => clearTimeout(a)
  }, [state])
  useEffect(() => {
    if (state !== 'out') return
    const b = setTimeout(() => setState('gone'), 500)
    return () => clearTimeout(b)
  }, [state])
  if (state === 'gone') return null
  return (
    <div className={`splash${state === 'out' ? ' out' : ''}`} aria-hidden={state === 'out'}>
      <button className="skip" onClick={() => setState('out')}>
        {t('app.skip')}
      </button>
      <div className="anim">
        <Logo size={96} />
      </div>
      <h1 className="anim d2">{t('app.name')}</h1>
      <p className="anim d3">{t('app.slogan')}</p>
    </div>
  )
}
