/** Device-local preferences (persisted with AsyncStorage). */
import AsyncStorage from '@react-native-async-storage/async-storage'
import type { ReadMode } from '@qingjian/comic'
import type { ReaderTheme } from '@qingjian/reader'
import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { DEFAULT_READER_THEME, clampFontSize } from './reading'

export type Appearance = 'system' | 'light' | 'dark'

/** 听书 preferences (设置 → 听书). */
export interface TtsPrefs {
  /** Voice id (catalog.ts), 'auto' = the best installed pack voice, else the system voice. */
  voice: string
  speed: number
  /** Voice pack download address ('' = k2-fsa/sherpa-onnx on GitHub). */
  mirror: string
}

export const DEFAULT_TTS: TtsPrefs = { voice: 'auto', speed: 1, mirror: '' }
export type LanguagePref = 'system' | 'zh-CN' | 'en'

interface Settings {
  appearance: Appearance
  language: LanguagePref
  reader: ReaderTheme
  /** Reading mode chosen per comic (F-CM-02). */
  comicModes: Record<string, ReadMode>
  /** Sent with progress so the server can tell devices apart. */
  deviceId: string
  tts: TtsPrefs
  setAppearance(a: Appearance): void
  setLanguage(l: LanguagePref): void
  setReader(p: Partial<ReaderTheme>): void
  setComicMode(bookId: string, m: ReadMode): void
  setTts(p: Partial<TtsPrefs>): void
}

const newDeviceId = (): string =>
  `android-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      appearance: 'system',
      language: 'system',
      reader: DEFAULT_READER_THEME,
      comicModes: {},
      deviceId: newDeviceId(),
      tts: DEFAULT_TTS,
      setAppearance: (appearance) => set({ appearance }),
      setLanguage: (language) => set({ language }),
      setReader: (p) =>
        set((s) => {
          const next = { ...s.reader, ...p }
          return { reader: { ...next, fontSize: clampFontSize(next.fontSize) } }
        }),
      setComicMode: (id, m) => set((s) => ({ comicModes: { ...s.comicModes, [id]: m } })),
      setTts: (p) => set((s) => ({ tts: { ...s.tts, ...p } })),
    }),
    {
      name: 'qingjian.settings',
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      merge: (saved, current) => {
        const s = saved as Partial<Settings> | undefined
        return { ...current, ...s, tts: { ...DEFAULT_TTS, ...s?.tts } }
      },
    },
  ),
)
