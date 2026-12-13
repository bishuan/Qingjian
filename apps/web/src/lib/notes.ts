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
import { ApiError, api, unwrap } from './api'

export const noteKeys = {
  annotations: ['annotations'] as const,
  book: (id: string) => ['annotations', 'book', id] as const,
  ideas: ['ideas'] as const,
}

/** Hex of each highlight colour (DRD tokens), for drawing in the book. */
export const HIGHLIGHT_HEX = tokens.highlightColors as Record<HighlightColor, string>

/** "今天 14:32" / "昨天" / "12月8日" in the current language. */
export const timeLabel = (ms: number, t: TFunction): string => {
  const p = relativeTimeParts(ms)
  return t(`time.${p.key}`, p)
}

export const useAnnotations = () =>
  useQuery({
    queryKey: noteKeys.annotations,
    queryFn: () => unwrap(api.GET('/api/annotations')),
  })

export const useBookAnnotations = (bookId: string) =>
  useQuery({
    queryKey: noteKeys.book(bookId),
    queryFn: () => unwrap(api.GET('/api/books/{id}/annotations', { params: { path: { id: bookId } } })),
  })

export const useIdeas = () =>
  useQuery({
    queryKey: noteKeys.ideas,
    queryFn: () => unwrap(api.GET('/api/ideas')),
  })

const refreshNotes = (qc: QueryClient) => void qc.invalidateQueries({ queryKey: noteKeys.annotations })
const refreshIdeas = (qc: QueryClient) => void qc.invalidateQueries({ queryKey: noteKeys.ideas })

/**
 * Optimistically puts `a` into every cached annotation list it belongs to,
 * so a highlight shows in the book before the save returns.
 */
function putAnnotation(qc: QueryClient, a: Annotation) {
  const upsert = (old: { annotations: Annotation[] } | undefined) => {
    if (!old) return old
    const i = old.annotations.findIndex((x) => x.id === a.id)
    const annotations = [...old.annotations]
    if (i >= 0) annotations[i] = a
    else annotations.unshift(a)
    return { annotations }
  }
  qc.setQueryData(noteKeys.book(a.bookId), upsert)
  qc.setQueryData(noteKeys.annotations, upsert)
}

function dropAnnotation(qc: QueryClient, id: string) {
  const drop = (old: { annotations: Annotation[] } | undefined) =>
    old ? { annotations: old.annotations.filter((x) => x.id !== id) } : old
  qc.setQueriesData({ queryKey: noteKeys.annotations }, drop)
}

/** Creates (or replaces) an annotation of a book; the id is made here so it shows at once. */
export function useSaveAnnotation(bookId: string, bookTitle = '') {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: AnnotationInput & { id: string }) =>
      unwrap(api.POST('/api/books/{id}/annotations', { params: { path: { id: bookId } }, body })),
    onMutate: (body) => {
      const now = Date.now()
      putAnnotation(qc, {
        id: body.id,
        bookId,
        bookTitle,
        kind: body.kind === 'ai' ? 'ai' : body.body?.trim() ? 'note' : 'highlight',
        locator: body.locator,
        chapter: body.chapter ?? '',
        quote: body.quote ?? '',
        body: body.body ?? '',
        color: body.color ?? 'teal',
        tags: body.tags ?? [],
        position: body.position ?? 0,
        createdAt: now,
        updatedAt: now,
        textAt: now,
        colorAt: now,
      })
    },
    onSuccess: (a) => putAnnotation(qc, a),
    onSettled: () => refreshNotes(qc),
  })
}

/** A new annotation body: a fresh client id, defaults filled in. */
export const annotationInput = (
  p: Omit<AnnotationInput, 'id' | 'kind' | 'color'> & Partial<Pick<AnnotationInput, 'id' | 'kind' | 'color'>>,
): AnnotationInput & { id: string } => ({
  ...p,
  kind: p.kind ?? 'highlight',
  color: p.color ?? 'teal',
  id: p.id ?? newId(),
  updatedAt: Date.now(),
})

export function useUpdateAnnotation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      ...body
    }: {
      id: string
      body?: string
      color?: HighlightColor
      tags?: string[]
      kind?: Annotation['kind']
    }) =>
      unwrap(
        api.PATCH('/api/annotations/{id}', {
          params: { path: { id } },
          body: { ...body, updatedAt: Date.now() },
        }),
      ),
    onSuccess: (a) => putAnnotation(qc, a),
    onSettled: () => refreshNotes(qc),
  })
}

export function useDeleteAnnotation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/api/annotations/{id}', { params: { path: { id } } })),
    onMutate: (id) => dropAnnotation(qc, id),
    onError: (e) => {
      // Already gone elsewhere: nothing to restore.
      if (!(e instanceof ApiError && e.status === 404)) refreshNotes(qc)
    },
    onSettled: () => refreshNotes(qc),
  })
}

export function useSaveIdea() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: Omit<IdeaInput, 'kind'> & { kind?: IdeaInput['kind'] }) =>
      unwrap(
        api.POST('/api/ideas', {
          body: { ...body, kind: body.kind ?? 'text', id: body.id ?? newId(), updatedAt: Date.now() },
        }),
      ),
    onSuccess: (idea) =>
      qc.setQueryData(noteKeys.ideas, (old: { ideas: Idea[] } | undefined) =>
        old ? { ideas: [idea, ...old.ideas.filter((x) => x.id !== idea.id)] } : old,
      ),
    onSettled: () => refreshIdeas(qc),
  })
}

export function useUpdateIdea() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; body?: string; kind?: 'text' | 'sticky' }) =>
      unwrap(
        api.PATCH('/api/ideas/{id}', { params: { path: { id } }, body: { ...body, updatedAt: Date.now() } }),
      ),
    onSuccess: (idea) =>
      qc.setQueryData(noteKeys.ideas, (old: { ideas: Idea[] } | undefined) =>
        old ? { ideas: old.ideas.map((x) => (x.id === idea.id ? idea : x)) } : old,
      ),
    onSettled: () => refreshIdeas(qc),
  })
}

export function useDeleteIdea() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => unwrap(api.DELETE('/api/ideas/{id}', { params: { path: { id } } })),
    onMutate: (id) =>
      qc.setQueryData(noteKeys.ideas, (old: { ideas: Idea[] } | undefined) =>
        old ? { ideas: old.ideas.filter((x) => x.id !== id) } : old,
      ),
    onSettled: () => refreshIdeas(qc),
  })
}

/** Downloads a Markdown export (same-origin, with the session cookie). */
export async function downloadMarkdown(
  kind: 'annotations' | 'ideas',
  opts: ExportOptions = {},
): Promise<void> {
  const url = kind === 'annotations' ? urls.exportAnnotations(opts) : urls.exportIdeas(opts)
  const res = await fetch(url, { credentials: 'same-origin' })
  if (!res.ok) throw new ApiError(res.status, res.statusText || 'export failed')
  const name =
    /filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ??
    `qingjian-${kind}.md`
  const href = URL.createObjectURL(await res.blob())
  const a = document.createElement('a')
  a.href = href
  a.download = decodeURIComponent(name)
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(href), 10_000)
}

/** Copies text to the clipboard (falls back to a hidden textarea). */
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.cssText = 'position:fixed;opacity:0'
    document.body.append(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
}
