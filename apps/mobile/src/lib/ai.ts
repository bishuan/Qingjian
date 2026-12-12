/**
 * AI 助读 on the standalone App (PRD §4.4). Everything lives on the phone:
 * the base URL, model and preferences in AsyncStorage, the API key in the
 * Android keystore (expo-secure-store; only its last four characters are kept
 * in plain storage for display). Answers stream straight from the user's
 * OpenAI-compatible endpoint with expo/fetch, or XMLHttpRequest progress
 * events when expo/fetch is not there or fails before answering — no
 * Qingjian server involved.
 * Prompts and stream parsing come from @qingjian/core, the same as the Web.
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  AiError,
  fallbackFetch,
  keyLast4,
  normalizeBaseUrl,
  streamChatCompletion,
  toAiApi,
  type AiApi,
  type AiErrorKind,
  type AiStyle,
  type ChatMessage,
  type FetchLike,
  type XhrLike,
  xhrFetch,
} from '@qingjian/core'
import { requireOptionalNativeModule } from 'expo'
import * as SecureStore from 'expo-secure-store'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

const KEY = 'qj.ai.key'

interface AiConfig {
  baseUrl: string
  model: string
  /** 接口类型: chat completions, Responses, or auto (detected and then saved). */
  api: AiApi
  /** Last four characters of the saved key ('' when none). */
  keyLast4: string
  style: AiStyle
  /** 仅发送选中内容 (F-AI-07), on by default. */
  selectionOnly: boolean
  setStyle(s: AiStyle): void
  setSelectionOnly(v: boolean): void
  /** Saves the endpoint; an empty apiKey keeps the saved one. */
  save(p: { baseUrl: string; model: string; apiKey?: string; api?: AiApi }): Promise<void>
  /** Remembers the protocol auto mode found, if the endpoint is still the one asked. */
  rememberApi(p: { baseUrl: string; model: string; api: 'chat' | 'responses' }): void
  clear(): Promise<void>
}

export const useAiConfig = create<AiConfig>()(
  persist(
    (set) => ({
      baseUrl: '',
      model: '',
      api: 'auto',
      keyLast4: '',
      style: 'concise',
      selectionOnly: true,
      setStyle: (style) => set({ style }),
      setSelectionOnly: (selectionOnly) => set({ selectionOnly }),
      async save({ baseUrl, model, apiKey, api }) {
        const key = apiKey?.trim()
        if (key) await SecureStore.setItemAsync(KEY, key)
        set((s) => ({
          baseUrl: normalizeBaseUrl(baseUrl),
          model: model.trim(),
          api: toAiApi(api),
          keyLast4: key ? keyLast4(key) : s.keyLast4,
        }))
      },
      rememberApi({ baseUrl, model, api }) {
        set((s) =>
          s.api === 'auto' && s.baseUrl === normalizeBaseUrl(baseUrl) && s.model === model.trim()
            ? { api }
            : {},
        )
      },
      async clear() {
        await SecureStore.deleteItemAsync(KEY)
        set({ baseUrl: '', model: '', api: 'auto', keyLast4: '' })
      },
    }),
    {
      name: 'qingjian.ai',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      merge: (saved, current) => ({ ...current, ...(saved as Partial<AiConfig>) }),
    },
  ),
)

/** A base URL, a model and a key are saved. */
export const isConfigured = (c: Pick<AiConfig, 'baseUrl' | 'model' | 'keyLast4'>): boolean =>
  !!c.baseUrl && !!c.model && !!c.keyLast4

/**
 * expo/fetch gives a readable body on Android (React Native's own fetch does
 * not). Its module throws on import when the native side is missing (an old
 * or custom build), so it is loaded only when ExpoFetchModule is there.
 */
function loadExpoFetch(): FetchLike | null {
  if (!requireOptionalNativeModule('ExpoFetchModule')) return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo/fetch') as { fetch?: unknown }
    return typeof mod.fetch === 'function' ? (mod.fetch as FetchLike) : null
  } catch (e) {
    console.warn(`[ai] expo/fetch unavailable: ${String(e)}`)
    return null
  }
}

/**
 * fetch for streaming: expo/fetch first; when it is missing or throws before
 * a response, XMLHttpRequest, which React Native streams through progress
 * events (so the answer still arrives piece by piece). Whichever answered is
 * tried first next time. A response without a readable body is read whole.
 */
export const streamingFetch: FetchLike = fallbackFetch(
  loadExpoFetch(),
  xhrFetch(XMLHttpRequest as unknown as new () => XhrLike),
)

async function savedKey(): Promise<string> {
  return (await SecureStore.getItemAsync(KEY)) ?? ''
}

/** Streams an answer from the saved endpoint. Throws AiError with the reason. */
export async function askDirect(
  messages: ChatMessage[],
  onDelta: (text: string) => void,
  signal: AbortSignal,
): Promise<string> {
  const { baseUrl, model, api } = useAiConfig.getState()
  const apiKey = await savedKey()
  if (!baseUrl || !model || !apiKey) throw new AiError('not_configured')
  return streamChatCompletion({
    fetch: streamingFetch,
    baseUrl,
    apiKey,
    model,
    api,
    messages,
    onDelta,
    signal,
    // Auto found that only the Responses API answers: ask it directly next time.
    onApi: (used) => {
      if (api === 'auto' && used === 'responses')
        useAiConfig.getState().rememberApi({ baseUrl, model, api: used })
    },
  })
}

export interface TestResult {
  ok: boolean
  /** The protocol that answered. */
  api?: 'chat' | 'responses'
  kind?: AiErrorKind
  message?: string
  ms: number
}

/** 测试连接 with the form's values; an empty key uses the saved one. */
export async function testConnection(p: {
  baseUrl: string
  model: string
  apiKey?: string
  api?: AiApi
}): Promise<TestResult> {
  const start = Date.now()
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 30000)
  try {
    const apiKey = p.apiKey?.trim() || (await savedKey())
    let used: 'chat' | 'responses' | undefined
    await streamChatCompletion({
      fetch: streamingFetch,
      baseUrl: p.baseUrl,
      apiKey,
      model: p.model,
      messages: [{ role: 'user', content: 'Reply with: ok' }],
      maxTokens: 5,
      api: p.api,
      onApi: (a) => (used = a),
      signal: ctl.signal,
    })
    // Auto found what the saved endpoint speaks: remember it.
    if (used && toAiApi(p.api) === 'auto') useAiConfig.getState().rememberApi({ ...p, api: used })
    return { ok: true, api: used, ms: Date.now() - start }
  } catch (e) {
    const kind: AiErrorKind = ctl.signal.aborted ? 'timeout' : e instanceof AiError ? e.kind : 'unknown'
    return { ok: false, kind, message: e instanceof AiError ? e.message : String(e), ms: Date.now() - start }
  } finally {
    clearTimeout(timer)
  }
}
