/**
 * Highlights, notes and ideas on the App (PRD §4.6–4.7), kept in the local
 * library with the same shapes and rules as the server's M2 API, so they can
 * be synced later. Markdown exports are rendered on the phone.
 */
import type { Annotation, AnnotationInput, HighlightColor, Idea, IdeaInput } from '@qingjian/api'
import { annotationsMarkdown, ideasMarkdown, newId, relativeTimeParts } from '@qingjian/core'
import tokens from '@qingjian/tokens'
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { lib, syncClock } from './db/expo'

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
  return useQuery({
    queryKey: noteKeys.annotations,
    queryFn: async () => ({ annotations: lib().annotations() }),
    staleTime: 0,
  })
}

export function useBookAnnotations(bookId: string) {
  return useQuery({
    queryKey: noteKeys.book(bookId),
    queryFn: async () => ({ annotations: lib().annotations({ bookId }) }),
    staleTime: 0,
  })
}

export function useIdeas() {
  return useQuery({ queryKey: noteKeys.ideas, queryFn: async () => ({ ideas: lib().ideas() }), staleTime: 0 })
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
  updatedAt: syncClock.now(),
})

class SaveError extends Error {}
const must = <T>(x: T | null): T => {
  if (x === null) throw new SaveError('not saved')
  return x
}

export function useSaveAnnotation(bookId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: AnnotationInput & { id: string }) => must(lib().saveAnnotation(bookId, body)),
    onSettled: () => refresh(qc, noteKeys.annotations),
  })
}

export function useUpdateAnnotation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({
      id,
      ...p
    }: {
      id: string
      body?: string
      color?: HighlightColor
      tags?: string[]
    }) => must(lib().patchAnnotation(id, p)),
    onSettled: () => refresh(qc, noteKeys.annotations),
  })
}

export function useDeleteAnnotation() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => lib().deleteAnnotation(id),
    onMutate: (id) =>
      qc.setQueriesData(
        { queryKey: noteKeys.annotations },
        (old: { annotations: Annotation[] } | undefined) =>
          old ? { annotations: old.annotations.filter((x) => x.id !== id) } : old,
      ),
    onSettled: () => refresh(qc, noteKeys.annotations),
  })
}

export function useSaveIdea() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (body: Omit<IdeaInput, 'kind'> & { kind?: IdeaInput['kind'] }) =>
      must(lib().saveIdea({ ...body, id: newId(), updatedAt: syncClock.now() })),
    onSettled: () => refresh(qc, noteKeys.ideas),
  })
}

export function useUpdateIdea() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, ...p }: { id: string; body?: string; kind?: 'text' | 'sticky' }) =>
      must(lib().patchIdea(id, p)),
    onSettled: () => refresh(qc, noteKeys.ideas),
  })
}

export function useDeleteIdea() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => lib().deleteIdea(id),
    onMutate: (id) =>
      qc.setQueryData(noteKeys.ideas, (old: { ideas: Idea[] } | undefined) =>
        old ? { ideas: old.ideas.filter((x) => x.id !== id) } : old,
      ),
    onSettled: () => refresh(qc, noteKeys.ideas),
  })
}

/** The Markdown export (F-NT-05) of all highlights and notes, one book's, or the ideas. */
export function exportMarkdown(
  kind: 'annotations' | 'ideas',
  opts: { lang?: 'zh-CN' | 'en'; bookId?: string } = {},
): string {
  if (kind === 'ideas') return ideasMarkdown(lib().ideas(), { lang: opts.lang })
  const list = lib().annotations(opts.bookId ? { bookId: opts.bookId } : {})
  const bookTitle = opts.bookId ? (lib().book(opts.bookId)?.title ?? '') : ''
  return annotationsMarkdown(list, { lang: opts.lang, bookTitle })
}
