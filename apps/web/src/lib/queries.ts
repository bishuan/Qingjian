import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, unwrap } from './api'
import { localDay } from './format'

export const keys = {
  setup: ['setup'] as const,
  me: ['me'] as const,
  books: ['books'] as const,
  book: (id: string) => ['book', id] as const,
  pages: (id: string) => ['pages', id] as const,
  bookmarks: (id: string) => ['bookmarks', id] as const,
  stats: ['stats'] as const,
  libraries: ['libraries'] as const,
  uploadSettings: ['uploadSettings'] as const,
  dirs: (path: string) => ['dirs', path] as const,
}

export const setupQuery = queryOptions({
  queryKey: keys.setup,
  queryFn: () => unwrap(api.GET('/api/setup')),
  staleTime: 60_000,
})

export const meQuery = queryOptions({
  queryKey: keys.me,
  queryFn: () => unwrap(api.GET('/api/auth/me')),
  staleTime: 5 * 60_000,
  retry: false,
})

export const booksQuery = queryOptions({
  queryKey: keys.books,
  queryFn: () => unwrap(api.GET('/api/books')),
})

export const bookQuery = (id: string) =>
  queryOptions({
    queryKey: keys.book(id),
    queryFn: () => unwrap(api.GET('/api/books/{id}', { params: { path: { id } } })),
  })

export const pagesQuery = (id: string) =>
  queryOptions({
    queryKey: keys.pages(id),
    queryFn: () => unwrap(api.GET('/api/books/{id}/pages', { params: { path: { id } } })),
    staleTime: Infinity,
  })

export const useBooks = () => useQuery(booksQuery)

export const useStats = () =>
  useQuery({
    queryKey: keys.stats,
    queryFn: () => unwrap(api.GET('/api/stats', { params: { query: { day: localDay() } } })),
  })

export const useLibraries = (poll: boolean) =>
  useQuery({
    queryKey: keys.libraries,
    queryFn: () => unwrap(api.GET('/api/libraries')),
    refetchInterval: poll ? 1000 : false,
  })

export const useBookmarks = (id: string) =>
  useQuery({
    queryKey: keys.bookmarks(id),
    queryFn: () => unwrap(api.GET('/api/books/{id}/bookmarks', { params: { path: { id } } })),
  })

/**
 * Positions this tab saved (reader, comics, 听书), so a live update that only
 * echoes our own save is not offered as "another device" (Reader.tsx).
 */
const ownProgress = new Set<string>()
export const isOwnProgress = (bookId: string, locator: string): boolean =>
  ownProgress.has(`${bookId}\n${locator}`)

export function useSaveProgress(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: {
      locator: string
      percent: number
      chapter?: string
      deviceId?: string
      readSeconds?: number
      updatedAt?: number
    }) =>
      unwrap(
        api.PUT('/api/books/{id}/progress', {
          params: { path: { id } },
          body: { ...body, day: localDay(), updatedAt: body.updatedAt ?? Date.now() },
        }),
      ),
    // Reopening the book in this session must start where it was left, even
    // before the save round-trips: the reader opens from the cached book.
    onMutate: (body) => {
      if (ownProgress.size > 5000) ownProgress.clear()
      ownProgress.add(`${id}\n${body.locator}`)
      qc.setQueryData(bookQuery(id).queryKey, (old) =>
        old
          ? {
              ...old,
              progress: {
                ...old.progress,
                locator: body.locator,
                percent: body.percent,
                chapter: body.chapter ?? '',
                finished: old.progress?.finished ?? false,
                updatedAt: body.updatedAt ?? Date.now(),
              },
            }
          : old,
      )
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.books })
      void qc.invalidateQueries({ queryKey: keys.book(id) })
      void qc.invalidateQueries({ queryKey: keys.stats })
    },
  })
}

export function useInvalidateShelf() {
  const qc = useQueryClient()
  return () => {
    void qc.invalidateQueries({ queryKey: keys.books })
    void qc.invalidateQueries({ queryKey: keys.libraries })
  }
}

export const useUploadSettings = () =>
  useQuery({
    queryKey: keys.uploadSettings,
    queryFn: () => unwrap(api.GET('/api/uploads/settings')),
    staleTime: 5 * 60_000,
  })

export const useDirs = (path: string, enabled: boolean) =>
  useQuery({
    queryKey: keys.dirs(path),
    queryFn: () => unwrap(api.GET('/api/fs/dirs', { params: { query: path ? { path } : {} } })),
    enabled,
    retry: false,
    staleTime: 10_000,
  })

/** Admin: take a book off the shelf (uploads also lose their file). */
export function useDeleteBook() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/api/books/{id}', { params: { path: { id } } })),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: keys.book(id) })
      void qc.invalidateQueries({ queryKey: keys.books })
      void qc.invalidateQueries({ queryKey: keys.libraries })
      void qc.invalidateQueries({ queryKey: keys.stats })
    },
  })
}
