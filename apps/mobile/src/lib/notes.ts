import type {
  Annotation,
  AnnotationInput,
  ExportOptions,
  HighlightColor,
  Idea,
  IdeaInput,
} from '@qingjian/api'
import { urls } from '@qingjian/api'
import { newId, relativeTimeParts } from '@qingjian/core'
import tokens from '@qingjian/tokens'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { ApiError, unwrap, useApi } from './api'
import { useSession } from './session'

/** Highlights, notes and ideas on the App (PRD §4.6–4.7), same API as the Web. */
export const noteKeys = {
  annotations: ['annotations'] as const,
  book: (id: string) => ['annotations', 'book', id] as const,
  ideas: ['ideas'] as const,
}

/** Hex of each highlight colour (DRD tokens). */
export const HIGHLIGHT_HEX = tokens.highlightColors as Record<HighlightColor, string>

export const timeLabel = (ms: number, t: TFunction): string => {
  const p = relativeTimeParts(ms)
  return t(`time.${p.key}`, p)
}

export function useAnnotations() {
  const api = useApi()
  return useQuery({ queryKey: noteKeys.annotations, queryFn: () => unwrap(api.GET('/api/annotations')) })
}

export function useBookAnnotations(bookId: string) {
  const api = useApi()
  return useQuery({
    queryKey: noteKeys.book(bookId),
    queryFn: () => unwrap(api.GET('/api/books/{id}/annotations', { params: { path: { id: bookId } } })),
  })
}

export function useIdeas() {
  const api = useApi()
  return useQuery({ queryKey: noteKeys.ideas, queryFn: () => unwrap(api.GET('/api/ideas')) })
}

type AnnotationList = { annotations: Annotation[] } | undefined

function putAnnotation(qc: QueryClient, a: Annotation) {
  const upsert = (old: AnnotationList) => {
    if (!old) return old
    const rest = old.annotations.filter((x) => x.id !== a.id)
    return { annotations: [a, ...rest] }
  }
  qc.setQueryData(noteKeys.book(a.bookId), upsert)
  qc.setQueryData(noteKeys.annotations, upsert)
}

const refresh = (qc: QueryClient, key: readonly string[]) => void qc.invalidateQueries({ queryKey: key })

/** A new annotation body: a fresh client id and the defaults. */
export const annotationInput = (
  p: Omit<AnnotationInput, 'id' | 'kind' | 'color'> & Partial<Pick<AnnotationInput, 'kind' | 'color'>>,
): AnnotationInput & { id: string } => ({
  ...p,
  kind: p.kind ?? 'highlight',
  color: p.color ?? 'teal',
  id: newId(),
  updatedAt: Date.now(),
})

export function useSaveAnnotation(bookId: string, bookTitle = '') {
  const api = useApi()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: AnnotationInput & { id: string }) =>
      unwrap(api.POST('/api/books/{id}/annotations', { params: { path: { id: bookId } }, body })),
    // Shown in the book at once; the server's copy replaces it.
    onMutate: (body) => {
      const now = Date.now()
      putAnnotation(qc, {
        id: body.id,
        bookId,
        bookTitle,
        kind: body.body?.trim() ? 'note' : 'highlight',
        locator: body.locator,
        chapter: body.chapter ?? '',
        quote: body.quote ?? '',
        body: body.body ?? '',
        color: body.color,
        tags: body.tags ?? [],
        position: body.position ?? 0,
        createdAt: now,
        updatedAt: now,
      })
    },
    onSuccess: (a) => putAnnotation(qc, a),
    onSettled: () => refresh(qc, noteKeys.annotations),
  })
}

export function useUpdateAnnotation() {
  const api = useApi()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; body?: string; color?: HighlightColor; tags?: string[] }) =>
      unwrap(
        api.PATCH('/api/annotations/{id}', {
          params: { path: { id } },
          body: { ...body, updatedAt: Date.now() },
        }),
      ),
    onSuccess: (a) => putAnnotation(qc, a),
    onSettled: () => refresh(qc, noteKeys.annotations),
  })
}

export function useDeleteAnnotation() {
  const api = useApi()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/api/annotations/{id}', { params: { path: { id } } })),
    onMutate: (id) =>
      qc.setQueriesData({ queryKey: noteKeys.annotations }, (old: AnnotationList) =>
        old ? { annotations: old.annotations.filter((x) => x.id !== id) } : old,
      ),
    onSettled: () => refresh(qc, noteKeys.annotations),
  })
}

export function useSaveIdea() {
  const api = useApi()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: Omit<IdeaInput, 'kind'> & { kind?: IdeaInput['kind'] }) =>
      unwrap(
        api.POST('/api/ideas', {
          body: { ...body, kind: body.kind ?? 'text', id: newId(), updatedAt: Date.now() },
        }),
      ),
    onSuccess: (idea) =>
      qc.setQueryData(noteKeys.ideas, (old: { ideas: Idea[] } | undefined) =>
        old ? { ideas: [idea, ...old.ideas.filter((x) => x.id !== idea.id)] } : old,
      ),
    onSettled: () => refresh(qc, noteKeys.ideas),
  })
}

export function useUpdateIdea() {
  const api = useApi()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; body?: string; kind?: 'text' | 'sticky' }) =>
      unwrap(
        api.PATCH('/api/ideas/{id}', { params: { path: { id } }, body: { ...body, updatedAt: Date.now() } }),
      ),
    onSettled: () => refresh(qc, noteKeys.ideas),
  })
}

export function useDeleteIdea() {
  const api = useApi()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/api/ideas/{id}', { params: { path: { id } } })),
    onMutate: (id) =>
      qc.setQueryData(noteKeys.ideas, (old: { ideas: Idea[] } | undefined) =>
        old ? { ideas: old.ideas.filter((x) => x.id !== id) } : old,
      ),
    onSettled: () => refresh(qc, noteKeys.ideas),
  })
}

/** Fetches a Markdown export (F-NT-05) with the session's bearer token. */
export async function fetchMarkdown(
  kind: 'annotations' | 'ideas',
  opts: ExportOptions = {},
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const { server, token } = useSession.getState()
  const base = server ?? ''
  const url = kind === 'annotations' ? urls.exportAnnotations(opts, base) : urls.exportIdeas(opts, base)
  const res = await fetchFn(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
  if (!res.ok) throw new ApiError(res.status, res.statusText || 'export failed')
  return res.text()
}
