/**
 * AI 助读 on the standalone App (PRD §4.4). Everything lives on the phone:
 * the base URL, model and preferences in AsyncStorage, the API key in the
 * Android keystore (expo-secure-store; only its last four characters are kept
 * in plain storage for display). Answers stream straight from the user's
 * OpenAI-compatible endpoint with expo/fetch — no Qingjian server involved.
 * Prompts and stream parsing come from @qingjian/core, the same as the Web.
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  AiError,
  keyLast4,
  normalizeBaseUrl,
  streamChatCompletion,
  type AiErrorKind,
  type AiStyle,
  type ChatMessage,
  type FetchLike,
} from '@qingjian/core'
import { fetch as expoFetch } from 'expo/fetch'
import * as SecureStore from 'expo-secure-store'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

const KEY = 'qj.ai.key'

interface AiConfig {
  baseUrl: string
  model: string
  /** Last four characters of the saved key ('' when none). */
  keyLast4: string
  style: AiStyle
  /** 仅发送选中内容 (F-AI-07), on by default. */
  selectionOnly: boolean
  setStyle(s: AiStyle): void
  setSelectionOnly(v: boolean): void
  /** Saves the endpoint; an empty apiKey keeps the saved one. */
  save(p: { baseUrl: string; model: string; apiKey?: string }): Promise<void>
  clear(): Promise<void>
}

export const useAiConfig = create<AiConfig>()(
  persist(
    (set) => ({
      baseUrl: '',
      model: '',
      keyLast4: '',
      style: 'concise',
      selectionOnly: true,
      setStyle: (style) => set({ style }),
      setSelectionOnly: (selectionOnly) => set({ selectionOnly }),
      async save({ baseUrl, model, apiKey }) {
        const key = apiKey?.trim()
        if (key) await SecureStore.setItemAsync(KEY, key)
        set((s) => ({
          baseUrl: normalizeBaseUrl(baseUrl),
          model: model.trim(),
          keyLast4: key ? keyLast4(key) : s.keyLast4,
        }))
      },
      async clear() {
        await SecureStore.deleteItemAsync(KEY)
        set({ baseUrl: '', model: '', keyLast4: '' })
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
 * fetch for streaming: expo/fetch gives a readable body on Android (React
 * Native's own fetch does not). Without it (an old build), the global fetch
 * is used and the answer arrives in one piece.
 */
const streamingFetch: FetchLike = (url, init) =>
  (typeof expoFetch === 'function'
    ? expoFetch(url, init)
    : fetch(url, init)) as unknown as ReturnType<FetchLike>

async function savedKey(): Promise<string> {
  return (await SecureStore.getItemAsync(KEY)) ?? ''
}

/** Streams an answer from the saved endpoint. Throws AiError with the reason. */
export async function askDirect(
  messages: ChatMessage[],
  onDelta: (text: string) => void,
  signal: AbortSignal,
): Promise<string> {
  const { baseUrl, model } = useAiConfig.getState()
  const apiKey = await savedKey()
  if (!baseUrl || !model || !apiKey) throw new AiError('not_configured')
  return streamChatCompletion({ fetch: streamingFetch, baseUrl, apiKey, model, messages, onDelta, signal })
}

export interface TestResult {
  ok: boolean
  kind?: AiErrorKind
  message?: string
  ms: number
}

/** 测试连接 with the form's values; an empty key uses the saved one. */
export async function testConnection(p: {
  baseUrl: string
  model: string
  apiKey?: string
}): Promise<TestResult> {
  const start = Date.now()
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 30000)
  try {
    const apiKey = p.apiKey?.trim() || (await savedKey())
    await streamChatCompletion({
      fetch: streamingFetch,
      baseUrl: p.baseUrl,
      apiKey,
      model: p.model,
      messages: [{ role: 'user', content: 'Reply with: ok' }],
      maxTokens: 5,
      signal: ctl.signal,
    })
    return { ok: true, ms: Date.now() - start }
  } catch (e) {
    const kind: AiErrorKind = ctl.signal.aborted ? 'timeout' : e instanceof AiError ? e.kind : 'unknown'
    return { ok: false, kind, message: e instanceof AiError ? e.message : String(e), ms: Date.now() - start }
  } finally {
    clearTimeout(timer)
  }
}
