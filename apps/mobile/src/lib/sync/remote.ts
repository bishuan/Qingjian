/**
 * Another device's reading position, offered in the open reader (M4,
 * 技术方案 §8.3): the page does not jump by itself; the reader shows
 * 「另一台设备读到 …，跳转？」 and the reader decides. Filled by the sync
 * engine's onRemoteProgress hook (positions saved on this phone never come
 * back as another device's).
 */
import { create } from 'zustand'

export interface RemoteProgress {
  bookId: string
  locator: string
  percent: number
  chapter: string
}

interface RemoteState {
  offer: RemoteProgress | null
  setOffer(o: RemoteProgress): void
  /** Forgets the offer (for one book, or any). */
  clear(bookId?: string): void
}

export const useRemoteProgress = create<RemoteState>()((set, get) => ({
  offer: null,
  setOffer: (offer) => set({ offer }),
  clear: (bookId) => {
    if (!bookId || get().offer?.bookId === bookId) set({ offer: null })
  },
}))
