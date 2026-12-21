import type { ReadMode } from '@qingjian/comic'
import type { AiStyle, ShelfSort } from '@qingjian/core'
import { DEFAULT_THEME, type Flow, type ReaderTheme, type Spread, type Zoom } from '@qingjian/reader'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ComicBg = 'black' | 'gray' | 'white'
export type ComicFit = 'width' | 'screen' | 'original'

export interface Settings {
  darkMode: boolean
  reader: ReaderTheme
  flow: Flow
  comic: { bg: ComicBg; double: boolean; fit: ComicFit }
  /** Fixed-layout (PDF) view: zoom and one/two pages. */
  pdf: { zoom: Zoom; spread: Spread }
  /** Reading mode remembered per work (F-CM-02). */
  comicModes: Record<string, ReadMode>
  /** Device id sent with progress updates. */
  deviceId: string
  /** AI 助读 on this browser: the explanation style and 仅发送选中内容 (F-AI-05 / 07). */
  ai: { style: AiStyle; selectionOnly: boolean }
  setAI(p: Partial<Settings['ai']>): void
  /** 听书 on this browser: system voices or the server's cloud voice, the system voice and the speed. */
  tts: { engine: 'system' | 'cloud'; voiceURI: string; speed: number }
  setTTS(p: Partial<Settings['tts']>): void
  setDarkMode(v: boolean): void
  /** How the shelf grid is ordered on this browser (default: 自然排序 by title). */
  shelfSort: ShelfSort
  setShelfSort(v: ShelfSort): void
  setReader(p: Partial<ReaderTheme>): void
  setFlow(f: Flow): void
  setComic(p: Partial<Settings['comic']>): void
  setPDF(p: Partial<Settings['pdf']>): void
  setComicMode(bookId: string, m: ReadMode): void
  /**
   * Synced reader preferences (prefsSync.ts): when each key last changed
   * here or was taken from the server, and the keys changed here that the
   * server has not stored yet.
   */
  prefsAt: Record<string, number>
  prefsPending: string[]
  /** Applies the server's values (no new stamp, nothing to push). */
  applyPrefs(reader: ReaderTheme, at: Record<string, number>): void
  prefsPushed(keys: string[]): void
}

/** The reader settings that follow the user across devices, by sync key. */
export const SYNCED_READER: Record<string, keyof ReaderTheme> = {
  'reader.theme': 'name',
  'reader.fontSize': 'fontSize',
  'reader.font': 'font',
  'reader.spacing': 'spacing',
}

const newDeviceId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `web-${Date.now().toString(36)}`

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      darkMode: false,
      reader: DEFAULT_THEME,
      flow: 'paginated',
      comic: { bg: 'black', double: true, fit: 'screen' },
      pdf: { zoom: 'fit-page', spread: 'auto' },
      comicModes: {},
      deviceId: newDeviceId(),
      ai: { style: 'concise', selectionOnly: true },
      setAI: (p) => set((s) => ({ ai: { ...s.ai, ...p } })),
      tts: { engine: 'system', voiceURI: '', speed: 1 },
      setTTS: (p) => set((s) => ({ tts: { ...s.tts, ...p } })),
      setDarkMode: (darkMode) => set({ darkMode }),
      shelfSort: 'title',
      setShelfSort: (shelfSort) => set({ shelfSort }),
      setReader: (p) =>
        set((s) => {
          const reader = { ...s.reader, ...p }
          const changed = Object.entries(SYNCED_READER)
            .filter(([, f]) => reader[f] !== s.reader[f])
            .map(([k]) => k)
          if (!changed.length) return { reader }
          const now = Date.now()
          return {
            reader,
            prefsAt: { ...s.prefsAt, ...Object.fromEntries(changed.map((k) => [k, now])) },
            prefsPending: [...new Set([...s.prefsPending, ...changed])],
          }
        }),
      prefsAt: {},
      prefsPending: [],
      applyPrefs: (reader, at) =>
        set((s) => ({
          reader,
          prefsAt: { ...s.prefsAt, ...at },
          prefsPending: s.prefsPending.filter((k) => !(k in at)),
        })),
      prefsPushed: (keys) => set((s) => ({ prefsPending: s.prefsPending.filter((k) => !keys.includes(k)) })),
      setFlow: (flow) => set({ flow }),
      setComic: (p) => set((s) => ({ comic: { ...s.comic, ...p } })),
      setPDF: (p) => set((s) => ({ pdf: { ...s.pdf, ...p } })),
      setComicMode: (id, m) => set((s) => ({ comicModes: { ...s.comicModes, [id]: m } })),
    }),
    {
      name: 'qingjian.settings',
      version: 1,
      // Settings saved before a key existed keep its default.
      merge: (saved, current) => ({ ...current, ...(saved as Partial<Settings>) }),
    },
  ),
)

/** Ephemeral UI state (toast, ambient light tint). */
interface UI {
  toast: string | null
  showToast(msg: string): void
  /** Colour borrowed from the continue-reading cover for the ambient light. */
  ambientTint: string | null
  setAmbientTint(tint: string | null): void
  /** Bumped by ⌘⇧N: the 灵感 page focuses its capture bar. */
  ideaFocus: number
  focusIdea(): void
}
let toastTimer: ReturnType<typeof setTimeout> | undefined
export const useUI = create<UI>()((set) => ({
  toast: null,
  ambientTint: null,
  setAmbientTint: (ambientTint) => set({ ambientTint }),
  ideaFocus: 0,
  focusIdea: () => set((s) => ({ ideaFocus: s.ideaFocus + 1 })),
  showToast: (toast) => {
    clearTimeout(toastTimer)
    set({ toast })
    toastTimer = setTimeout(() => set({ toast: null }), 1800)
  },
}))
