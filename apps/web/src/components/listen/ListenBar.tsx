import {
  chapterProgress,
  SLEEP_CHOICES,
  SPEEDS,
  speedLabel,
  timeLeft,
  type SleepChoice,
} from '@qingjian/core/tts'
import type { TFunction } from 'i18next'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../Icon'
import { useTtsSettings } from '../../lib/listen/api'
import { hasWebSpeech } from '../../lib/listen/engines'
import { bindMediaSession, type MediaBook } from '../../lib/listen/media'
import {
  next,
  prev,
  setSleep,
  setSpeed,
  setVoice,
  toggle,
  useListen,
  type ListenEngine,
} from '../../lib/listen/session'
import { sortVoices, waitForVoices, type VoiceLike } from '../../lib/listen/speech'
import { useSettings } from '../../lib/store'
import s from './listen.module.css'

/**
 * The 听书 player in the reader (PRD §4.5, DRD §7.5): 上一句 / 播放暂停 /
 * 下一句, the sentence being read with the chapter's progress, 语速, 音色
 * and 定时 (minutes or 本章结束), and 关闭听书. While it is open the system's
 * media controls show the book too (Media Session API, where there is one).
 */
export function ListenBar({ lang, book, onClose }: { lang: string; book?: MediaBook; onClose(): void }) {
  const { t } = useTranslation()
  const st = useListen()
  const title = book?.title ?? ''
  const author = book?.author
  const cover = book?.cover
  useEffect(() => bindMediaSession({ title, author, cover }), [title, author, cover])
  const setTTS = useSettings((x) => x.setTTS)
  const [menu, setMenu] = useState<null | 'voice' | 'timer'>(null)
  const cur = st.items[st.index]
  const playing = st.status === 'playing' || st.status === 'loading'
  const progress = chapterProgress(st.items, st.index)

  // The timer's countdown.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!st.sleepAt) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [st.sleepAt])

  const cycleSpeed = () => {
    const i = SPEEDS.findIndex((x) => Math.abs(x - st.speed) < 1e-6)
    const v = SPEEDS[(i + 1) % SPEEDS.length]!
    setSpeed(v)
    setTTS({ speed: v })
  }
  const timerLabel =
    st.sleep === 'chapter' ? t('tts.timers.chapter') : st.sleepAt ? timeLeft(st.sleepAt, now) : t('tts.timer')

  return (
    <div
      className={s.bar}
      role="region"
      aria-label={t('tts.web.bar')}
      data-testid="listen-bar"
      data-status={st.status}
      data-index={st.index}
      data-engine={st.engine}
    >
      <div className={s.controls}>
        <button
          className="icon-btn"
          onClick={prev}
          disabled={st.index <= 0}
          aria-label={t('tts.prev')}
          title={t('tts.prev')}
          data-testid="listen-prev"
        >
          <Icon name="prev" size={20} />
        </button>
        <button
          className={s.play}
          onClick={toggle}
          aria-label={playing ? t('tts.pause') : t('tts.play')}
          title={playing ? t('tts.pause') : t('tts.play')}
          data-testid="listen-toggle"
        >
          <Icon name={playing ? 'pause' : 'play'} size={20} />
        </button>
        <button
          className="icon-btn"
          onClick={next}
          disabled={st.index >= st.items.length - 1}
          aria-label={t('tts.next')}
          title={t('tts.next')}
          data-testid="listen-next"
        >
          <Icon name="next" size={20} />
        </button>
      </div>
      <div className={s.now}>
        <div className={s.meta}>
          <span>{t(`tts.states.${st.status}`)}</span>
          {cur?.chapter ? <span className={s.chapter}>{cur.chapter}</span> : null}
        </div>
        <div className={s.text} data-testid="listen-sentence" title={cur?.text}>
          {cur?.text ?? '\u00a0'}
        </div>
        <div
          className="bar"
          aria-label={t('tts.progress')}
          role="progressbar"
          aria-valuenow={Math.round(progress * 100)}
        >
          <i style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      </div>
      <div className={s.opts}>
        <button
          className={s.chip}
          onClick={cycleSpeed}
          aria-label={`${t('tts.speed')} ${speedLabel(st.speed)}`}
          title={t('tts.speed')}
          data-testid="listen-speed"
        >
          {speedLabel(st.speed)}
        </button>
        <button
          className={`${s.chip} ${menu === 'voice' ? s.on : ''}`}
          onClick={() => setMenu(menu === 'voice' ? null : 'voice')}
          aria-expanded={menu === 'voice'}
          title={t('tts.voice')}
          data-testid="listen-voice"
        >
          <Icon name="mic" size={16} />
          <span className={s.chipText}>{t('tts.voice')}</span>
        </button>
        <button
          className={`${s.chip} ${menu === 'timer' || st.sleep !== 'off' ? s.on : ''}`}
          onClick={() => setMenu(menu === 'timer' ? null : 'timer')}
          aria-expanded={menu === 'timer'}
          title={t('tts.timer')}
          data-testid="listen-timer"
        >
          <Icon name="timer" size={16} />
          <span className={s.chipText} data-testid="listen-timer-label">
            {timerLabel}
          </span>
        </button>
        <button
          className="icon-btn"
          onClick={onClose}
          aria-label={t('tts.close')}
          title={t('tts.close')}
          data-testid="listen-close"
        >
          <Icon name="x" size={18} />
        </button>
      </div>
      {menu === 'voice' ? (
        <VoiceMenu
          lang={lang}
          engine={st.engine}
          voiceURI={st.voiceURI}
          onPick={(e, uri) => {
            void setVoice(e, uri)
            setTTS({ engine: e, voiceURI: uri })
            setMenu(null)
          }}
        />
      ) : null}
      {menu === 'timer' ? (
        <div className={`pop ${s.menu}`} role="menu" data-testid="listen-timer-menu">
          {SLEEP_CHOICES.map((c) => (
            <button
              key={String(c)}
              role="menuitemradio"
              aria-checked={st.sleep === c}
              className={`toc-item ${st.sleep === c ? 'cur' : ''}`}
              onClick={() => {
                setSleep(c)
                setMenu(null)
              }}
              data-testid={`listen-timer-${c}`}
            >
              <span>{sleepLabel(c, t)}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function sleepLabel(c: SleepChoice, t: TFunction): string {
  if (c === 'off') return t('tts.timers.off')
  if (c === 'chapter') return t('tts.timers.chapter')
  return t('tts.timers.minutes', { count: c })
}

/** The voices to pick from: the cloud voice (when the server has one) and this browser's. */
function VoiceMenu(props: {
  lang: string
  engine: ListenEngine
  voiceURI: string
  onPick(e: ListenEngine, voiceURI: string): void
}) {
  const { t } = useTranslation()
  const { data: cloud } = useTtsSettings()
  const [voices, setVoices] = useState<VoiceLike[] | null>(null)
  useEffect(() => {
    if (!hasWebSpeech()) return setVoices([])
    let live = true
    void waitForVoices(window.speechSynthesis).then((v) => live && setVoices(sortVoices(v, props.lang)))
    return () => {
      live = false
    }
  }, [props.lang])
  const sys = props.engine === 'system'
  return (
    <div className={`pop ${s.menu} ${s.voices}`} role="menu" data-testid="listen-voice-menu">
      <div className="set-label">{t('tts.web.voiceCloud')}</div>
      {cloud?.configured ? (
        <button
          role="menuitemradio"
          aria-checked={!sys}
          className={`toc-item ${!sys ? 'cur' : ''}`}
          onClick={() => props.onPick('cloud', props.voiceURI)}
          data-testid="listen-voice-cloud"
        >
          <span>{t('tts.web.voiceCloudName', { voice: cloud.voice })}</span>
        </button>
      ) : (
        <p className={s.hint}>{t('tts.web.cloudNotSet')}</p>
      )}
      <div className="set-label">{t('tts.web.voiceSystem')}</div>
      {hasWebSpeech() ? (
        <button
          role="menuitemradio"
          aria-checked={sys && !props.voiceURI}
          className={`toc-item ${sys && !props.voiceURI ? 'cur' : ''}`}
          onClick={() => props.onPick('system', '')}
          data-testid="listen-voice-default"
        >
          <span>{t('tts.web.voiceBrowser')}</span>
        </button>
      ) : null}
      {(voices ?? []).slice(0, 30).map((v) => (
        <button
          key={v.voiceURI}
          role="menuitemradio"
          aria-checked={sys && props.voiceURI === v.voiceURI}
          className={`toc-item ${sys && props.voiceURI === v.voiceURI ? 'cur' : ''}`}
          onClick={() => props.onPick('system', v.voiceURI)}
          data-testid="listen-voice-option"
        >
          <span>{v.name}</span>
          <small>{v.lang}</small>
        </button>
      ))}
      {voices && !voices.length ? <p className={s.hint}>{t('tts.web.noVoices')}</p> : null}
    </div>
  )
}
