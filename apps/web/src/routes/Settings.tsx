import { AI_APIS, AI_STYLES, maskKey, normalizeBaseUrl, toAiApi, type AiApi } from '@qingjian/core'
import { FONTS, LINE_HEIGHTS } from '@qingjian/reader'
import { useQueryClient } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AppearanceControls } from '../components/AppearanceControls'
import { DesktopSync, DesktopWindow } from '../components/DesktopSettings'
import { DirPicker } from '../components/DirPicker'
import { Icon } from '../components/Icon'
import { ApiError, api, errorMessage, unwrap } from '../lib/api'
import { desktop, pickFolder } from '../lib/desktop'
import { relativeTime } from '../lib/format'
import { keys, setupQuery, useInvalidateShelf, useLibraries, useUploadSettings } from '../lib/queries'
import { aiKeys, useDeleteAiSettings, useAiSettings, useSaveAiSettings, testAi } from '../lib/ai'
import { TtsSettings } from '../components/listen/TtsSettings'
import { useSettings, useUI, type ComicBg, type ComicFit } from '../lib/store'
import s from './Settings.module.css'

export type SettingsTab = 'libraries' | 'appearance' | 'comic' | 'ai' | 'tts' | 'sync' | 'desktop' | 'account'

const settingsApi = getRouteApi('/auth/shell/settings')
const authApi = getRouteApi('/auth')

const CATS: { k: SettingsTab; icon: string; color: string; label: string }[] = [
  { k: 'libraries', icon: 'books', color: 'var(--brand-600)', label: 'settings.libraries' },
  { k: 'appearance', icon: 'type', color: '#C99545', label: 'settings.appearance' },
  { k: 'comic', icon: 'image', color: '#C46A4E', label: 'settings.comic' },
  { k: 'ai', icon: 'sparkles', color: '#6F8FC4', label: 'settings.ai' },
  { k: 'tts', icon: 'headphones', color: '#5A9E96', label: 'settings.tts' },
  { k: 'account', icon: 'user', color: '#6C86B8', label: 'settings.account' },
]

/** Only in the desktop app (before 账号): connection mode, then tray and updates. */
const DESKTOP_CATS: typeof CATS = [
  { k: 'sync', icon: 'sync', color: 'var(--brand-600)', label: 'desktop.syncTab' },
  { k: 'desktop', icon: 'panel', color: '#6C86B8', label: 'desktop.windowTab' },
]
const cats = desktop ? [...CATS.slice(0, -1), ...DESKTOP_CATS, ...CATS.slice(-1)] : CATS

export function SettingsPage() {
  const { t } = useTranslation()
  const { tab = 'libraries' } = settingsApi.useSearch()
  const navigate = useNavigate()
  return (
    <>
      <header className={s.head}>
        <h2>{t('settings.title')}</h2>
      </header>
      <div className={s.wrap}>
        <nav className={s.cats}>
          {cats.map((c) => (
            <button
              key={c.k}
              className={`${s.cat} ${tab === c.k ? s.on : ''}`}
              onClick={() => void navigate({ to: '/settings', search: { tab: c.k } })}
            >
              <span className={s.ri} style={{ background: c.color }}>
                <Icon name={c.icon} size={18} />
              </span>
              {t(c.label)}
            </button>
          ))}
        </nav>
        <div className={s.content}>
          {tab === 'libraries' ? <Libraries /> : null}
          {tab === 'appearance' ? <Appearance /> : null}
          {tab === 'comic' ? <ComicSettings /> : null}
          {tab === 'ai' ? <AiSettings /> : null}
          {tab === 'tts' ? <TtsSettings /> : null}
          {desktop && tab === 'sync' ? <DesktopSync /> : null}
          {desktop && tab === 'desktop' ? <DesktopWindow /> : null}
          {tab === 'account' ? <Account /> : null}
        </div>
      </div>
    </>
  )
}

function Libraries() {
  const { t } = useTranslation()
  const { me } = authApi.useRouteContext()
  const showToast = useUI((u) => u.showToast)
  const invalidate = useInvalidateShelf()
  const [poll, setPoll] = useState(true)
  const { data, refetch } = useLibraries(poll && me.user.role === 'admin')
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'mixed' | 'books' | 'comics'>('mixed')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [picking, setPicking] = useState(false)
  const libs = data?.libraries ?? []
  const busyScan = libs.some((l) => l.scan.status === 'queued' || l.scan.status === 'running')
  // Changes whenever a scan finishes, even one so quick that no poll saw it running.
  const scans = libs.map((l) => `${l.id}@${l.lastScanAt ?? ''}`).join(',')
  const lastScans = useRef<string | null>(null)

  // Poll while scanning; refresh the shelf when a scan finishes.
  useEffect(() => setPoll(busyScan), [busyScan])
  useEffect(() => {
    if (!data) return
    if (lastScans.current !== null && lastScans.current !== scans) invalidate()
    lastScans.current = scans
  }, [data, scans, invalidate])

  if (me.user.role !== 'admin') return <p className={s.desc}>{t('settings.adminOnly')}</p>

  const add = async (e: FormEvent) => {
    e.preventDefault()
    setError('')
    setBusy(true)
    try {
      await unwrap(api.POST('/api/libraries', { body: { path, name: name || undefined, kind } }))
      setPath('')
      setName('')
      showToast(t('settings.added'))
      setPoll(true)
      await refetch()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const scan = async (id: string) => {
    await unwrap(api.POST('/api/libraries/{id}/scan', { params: { path: { id } } }))
    setPoll(true)
    await refetch()
  }
  const remove = async (id: string, libName: string) => {
    if (!window.confirm(t('settings.removeConfirm', { name: libName }))) return
    await unwrap(api.DELETE('/api/libraries/{id}', { params: { path: { id } } }))
    await refetch()
    invalidate()
  }

  return (
    <div className={s.form}>
      <p className={s.desc}>{t(desktop ? 'settings.librariesDescDesktop' : 'settings.librariesDesc')}</p>
      <form className={s.addForm} onSubmit={add}>
        <div className="field">
          <label htmlFor="lib-path">{t('settings.path')}</label>
          <div className={s.pathRow}>
            <input
              id="lib-path"
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder={t('settings.pathPlaceholder')}
              required
            />
            <button
              type="button"
              className="wbtn sec"
              onClick={() => {
                // The desktop app has the system folder dialog.
                if (desktop?.native) {
                  void pickFolder().then((p) => {
                    if (p) setPath(p)
                  })
                } else {
                  setPicking(true)
                }
              }}
              data-testid="browse-dirs"
            >
              <Icon name="folder" size={18} />
              {t('settings.browse')}
            </button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="lib-name">{t('settings.name')}</label>
          <input id="lib-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="lib-kind">{t('settings.kind')}</label>
          <select id="lib-kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {(['mixed', 'books', 'comics'] as const).map((k) => (
              <option key={k} value={k}>
                {t(`settings.kinds.${k}`)}
              </option>
            ))}
          </select>
        </div>
        <button className="wbtn pri" type="submit" disabled={busy || !path.trim()} style={{ height: 40 }}>
          <Icon name="plus" size={18} />
          {t('settings.addLibrary')}
        </button>
        {error ? (
          <div className="form-error" role="alert" style={{ gridColumn: '1 / -1' }}>
            {error}
          </div>
        ) : null}
      </form>
      {picking ? (
        <DirPicker
          initialPath={path}
          onClose={() => setPicking(false)}
          onPick={(p) => {
            setPath(p)
            setPicking(false)
          }}
        />
      ) : null}

      <div>
        <div className="group-t">{t('settings.libraries')}</div>
        <div className="group" data-testid="libraries">
          {libs.length === 0 ? (
            <div className="row">
              <span className="rt" style={{ color: 'var(--text-3)' }}>
                {t('settings.noLibraries')}
              </span>
            </div>
          ) : (
            libs.map((l) => {
              const st = l.scan
              const scanning = st.status === 'running' || st.status === 'queued'
              return (
                <div className="row" key={l.id}>
                  <span className="ri" style={{ background: 'var(--brand-600)' }}>
                    <Icon name="books" size={18} />
                  </span>
                  <div className="rt">
                    <div className={s.libName}>
                      {l.name} ·{' '}
                      <span style={{ fontWeight: 400, color: 'var(--text-2)' }}>
                        {t('settings.books', { count: l.bookCount })}
                      </span>
                    </div>
                    <div className={s.libPath}>{l.path}</div>
                    <div className={`${s.libMeta} ${l.lastError ? s.err : ''}`} data-testid="scan-status">
                      {st.status === 'running'
                        ? t('settings.scanning', { percent: Math.round(st.progress * 100) })
                        : st.status === 'queued'
                          ? t('settings.queued')
                          : l.lastError
                            ? l.lastError
                            : l.lastScanAt
                              ? `${t('settings.lastScan', { time: relativeTime(l.lastScanAt) })}${
                                  st.result
                                    ? ' · ' +
                                      t('settings.scanResult', {
                                        added: st.result.added,
                                        updated: st.result.updated,
                                        duplicates: st.result.duplicates,
                                        failed: st.result.failed,
                                      })
                                    : ''
                                }`
                              : t('settings.never')}
                    </div>
                  </div>
                  <div className={s.libActs}>
                    <button className="wbtn ghost" onClick={() => void scan(l.id)} disabled={scanning}>
                      <Icon name="sync" size={18} />
                      {t('settings.scan')}
                    </button>
                    <button className="wbtn ghost danger" onClick={() => void remove(l.id, l.name)}>
                      {t('settings.remove')}
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      <UploadTarget libs={libs} />
    </div>
  )
}

/** Which library uploads from the shelf are written to (admin). */
function UploadTarget({ libs }: { libs: { id: string; name: string; path: string }[] }) {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const showToast = useUI((u) => u.showToast)
  const invalidate = useInvalidateShelf()
  const { data } = useUploadSettings()
  const [saving, setSaving] = useState(false)
  const [picking, setPicking] = useState(false)
  const target = data?.target
  const value = target && !target.isDefault ? target.libraryId : ''
  const change = async (body: { libraryId: string } | { libraryId: ''; path: string }) => {
    setSaving(true)
    try {
      const res = await unwrap(api.PUT('/api/uploads/settings', { body }))
      qc.setQueryData(keys.uploadSettings, res)
      invalidate()
      showToast(
        res.moveFailed
          ? t('settings.uploadTargetMoveFailed', { moved: res.moved ?? 0, failed: res.moveFailed })
          : res.moved
            ? t('settings.uploadTargetMoved', { count: res.moved })
            : t('settings.uploadTargetSaved'),
      )
    } catch (err) {
      showToast(err instanceof ApiError && err.status === 422 ? t('import.errors.target') : errorMessage(err))
    } finally {
      setSaving(false)
    }
  }
  const choose = () => {
    // The desktop app has the system folder dialog.
    if (desktop?.native) {
      void pickFolder().then((p) => {
        if (p) void change({ libraryId: '', path: p })
      })
    } else setPicking(true)
  }
  const others = libs.filter((l) => !(target?.isDefault && l.id === target.libraryId))
  return (
    <div>
      <div className="group-t">{t('settings.uploadTarget')}</div>
      <div className="group">
        <div className="row">
          <span className="ri" style={{ background: '#2E9E6B' }}>
            <Icon name="import" size={18} />
          </span>
          <div className="rt">
            <select
              className={s.targetSelect}
              value={value}
              disabled={saving || !data}
              onChange={(e) => void change({ libraryId: e.target.value })}
              aria-label={t('settings.uploadTarget')}
              data-testid="upload-target"
            >
              <option value="">{t('settings.uploadTargetDefault')}</option>
              {others.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <div className={s.libPath} data-testid="upload-target-path">
              {saving
                ? t('settings.uploadTargetMoving')
                : `${target?.path ?? ''}${target?.isDefault && !target.libraryId ? ` · ${t('settings.uploadTargetNotCreated')}` : ''}`}
            </div>
          </div>
          <div className={s.libActs}>
            <button
              className="wbtn ghost"
              onClick={choose}
              disabled={saving || !data}
              data-testid="upload-target-pick"
            >
              <Icon name="folder" size={18} />
              {t('settings.uploadTargetPick')}
            </button>
          </div>
        </div>
      </div>
      <p className={s.desc} style={{ marginTop: 8, paddingLeft: 4 }}>
        {t('settings.uploadTargetDesc')}
      </p>
      {picking ? (
        <DirPicker
          initialPath={target?.path ?? ''}
          onClose={() => setPicking(false)}
          onPick={(p) => {
            setPicking(false)
            void change({ libraryId: '', path: p })
          }}
        />
      ) : null}
    </div>
  )
}

function Appearance() {
  const { t } = useTranslation()
  const { reader, darkMode, setDarkMode } = useSettings()
  return (
    <>
      <div className={s.form} style={{ maxWidth: 480 }}>
        <AppearanceControls />
        <div className="group">
          <div className="row">
            <span className="rt">{t('settings.darkMode')}</span>
            <button
              className={`switch ${darkMode ? 'on' : ''}`}
              role="switch"
              aria-checked={darkMode}
              onClick={() => setDarkMode(!darkMode)}
            />
          </div>
        </div>
      </div>
      <div className={s.prev}>
        <div className="set-label" style={{ marginTop: 0 }}>
          {t('settings.preview')}
        </div>
        <div
          className={`${s.previewCard} rd-${reader.name}`}
          style={{
            fontSize: reader.fontSize,
            lineHeight: LINE_HEIGHTS[reader.spacing],
            fontFamily: FONTS[reader.font].stack,
          }}
        >
          {t('settings.previewText')}
        </div>
      </div>
    </>
  )
}

function ComicSettings() {
  const { t } = useTranslation()
  const { comic, setComic } = useSettings()
  return (
    <div className={s.form} style={{ maxWidth: 480, gap: 0 }}>
      <div className="set-label" style={{ marginTop: 0 }}>
        {t('comic.layout')}
      </div>
      <div className="segc">
        {([false, true] as const).map((d) => (
          <button
            key={String(d)}
            className={comic.double === d ? 'on' : ''}
            onClick={() => setComic({ double: d })}
          >
            {d ? t('comic.double') : t('comic.single')}
          </button>
        ))}
      </div>
      <div className="set-label">{t('comic.fit')}</div>
      <div className="segc">
        {(['width', 'screen', 'original'] as ComicFit[]).map((f) => (
          <button key={f} className={comic.fit === f ? 'on' : ''} onClick={() => setComic({ fit: f })}>
            {t(`comic.fit${f[0]!.toUpperCase()}${f.slice(1)}`)}
          </button>
        ))}
      </div>
      <div className="set-label">{t('comic.background')}</div>
      <div className="themes">
        {(
          [
            ['black', '#0E0F11'],
            ['gray', '#2A2B2E'],
            ['white', '#F7F7F5'],
          ] as [ComicBg, string][]
        ).map(([k, c]) => (
          <div key={k}>
            <button
              className={`theme-dot ${comic.bg === k ? 'on' : ''}`}
              style={{ background: c }}
              onClick={() => setComic({ bg: k })}
              aria-label={t(`comic.bg.${k}`)}
            />
            <small>{t(`comic.bg.${k}`)}</small>
          </div>
        ))}
      </div>
    </div>
  )
}

function Account() {
  const { t } = useTranslation()
  const { me } = authApi.useRouteContext()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const version = desktop?.version ?? qc.getQueryData(setupQuery.queryKey)?.version
  const logout = async () => {
    await unwrap(api.POST('/api/auth/logout'))
    qc.removeQueries({ queryKey: keys.me })
    await navigate({ to: '/login' })
  }
  return (
    <div className={s.form} style={{ maxWidth: 480 }}>
      <div className="group">
        {desktop ? (
          <>
            <div className="row" data-testid="local-mode">
              <span className="rt">{t('settings.localMode')}</span>
              <span className="rv">{t('settings.localModeDesc')}</span>
            </div>
            <div className="row">
              <span className="rt">{t('settings.dataDir')}</span>
              <span className="rv" style={{ wordBreak: 'break-all' }}>
                {desktop.dataDir}
              </span>
            </div>
          </>
        ) : (
          <div className="row">
            <span className="rt">{t('auth.username')}</span>
            <span className="rv">{me.user.name}</span>
          </div>
        )}
        <div className="row">
          <span className="rt">{t('settings.about')}</span>
          <span className="rv">{t('settings.version', { version: version ?? '—' })}</span>
        </div>
      </div>
      {desktop ? null : (
        <button className="wbtn sec" onClick={() => void logout()} style={{ alignSelf: 'flex-start' }}>
          {t('auth.logout')}
        </button>
      )}
    </div>
  )
}

/**
 * AI 助读 (F-AI-06 / 07): the user's OpenAI-compatible endpoint, kept on the
 * server with the key encrypted (only its last four come back), 测试连接,
 * and this browser's style and 仅发送选中内容.
 */
function AiSettings() {
  const { t } = useTranslation()
  const showToast = useUI((u) => u.showToast)
  const { ai: prefs, setAI } = useSettings()
  const qc = useQueryClient()
  const { data } = useAiSettings()
  const save = useSaveAiSettings()
  const remove = useDeleteAiSettings()
  const [baseUrl, setBaseUrl] = useState('')
  const [model, setModel] = useState('')
  const [aiApi, setAiApi] = useState<AiApi>('auto')
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState('')
  const [test, setTest] = useState<{ state: 'idle' | 'busy' | 'ok' | 'fail'; text?: string }>({
    state: 'idle',
  })
  const loaded = useRef(false)
  useEffect(() => {
    if (!data || loaded.current) return
    loaded.current = true
    setBaseUrl(data.baseUrl)
    setModel(data.model)
    setAiApi(toAiApi(data.api))
  }, [data])
  const hasKey = !!data?.keyLast4

  const runTest = async () => {
    setError('')
    setTest({ state: 'busy' })
    try {
      const r = await testAi({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim(),
        api: aiApi,
      })
      // 自动 found the protocol: keep it in the form, so 保存 saves it.
      if (r.ok && r.api && aiApi === 'auto') {
        setAiApi(r.api)
        void qc.invalidateQueries({ queryKey: aiKeys.settings })
      }
      setTest(
        r.ok
          ? {
              state: 'ok',
              text: r.api
                ? t('ai.settings.testOkApi', { api: t(`ai.settings.apis.${r.api}`), ms: r.latencyMs })
                : t('ai.settings.testOk', { ms: r.latencyMs }),
            }
          : {
              state: 'fail',
              text:
                t('ai.settings.testFailed', { reason: t(`ai.errors.${r.kind ?? 'unknown'}`) }) +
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
    if (!normalizeBaseUrl(baseUrl)) return setError(t('ai.settings.invalidUrl'))
    if (!model.trim() || (!apiKey.trim() && !hasKey)) return setError(t('ai.settings.required'))
    try {
      const s = await save.mutateAsync({
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        apiKey: apiKey.trim() || undefined,
        api: aiApi,
      })
      setBaseUrl(s.baseUrl)
      setAiApi(toAiApi(s.api))
      setApiKey('')
      showToast(t('ai.settings.saved'))
    } catch (err) {
      setError(errorMessage(err))
    }
  }
  const clear = async () => {
    if (!window.confirm(t('ai.settings.clearConfirm'))) return
    await remove.mutateAsync()
    setBaseUrl('')
    setModel('')
    setAiApi('auto')
    setApiKey('')
    setTest({ state: 'idle' })
    showToast(t('ai.settings.cleared'))
  }

  return (
    <div className={s.form} style={{ maxWidth: 560 }} data-testid="ai-settings">
      <div className={s.aiNote}>
        <Icon name="info" size={18} />
        <div>
          <b>{t('ai.settings.network')}</b>
          <p>{t('ai.settings.webDesc')}</p>
        </div>
      </div>
      <form className={s.aiForm} onSubmit={(e) => void submit(e)}>
        <div className="field">
          <label htmlFor="ai-base">{t('ai.settings.baseUrl')}</label>
          <input
            id="ai-base"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder={t('ai.settings.baseUrlPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            data-testid="ai-base-url"
          />
        </div>
        <div className="field">
          <label htmlFor="ai-model">{t('ai.settings.model')}</label>
          <input
            id="ai-model"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={t('ai.settings.modelPlaceholder')}
            autoComplete="off"
            spellCheck={false}
            data-testid="ai-model"
          />
        </div>
        <div className="field">
          <label id="ai-api-label">{t('ai.settings.api')}</label>
          <div
            className={`segc ${s.apiSeg}`}
            role="radiogroup"
            aria-labelledby="ai-api-label"
            data-testid="ai-api"
          >
            {AI_APIS.map((a) => (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={aiApi === a}
                className={aiApi === a ? 'on' : ''}
                onClick={() => setAiApi(a)}
                title={t(`ai.settings.apis.${a}`)}
                aria-label={t(`ai.settings.apis.${a}`)}
                data-testid={`ai-api-${a}`}
              >
                {t(`ai.settings.apisShort.${a}`)}
              </button>
            ))}
          </div>
          <div className={s.desc}>{t('ai.settings.apiDesc')}</div>
        </div>
        <div className="field">
          <label htmlFor="ai-key">
            {t('ai.settings.apiKey')}
            {hasKey ? (
              <span className={s.aiKeySaved} data-testid="ai-key-saved">
                {t('ai.settings.keySaved', { masked: maskKey(data!.keyLast4) })}
              </span>
            ) : null}
          </label>
          <input
            id="ai-key"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder={hasKey ? t('ai.settings.keyKeep') : 'sk-…'}
            autoComplete="new-password"
            spellCheck={false}
            data-testid="ai-key"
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
            data-testid={test.state === 'ok' ? 'ai-test-ok' : 'ai-test-failed'}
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
            data-testid="ai-test"
          >
            {test.state === 'busy' ? t('ai.settings.testing') : t('ai.settings.test')}
          </button>
          <button type="submit" className="wbtn pri" disabled={save.isPending} data-testid="ai-save">
            {t('ai.settings.save')}
          </button>
          <span style={{ flex: 1 }} />
          {data?.configured ? (
            <button
              type="button"
              className="wbtn ghost danger"
              onClick={() => void clear()}
              data-testid="ai-clear"
            >
              {t('ai.settings.clear')}
            </button>
          ) : null}
        </div>
      </form>

      <div>
        <div className="group-t">{t('ai.settings.defaultStyle')}</div>
        <div className="segc" role="group" aria-label={t('ai.settings.defaultStyle')}>
          {AI_STYLES.map((st) => (
            <button key={st} className={prefs.style === st ? 'on' : ''} onClick={() => setAI({ style: st })}>
              {t(`ai.styles.${st}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="group">
        <div className="row">
          <div className="rt">
            <div>{t('ai.settings.selectionOnly')}</div>
            <div className={s.libPath} style={{ whiteSpace: 'normal' }}>
              {t('ai.settings.selectionOnlyDesc')}
            </div>
          </div>
          <button
            className={`switch ${prefs.selectionOnly ? 'on' : ''}`}
            role="switch"
            aria-checked={prefs.selectionOnly}
            aria-label={t('ai.settings.selectionOnly')}
            onClick={() => setAI({ selectionOnly: !prefs.selectionOnly })}
            data-testid="ai-selection-only"
          />
        </div>
      </div>
    </div>
  )
}
