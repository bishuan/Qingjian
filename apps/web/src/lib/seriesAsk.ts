import { create } from 'zustand'

/** Files waiting for the answer to "是否是系列书籍？". */
interface SeriesAsk {
  files: File[] | null
  ask(files: File[]): void
  done(): void
}

export const useSeriesAsk = create<SeriesAsk>()((set) => ({
  files: null,
  ask: (files) => set((st) => ({ files: [...(st.files ?? []), ...files] })),
  done: () => set({ files: null }),
}))
