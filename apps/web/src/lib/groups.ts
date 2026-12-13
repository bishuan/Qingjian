/**
 * 书架分组 on the Web: the user's groups (GET /api/groups) and the changes
 * to them. Every change goes through the server's change log, so the other
 * devices see it (the open pages over the event stream, the App on its next
 * pull).
 */
import type { ShelfGroup } from '@qingjian/api'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, unwrap } from './api'

export const groupKeys = { all: ['groups'] as const }

export const useGroups = () =>
  useQuery({ queryKey: groupKeys.all, queryFn: () => unwrap(api.GET('/api/groups')) })

export type GroupAction =
  | { op: 'create'; name: string }
  | { op: 'rename'; id: string; name: string }
  | { op: 'move'; id: string; position: number }
  | { op: 'delete'; id: string }
  | { op: 'member'; id: string; bookId: string; in: boolean }

function run(a: GroupAction) {
  switch (a.op) {
    case 'create':
      return unwrap(api.POST('/api/groups', { body: { name: a.name } }))
    case 'rename':
      return unwrap(api.PATCH('/api/groups/{id}', { params: { path: { id: a.id } }, body: { name: a.name } }))
    case 'move':
      return unwrap(
        api.PATCH('/api/groups/{id}', { params: { path: { id: a.id } }, body: { position: a.position } }),
      )
    case 'delete':
      return unwrap(api.DELETE('/api/groups/{id}', { params: { path: { id: a.id } } }))
    case 'member': {
      const params = { params: { path: { id: a.id, bookId: a.bookId } } }
      return unwrap(
        a.in
          ? api.PUT('/api/groups/{id}/books/{bookId}', params)
          : api.DELETE('/api/groups/{id}/books/{bookId}', params),
      )
    }
  }
}

export function useGroupAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSuccess: (out) => qc.setQueryData(groupKeys.all, out),
  })
}

/**
 * The position that moves group `i` one place up (-1) or down (1): halfway
 * between the neighbours it moves between (or one past the end).
 */
export function movedPosition(groups: Pick<ShelfGroup, 'position'>[], i: number, dir: -1 | 1): number | null {
  const j = i + dir
  if (i < 0 || j < 0 || j >= groups.length) return null
  const beyond = groups[j + dir]
  const next = groups[j]!.position
  if (!beyond) return next + dir
  return (next + beyond.position) / 2
}
