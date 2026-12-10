/**
 * Two-way merge of notes / ideas between the phone and the optional sync
 * server, last writer wins on updatedAt (the server applies the same rule
 * on its side). Pure, so it is unit-tested; sync.ts does the I/O.
 *
 * A local row is dirty when it changed after it was last synced
 * (updatedAt > syncedAt). Deletes are tombstones until the server has them.
 * The server's lists only carry live rows, so a row that was synced before
 * and is now missing there (and not changed here since) was deleted there.
 */
export interface LocalRow {
  id: string
  updatedAt: number
  deletedAt: number | null
  syncedAt: number
}

export interface RemoteRow {
  id: string
  updatedAt: number
}

export interface SyncPlan<L extends LocalRow, R extends RemoteRow> {
  /** Send to the server (create or update). */
  push: L[]
  /** Delete on the server, then forget the local tombstone. */
  remove: L[]
  /** Take the server's copy. */
  pull: R[]
  /** Deleted on the server: delete here. */
  dropLocal: L[]
  /** Tombstones the server never had or already removed: forget them. */
  purge: L[]
  /** Same on both sides: just mark synced. */
  same: L[]
}

export function planSync<L extends LocalRow, R extends RemoteRow>(local: L[], remote: R[]): SyncPlan<L, R> {
  const plan: SyncPlan<L, R> = { push: [], remove: [], pull: [], dropLocal: [], purge: [], same: [] }
  const remoteById = new Map(remote.map((r) => [r.id, r]))
  const seen = new Set<string>()
  for (const l of local) {
    seen.add(l.id)
    const r = remoteById.get(l.id)
    if (l.deletedAt !== null) {
      if (!r) plan.purge.push(l)
      else if (l.updatedAt >= r.updatedAt) plan.remove.push(l)
      else plan.pull.push(r) // edited on the server after the delete here: it comes back
      continue
    }
    if (!r) {
      if (l.syncedAt > 0 && l.updatedAt <= l.syncedAt) plan.dropLocal.push(l)
      else plan.push.push(l)
    } else if (l.updatedAt > r.updatedAt) plan.push.push(l)
    else if (r.updatedAt > l.updatedAt) plan.pull.push(r)
    else plan.same.push(l)
  }
  for (const r of remote) if (!seen.has(r.id)) plan.pull.push(r)
  return plan
}

/** Which side's reading position wins (null: nothing to do). */
export function progressWinner(
  local: { updatedAt: number } | null | undefined,
  remote: { updatedAt: number } | null | undefined,
): 'push' | 'pull' | null {
  if (local && (!remote || local.updatedAt > remote.updatedAt)) return 'push'
  if (remote && (!local || remote.updatedAt > local.updatedAt)) return 'pull'
  return null
}
