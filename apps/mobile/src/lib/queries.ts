/**
 * React Query hooks over the local library (SQLite on the phone). Queries
 * never touch the network: the App works the same in airplane mode.
 */
import type { Book } from '@qingjian/api'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { lib, syncClock } from './db/expo'
import type { LocalBook, ShelfGroup } from './db/repo'
import { docUri } from './library/files'
import { deleteBookFiles, useImports } from './library/importer'
import type { ProgressBody } from './progress'

export const keys = {
  books: ['books'] as const,
  book: (id: string) => ['book', id] as const,
  pages: (id: string) => ['pages', id] as const,
  stats: ['stats'] as const,
  groups: ['groups'] as const,
}

/** Shelf, book and stats queries see library changes made outside React Query (imports, sync). */
export function refreshLibrary(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: keys.books })
  void qc.invalidateQueries({ queryKey: ['book'] })
  void qc.invalidateQueries({ queryKey: keys.stats })
  void qc.invalidateQueries({ queryKey: ['annotations'] })
  void qc.invalidateQueries({ queryKey: ['ideas'] })
  void qc.invalidateQueries({ queryKey: keys.groups })
}

export function useBooks() {
  const version = useImports((s) => s.version)
  return useQuery({
    queryKey: [...keys.books, version],
    queryFn: async (): Promise<{ books: LocalBook[] }> => ({ books: lib().books() }),
    staleTime: 0,
  })
}

export class MissingBookError extends Error {
  constructor(id: string) {
    super(`book ${id} is not in the library`)
    this.name = 'MissingBookError'
  }
}

export function useBook(id: string, enabled = true) {
  return useQuery({
    queryKey: keys.book(id),
    enabled: enabled && !!id,
    queryFn: async (): Promise<LocalBook> => {
      const b = lib().book(id)
      if (!b) throw new MissingBookError(id)
      return b
    },
    staleTime: 0,
    retry: false,
  })
}

export interface LocalPage {
  index: number
  width: number
  height: number
  chapter: number
  uri: string
}

/** A comic's pages (file:// URIs) and episodes. */
export function usePages(id: string) {
  return useQuery({
    queryKey: keys.pages(id),
    queryFn: async () => {
      const { pages, chapters } = lib().comicLayout(id)
      if (!pages.length) throw new MissingBookError(id)
      return {
        pages: pages.map((p): LocalPage => ({ ...p, uri: docUri(p.file) })),
        chapters,
      }
    },
    staleTime: Infinity,
    retry: false,
  })
}

/** Saves the reading position locally; the shelf refreshes afterwards. */
export function useSaveProgress(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: ProgressBody) =>
      lib().saveProgress(id, { ...body, updatedAt: Math.max(body.updatedAt, syncClock.now()) }),
    // Reopening the book must start where it was left.
    onMutate: (body) => {
      qc.setQueryData(keys.book(id), (old: LocalBook | undefined) =>
        old
          ? {
              ...old,
              progress: {
                locator: body.locator,
                percent: body.percent,
                chapter: body.chapter,
                finished: body.percent >= 0.999,
                updatedAt: body.updatedAt,
              },
            }
          : old,
      )
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.books })
      void qc.invalidateQueries({ queryKey: keys.stats })
    },
  })
}

/** Records that a book was opened (the shelf lists recent books first). */
export const markOpened = (id: string): void => lib().markOpened(id)

/** What the reader learned about a book after import (a PDF's cover, its page count). */
export function useUpdateBook(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (patch: Parameters<ReturnType<typeof lib>['updateBook']>[1]) =>
      lib().updateBook(id, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.books })
      void qc.invalidateQueries({ queryKey: keys.book(id) })
    },
  })
}

/** Takes a book off the shelf and deletes its files (F-SH-09). */
export function useDeleteBook() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const b = lib().deleteBook(id)
      if (b) deleteBookFiles(b)
      return b
    },
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: keys.book(id) })
      qc.removeQueries({ queryKey: keys.pages(id) })
      qc.setQueriesData<{ books: Book[] }>({ queryKey: keys.books }, (old) =>
        old ? { ...old, books: old.books.filter((b) => b.id !== id) } : old,
      )
      refreshLibrary(qc)
    },
  })
}

export function useReadingStats() {
  return useQuery({ queryKey: keys.stats, queryFn: async () => lib().readingStats(), staleTime: 0 })
}

/** 书架分组: the groups in order, with their books on this phone. */
export function useGroups() {
  return useQuery({
    queryKey: keys.groups,
    queryFn: async (): Promise<ShelfGroup[]> => lib().groups(),
    staleTime: 0,
  })
}

export type GroupAction =
  | { op: 'create'; name: string }
  | { op: 'rename'; id: string; name: string }
  | { op: 'move'; id: string; dir: -1 | 1 }
  | { op: 'delete'; id: string }
  | { op: 'member'; id: string; bookId: string; in: boolean }

/** Creates, renames, moves or deletes a group, or puts a book in / takes it out. */
export function useGroupAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (a: GroupAction) => {
      const l = lib()
      switch (a.op) {
        case 'create':
          return l.createGroup(a.name)
        case 'rename':
          return l.renameGroup(a.id, a.name)
        case 'move':
          return l.moveGroup(a.id, a.dir)
        case 'delete':
          return l.deleteGroup(a.id)
        case 'member':
          return l.setMember(a.id, a.bookId, a.in)
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.groups }),
  })
}
