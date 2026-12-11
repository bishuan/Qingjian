/**
 * AI 助读 on the Web (PRD §4.4): the settings live on the Qingjian server
 * (the key encrypted there, only its last four shown here) and answers stream
 * through its proxy. Prompts come from @qingjian/core, the same ones the
 * standalone Android app sends.
 */
import type { AISettings, AITestResult } from '@qingjian/api'
import type { AiApi, ChatMessage } from '@qingjian/core'
import { AiError, readAiProxyStream } from '@qingjian/core'
import { urls } from '@qingjian/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, unwrap } from './api'

export type { AISettings, AITestResult }

export const aiKeys = { settings: ['ai', 'settings'] as const }

export const useAiSettings = () =>
  useQuery({ queryKey: aiKeys.settings, queryFn: () => unwrap(api.GET('/api/ai/settings')) })

export function useSaveAiSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { baseUrl: string; model: string; apiKey?: string; api?: AiApi }) =>
      unwrap(api.PUT('/api/ai/settings', { body })),
    onSuccess: (s) => qc.setQueryData(aiKeys.settings, s),
  })
}

export function useDeleteAiSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(api.DELETE('/api/ai/settings')),
    onSuccess: () => void qc.invalidateQueries({ queryKey: aiKeys.settings }),
  })
}

/** 测试连接 with the form's values (empty ones fall back to the saved settings). */
export const testAi = (body: { baseUrl?: string; model?: string; apiKey?: string; api?: AiApi }) =>
  unwrap(api.POST('/api/ai/test', { body }))

/**
 * Streams an answer from the server's AI proxy. onDelta gets each piece of
 * text; the whole answer is returned. Throws AiError with the reason, or an
 * AbortError when signal aborts.
 */
export async function askAi(
  messages: ChatMessage[],
  onDelta: (text: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  let res: Response
  try {
    res = await fetch(urls.aiChat(), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ messages }),
      signal,
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new AiError('network', e instanceof Error ? e.message : String(e))
  }
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new AiError(res.status === 401 ? 'unknown' : 'bad_response', body.slice(0, 200), res.status)
  }
  try {
    return (await readAiProxyStream(res, onDelta)).answer
  } catch (e) {
    if (e instanceof AiError || signal?.aborted) throw e
    throw new AiError('network', e instanceof Error ? e.message : String(e))
  }
}
