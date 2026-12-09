import { FONT_SIZE, THEMES, type FontName, type Spacing, type ThemeName } from '@qingjian/reader'
import { useTranslation } from 'react-i18next'
import { useSettings } from '../lib/store'

const FONT_KEYS: FontName[] = ['serif', 'kai', 'sans']
const FONT_LABEL: Record<FontName, string> = { serif: '宋体', kai: '楷体', sans: '黑体' }
const SPACINGS: Spacing[] = ['compact', 'standard', 'loose']

/** 字号 14–26 / 字体 / 行距 / 背景 / 翻页 (PRD F-RD-06), shared by the reader popover and Settings. */
export function AppearanceControls() {
  const { t } = useTranslation()
  const { flow, setFlow } = useSettings()
  return (
    <div>
      <FontControls />
      <ThemeControls />
      <div className="set-label">{t('reader.flow')}</div>
      <div className="segc">
        {(['paginated', 'scrolled'] as const).map((f) => (
          <button key={f} className={flow === f ? 'on' : ''} onClick={() => setFlow(f)}>
            {t(`reader.${f}`)}
          </button>
        ))}
      </div>
    </div>
  )
}

function FontControls() {
  const { t } = useTranslation()
  const { reader, setReader } = useSettings()
  return (
    <>
      <div className="set-label" style={{ marginTop: 0 }}>
        {t('reader.fontSize')}
      </div>
      <div className="fs-row">
        <button
          className="step"
          style={{ fontSize: 13 }}
          onClick={() => setReader({ fontSize: Math.max(FONT_SIZE.min, reader.fontSize - 1) })}
          disabled={reader.fontSize <= FONT_SIZE.min}
          aria-label="A-"
        >
          A
        </button>
        <div className="val" data-testid="font-size">
          {reader.fontSize}
        </div>
        <button
          className="step"
          style={{ fontSize: 19 }}
          onClick={() => setReader({ fontSize: Math.min(FONT_SIZE.max, reader.fontSize + 1) })}
          disabled={reader.fontSize >= FONT_SIZE.max}
          aria-label="A+"
        >
          A
        </button>
      </div>
      <div className="set-label">{t('reader.font')}</div>
      <div className="segc">
        {FONT_KEYS.map((f) => (
          <button key={f} className={reader.font === f ? 'on' : ''} onClick={() => setReader({ font: f })}>
            {FONT_LABEL[f]}
          </button>
        ))}
      </div>
      <div className="set-label">{t('reader.spacing')}</div>
      <div className="segc">
        {SPACINGS.map((sp) => (
          <button
            key={sp}
            className={reader.spacing === sp ? 'on' : ''}
            onClick={() => setReader({ spacing: sp })}
          >
            {t(`reader.${sp}`)}
          </button>
        ))}
      </div>
    </>
  )
}

/** Reading background (纸白 / 护眼 / 羊皮 / 夜间), also used by the PDF view. */
export function ThemeControls({ first = false }: { first?: boolean }) {
  const { t } = useTranslation()
  const { reader, setReader } = useSettings()
  return (
    <>
      <div className="set-label" style={first ? { marginTop: 0 } : undefined}>
        {t('reader.background')}
      </div>
      <div className="themes">
        {(Object.keys(THEMES) as ThemeName[]).map((k) => (
          <div key={k}>
            <button
              className={`theme-dot ${reader.name === k ? 'on' : ''}`}
              style={{ background: THEMES[k].bg, color: THEMES[k].text }}
              onClick={() => setReader({ name: k })}
              aria-label={THEMES[k].label}
              aria-pressed={reader.name === k}
              data-theme={k}
            >
              文
            </button>
            <small>{THEMES[k].label}</small>
          </div>
        ))}
      </div>
    </>
  )
}
