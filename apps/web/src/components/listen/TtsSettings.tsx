import { maskKey, normalizeBaseUrl } from '@qingjian/core'
import { SPEEDS, speedLabel } from '@qingjian/core/tts'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../Icon'
import { errorMessage } from '../../lib/api'
import { useAiSettings } from '../../lib/ai'
import { testTts, useDeleteTtsSettings, useSaveTtsSettings, useTtsSettings } from '../../lib/listen/api'
import { CloudEngine, hasWebSpeech, WebSpeechEngine, type SpeechEngine } from '../../lib/listen/engines'
import { pickVoice, sortVoices, waitForVoices, type VoiceLike } from '../../lib/listen/speech'
import { useSettings, useUI } from '../../lib/store'
import s from '../../routes/Settings.module.css'

/**
 * 设置 › 听书 on the Web: system voices or the cloud voice, the system voice
 * and the default speed (this browser), and the cloud voice's endpoint (on
 * the server, the key encrypted there) with 测试.
 */
export function TtsSettings() {
  const { t, i18n } = useTranslation()
  const showToast = useUI((u) => u.showToast)
  const { tts: prefs, setTTS } = useSettings()
  const { data } = useTtsSettings()
  const { data: aiData } = useAiSettings()
  const save = useSaveTtsSettings()
  const remove = useDeleteTtsSettings()
  const [voices, setVoices] = useState<VoiceLike[]>([])
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [voice, setVoice] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState('')
  const [test, setTest] = useState<{ state: 'idle' | 'busy' | 'ok' | 'fail'; text?: string }>({
    state: 'idle',
  })
  const preview = useRef<SpeechEngine | null>(null)
  const loaded = useRef(false)
  const lang = i18n.language.startsWith('en') ? 'en' : 'zh-CN'

  useEffect(() => {
    if (!hasWebSpeech()) return
    let live = true
    void waitForVoices(window.speechSynthesis).then((v) => live && setVoices(sortVoices(v, lang)))
    return () => {
      live = false
      preview.current?.dispose()
    }
  }, [lang])
  useEffect(() => {
    if (!data || loaded.current) return
    loaded.current = true
    setBaseUrl(data.baseUrl)
    setModel(data.model)
    setVoice(data.voice)
  }, [data])
  const hasKey = !!data?.keyLast4

  const listen = (engine: 'system' | 'cloud') => {
    preview.current?.dispose()
    const e =
      engine === 'cloud'
        ? new CloudEngine()
        : new WebSpeechEngine(pickVoice(voices, lang, prefs.voiceURI || undefined), lang)
    preview.current = e
    e.speak(t('tts.cloud.previewText'), prefs.speed).catch((err: unknown) => showToast(errorMessage(err)))
  }

  const runTest = async () => {
    setError('')
    setTest({ state: 'busy' })
    try {
      const r = await testTts({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        voice: voice.trim(),
        apiKey: apiKey.trim(),
      })
      setTest(
        r.ok
          ? { state: 'ok', text: t('tts.cloud.testOk', { ms: r.latencyMs }) }
          : {
              state: 'fail',
              text:
                t('tts.cloud.testFailed', { reason: t(`ai.errors.${r.kind ?? 'unknown'}`) }) +
                (r.message ? ` · ${r.message}` : ''),
            },
      )
    } catch (err) {
      setTest({ state: 'fail', text: errorMessage(err) })
    }
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    if (!normalizeBaseUrl(baseUrl)) return setError(t('tts.cloud.invalidUrl'))
    if (!model.trim() || !voice.trim()) return setError(t('tts.cloud.required'))
    try {
      const r = await save.mutateAsync({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        voice: voice.trim(),
        apiKey: apiKey.trim() || undefined,
      })
      setBaseUrl(r.baseUrl)
      setApiKey('')
      showToast(t('tts.cloud.saved'))
    } catch (err) {
      setError(errorMessage(err))
    }
  }
  const clear = async () => {
    if (!window.confirm(t('tts.cloud.clearConfirm'))) return
    await remove.mutateAsync()
    setBaseUrl('')
    setModel('')
    setVoice('')
    setApiKey('')
    setTest({ state: 'idle' })
    if (prefs.engine === 'cloud') setTTS({ engine: 'system' })
    showToast(t('tts.cloud.cleared'))
  }

  return (
    <div className={s.form} style={{ maxWidth: 560 }} data-testid="tts-settings">
      <div>
        <div className="group-t">{t('tts.cloud.engine')}</div>
        <div className="segc" role="radiogroup" aria-label={t('tts.cloud.engine')} data-testid="tts-engine">
          {(['system', 'cloud'] as const).map((k) => (
            <button
              key={k}
              role="radio"
              aria-checked={prefs.engine === k}
              className={prefs.engine === k ? 'on' : ''}
              onClick={() => setTTS({ engine: k })}
              disabled={k === 'cloud' && !data?.configured}
              data-testid={`tts-engine-${k}`}
            >
              {t(k === 'system' ? 'tts.web.voiceSystem' : 'tts.web.voiceCloud')}
            </button>
          ))}
        </div>
        <div className={s.desc}>{t('tts.cloud.engineDesc')}</div>
      </div>

      <div className="field">
        <label htmlFor="tts-system-voice">{t('tts.cloud.systemVoice')}</label>
        <div className={s.aiActs}>
          <select
            id="tts-system-voice"
            value={prefs.voiceURI}
            onChange={(e) => setTTS({ voiceURI: e.target.value })}
            disabled={!hasWebSpeech()}
            data-testid="tts-system-voice"
            style={{ flex: 1, minWidth: 0 }}
          >
            <option value="">{t('tts.web.voiceBrowser')}</option>
            {voices.map((v) => (
              <option key={v.voiceURI} value={v.voiceURI}>
                {v.name} · {v.lang}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="wbtn sec"
            onClick={() => listen('system')}
            disabled={!hasWebSpeech()}
            data-testid="tts-preview-system"
          >
            <Icon name="volume" size={18} />
            {t('tts.cloud.preview')}
          </button>
        </div>
        {!hasWebSpeech() ? <div className={s.desc}>{t('tts.web.noSpeech')}</div> : null}
      </div>

      <div>
        <div className="group-t">{t('tts.cloud.speed')}</div>
        <div className="segc" role="radiogroup" aria-label={t('tts.cloud.speed')} data-testid="tts-speed">
          {SPEEDS.map((v) => (
            <button
              key={v}
              role="radio"
              aria-checked={Math.abs(prefs.speed - v) < 1e-6}
              className={Math.abs(prefs.speed - v) < 1e-6 ? 'on' : ''}
              onClick={() => setTTS({ speed: v })}
            >
              {speedLabel(v)}
            </button>
          ))}
        </div>
      </div>

      <div className={s.aiNote}>
        <Icon name="info" size={18} />
        <div>
          <b>{t('tts.cloud.title')}</b>
          <p>{t('tts.cloud.desc')}</p>
        </div>
      </div>
      <form className={s.aiForm} onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor="tts-base">{t('tts.cloud.baseUrl')}</label>
          <input
            id="tts-base"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={t('tts.cloud.baseUrlPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            data-testid="tts-base-url"
          />
        </div>
        <div className="field">
          <label htmlFor="tts-model">{t('tts.cloud.model')}</label>
          <input
            id="tts-model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={t('tts.cloud.modelPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            data-testid="tts-model"
          />
        </div>
        <div className="field">
          <label htmlFor="tts-voice">{t('tts.cloud.voice')}</label>
          <input
            id="tts-voice"
            value={voice}
            onChange={(e) => setVoice(e.target.value)}
            placeholder={t('tts.cloud.voicePlaceholder')}
            autoComplete="off"
            spellCheck={false}
            data-testid="tts-voice"
          />
        </div>
        <div className="field">
          <label htmlFor="tts-key">
            {t('tts.cloud.apiKey')}
            {hasKey ? (
              <span className={s.aiKeySaved} data-testid="tts-key-saved">
                {t('tts.cloud.keySaved', { masked: maskKey(data!.keyLast4) })}
              </span>
            ) : null}
          </label>
          <input
            id="tts-key"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={
              hasKey ? t('tts.cloud.keyKeep') : aiData?.configured ? t('tts.cloud.keyFromAi') : 'sk-…'
            }
            autoComplete="new-password"
            spellCheck={false}
            data-testid="tts-key"
          />
        </div>
        {error ? (
          <div className="form-error" role="alert">
            {error}
          </div>
        ) : null}
        {test.state === 'ok' || test.state === 'fail' ? (
          <div
            className={`${s.aiTest} ${test.state === 'ok' ? s.ok : s.err}`}
            role="status"
            data-testid={test.state === 'ok' ? 'tts-test-ok' : 'tts-test-failed'}
          >
            <Icon name={test.state === 'ok' ? 'check' : 'info'} size={16} />
            {test.text}
          </div>
        ) : null}
        <div className={s.aiActs}>
          <button
            type="button"
            className="wbtn sec"
            onClick={() => void runTest()}
            disabled={test.state === 'busy'}
            data-testid="tts-test"
          >
            {test.state === 'busy' ? t('tts.cloud.testing') : t('tts.cloud.test')}
          </button>
          <button type="submit" className="wbtn pri" disabled={save.isPending} data-testid="tts-save">
            {t('tts.cloud.save')}
          </button>
          {data?.configured ? (
            <button
              type="button"
              className="wbtn sec"
              onClick={() => listen('cloud')}
              data-testid="tts-preview-cloud"
            >
              <Icon name="volume" size={18} />
              {t('tts.cloud.preview')}
            </button>
          ) : null}
          <span style={{ flex: 1 }} />
          {data?.configured ? (
            <button
              type="button"
              className="wbtn ghost danger"
              onClick={() => void clear()}
              data-testid="tts-clear"
            >
              {t('tts.cloud.clear')}
            </button>
          ) : null}
        </div>
      </form>
    </div>
  )
}
