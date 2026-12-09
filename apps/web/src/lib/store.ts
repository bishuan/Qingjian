import type { ReadMode } from '@qingjian/comic'
import { DEFAULT_THEME, type Flow, type ReaderTheme } from '@qingjian/reader'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ComicBg = 'black' | 'gray' | 'white'
export type ComicFit = 'width' | 'screen' | 'original'

export interface Settings {
  darkMode: boolean
  reader: ReaderTheme
  flow: Flow
  comic: { bg: ComicBg; double: boolean; fit: ComicFit }
  /** Reading mode remembered per work (F-CM-02). */
  comicModes: Record<string, ReadMode>
  /** Device id sent with progress updates. */
  deviceId: string
  setDarkMode(v: boolean): void
  setReader(p: Partial<ReaderTheme>): void
  setFlow(f: Flow): void
  setComic(p: Partial<Settings['comic']>): void
  setComicMode(bookId: string, m: ReadMode): void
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
      comicModes: {},
      deviceId: newDeviceId(),
      setDarkMode: (darkMode) => set({ darkMode }),
      setReader: (p) => set((s) => ({ reader: { ...s.reader, ...p } })),
      setFlow: (flow) => set({ flow }),
      setComic: (p) => set((s) => ({ comic: { ...s.comic, ...p } })),
      setComicMode: (id, m) => set((s) => ({ comicModes: { ...s.comicModes, [id]: m } })),
    }),
    { name: 'qingjian.settings', version: 1 },
  ),
)

/** Ephemeral UI state (toast, ambient light tint). */
interface UI {
  toast: string | null
  showToast(msg: string): void
  /** Colour borrowed from the continue-reading cover for the ambient light. */
  ambientTint: string | null
  setAmbientTint(tint: string | null): void
}
let toastTimer: ReturnType<typeof setTimeout> | undefined
export const useUI = create<UI>()((set) => ({
  toast: null,
  ambientTint: null,
  setAmbientTint: (ambientTint) => set({ ambientTint }),
  showToast: (toast) => {
    clearTimeout(toastTimer)
    set({ toast })
    toastTimer = setTimeout(() => set({ toast: null }), 1800)
  },
}))
