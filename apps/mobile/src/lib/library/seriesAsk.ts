import { create } from 'zustand'
import { useImports, type ImportSource } from './importer'

/** Picked files waiting for the answer to "是否是系列书籍？". */
interface SeriesAsk {
  sources: ImportSource[] | null
  ask(list: ImportSource[]): void
  /** Imports the waiting files, standalone or filed in a series. */
  answer(place?: { series: string; volume: string }): void
  cancel(): void
}

export const useSeriesAsk = create<SeriesAsk>()((set, get) => ({
  sources: null,
  ask: (list) => {
    if (list.length) set((s) => ({ sources: [...(s.sources ?? []), ...list] }))
  },
  answer: (place) => {
    const list = get().sources ?? []
    const series = place?.series.trim() ?? ''
    const volume = series ? (place?.volume.trim() ?? '') : ''
    set({ sources: null })
    useImports.getState().add(series ? list.map((s) => ({ ...s, series, volume })) : list)
  },
  cancel: () => set({ sources: null }),
}))
