import type { Book, BookDetail } from '@qingjian/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { unwrap, useApi } from './api'
import type { ProgressBody } from './progress'
import { useSession } from './session'

export const keys = {
  books: ['books'] as const,
  book: (id: string) => ['book', id] as const,
  pages: (id: string) => ['pages', id] as const,
  me: ['me'] as const,
}

export function useBooks() {
  const api = useApi()
  const server = useSession((s) => s.server)
  return useQuery({ queryKey: [...keys.books, server], queryFn: () => unwrap(api.GET('/api/books')) })
}

export function useBook(id: string) {
  const api = useApi()
  return useQuery({
    queryKey: keys.book(id),
    queryFn: () => unwrap(api.GET('/api/books/{id}', { params: { path: { id } } })),
    staleTime: 0,
  })
}

export function usePages(id: string, enabled = true) {
  const api = useApi()
  return useQuery({
    queryKey: keys.pages(id),
    queryFn: () => unwrap(api.GET('/api/books/{id}/pages', { params: { path: { id } } })),
    staleTime: Infinity,
    enabled,
  })
}

export function useMe() {
  const api = useApi()
  return useQuery({
    queryKey: keys.me,
    queryFn: () => unwrap(api.GET('/api/auth/me')),
    staleTime: 5 * 60_000,
  })
}

/** PUT /api/books/{id}/progress; the shelf refreshes afterwards. */
export function useSaveProgress(id: string) {
  const api = useApi()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: ProgressBody) =>
      unwrap(api.PUT('/api/books/{id}/progress', { params: { path: { id } }, body })),
    // Reopening the book must start where it was left, even before the save
    // round-trips (as on the Web).
    onMutate: (body) => {
      qc.setQueryData(keys.book(id), (old: BookDetail | undefined) =>
        old
          ? {
              ...old,
              progress: {
                locator: body.locator,
                percent: body.percent,
                chapter: body.chapter,
                finished: old.progress?.finished ?? false,
                updatedAt: body.updatedAt,
              },
            }
          : old,
      )
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.books })
      void qc.invalidateQueries({ queryKey: keys.book(id) })
    },
  })
}

/** Admin: take a book off the shelf (F-SH-09). */
export function useDeleteBook() {
  const api = useApi()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/api/books/{id}', { params: { path: { id } } })),
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: keys.book(id) })
      qc.setQueriesData<{ books: Book[] }>({ queryKey: keys.books }, (old) =>
        old ? { ...old, books: old.books.filter((b) => b.id !== id) } : old,
      )
      void qc.invalidateQueries({ queryKey: keys.books })
    },
  })
}
