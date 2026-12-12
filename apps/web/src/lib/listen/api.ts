/**
 * The 听书 cloud voice settings on the Qingjian server (the key encrypted
 * there, only its last four shown here).
 */
import type { TTSSettings, TTSTestResult } from '@qingjian/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, unwrap } from '../api'

export type { TTSSettings, TTSTestResult }

export const ttsKeys = { settings: ['tts', 'settings'] as const }

export const useTtsSettings = () =>
  useQuery({ queryKey: ttsKeys.settings, queryFn: () => unwrap(api.GET('/api/tts/settings')) })

export function useSaveTtsSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: { baseUrl: string; model: string; voice: string; apiKey?: string }) =>
      unwrap(api.PUT('/api/tts/settings', { body })),
    onSuccess: (s) => qc.setQueryData(ttsKeys.settings, s),
  })
}

export function useDeleteTtsSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(api.DELETE('/api/tts/settings')),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ttsKeys.settings }),
  })
}

/** 测试 with the form's values (empty ones fall back to the saved settings). */
export const testTts = (body: { baseUrl?: string; model?: string; voice?: string; apiKey?: string }) =>
  unwrap(api.POST('/api/tts/test', { body }))
