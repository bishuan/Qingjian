import { compareTitles } from '@qingjian/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useBooks } from '../lib/queries'
import { useSeriesAsk } from '../lib/seriesAsk'
import { useUploads } from '../lib/uploads'
import { useUploadLimits } from './Import'
import s from './SeriesPrompt.module.css'

/**
 * 系列导入: before files are uploaded, asks whether they belong to a series.
 * 否 imports them as standalone books; 是 files them under a series the user
 * picks or creates, and the middle level they name freely (人物 / 季 / 卷),
 * stored in the import library as <系列>/<中间层>/<文件>.
 */
export function SeriesPrompt() {
  const { t } = useTranslation()
  const files = useSeriesAsk((a) => a.files)
  const done = useSeriesAsk((a) => a.done)
  const add = useUploads((u) => u.add)
  const limits = useUploadLimits()
  const { data } = useBooks()
  const [step, setStep] = useState<'ask' | 'series'>('ask')
  const [series, setSeries] = useState('')
  const [volume, setVolume] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  // Series already filed in the import library, and the middle levels of each.
  const known = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const b of data?.books ?? []) {
      if (!b.inSeries) continue
      const v = m.get(b.series) ?? new Set<string>()
      if (b.volume) v.add(b.volume)
      m.set(b.series, v)
    }
    return m
  }, [data])
  const seriesNames = [...known.keys()].sort(compareTitles)
  const volumes = [...(known.get(series.trim()) ?? [])].sort(compareTitles)

  const open = !!files?.length
  useEffect(() => {
    if (!open) return
    setStep('ask')
    setSeries('')
    setVolume('')
    ref.current?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && done()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, done])
  if (!open) return null

  const importAs = (place?: { series: string; volume: string }) => {
    add(files, limits, place)
    done()
  }
  const names = files.length === 1 ? files[0]!.name : t('series.files', { count: files.length })

  return (
    <div className={s.mask} onMouseDown={(e) => e.target === e.currentTarget && done()}>
      <div
        ref={ref}
        className={s.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={t('series.ask')}
        tabIndex={-1}
        data-testid="series-prompt"
      >
        {step === 'ask' ? (
          <>
            <h4>{t('series.ask')}</h4>
            <p className={s.files}>{names}</p>
            <p>{t('series.askDesc')}</p>
            <div className={s.acts}>
              <button className="wbtn sec" onClick={() => importAs()} data-testid="series-no">
                {t('series.no')}
              </button>
              <button className="wbtn pri" onClick={() => setStep('series')} data-testid="series-yes">
                {t('series.yes')}
              </button>
            </div>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (series.trim()) importAs({ series, volume })
            }}
          >
            <h4>{t('series.title')}</h4>
            <p className={s.files}>{names}</p>
            <label className={s.field}>
              <span>{t('series.name')}</span>
              <input
                autoFocus
                required
                maxLength={100}
                list="qj-series-names"
                value={series}
                placeholder={t('series.namePlaceholder')}
                onChange={(e) => setSeries(e.target.value)}
                data-testid="series-name"
              />
              <datalist id="qj-series-names">
                {seriesNames.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </label>
            {seriesNames.length ? (
              <div className={s.chips} aria-label={t('series.existing')}>
                {seriesNames.map((n) => (
                  <button
                    type="button"
                    key={n}
                    className={`chip ${series.trim() === n ? 'on' : ''}`}
                    onClick={() => setSeries(n)}
                    data-testid="series-existing"
                  >
                    {n}
                  </button>
                ))}
              </div>
            ) : null}
            <label className={s.field}>
              <span>{t('series.volume')}</span>
              <input
                maxLength={100}
                list="qj-series-volumes"
                value={volume}
                placeholder={t('series.volumePlaceholder')}
                onChange={(e) => setVolume(e.target.value)}
                data-testid="series-volume"
              />
              <datalist id="qj-series-volumes">
                {volumes.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </label>
            <small className={s.hint}>{t('series.volumeHint')}</small>
            <div className={s.acts}>
              <button type="button" className="wbtn sec" onClick={() => setStep('ask')}>
                {t('series.back')}
              </button>
              <button className="wbtn pri" disabled={!series.trim()} data-testid="series-import">
                {t('series.import')}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
