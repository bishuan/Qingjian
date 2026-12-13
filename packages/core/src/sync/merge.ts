/**
 * Applying a pulled change to a device's local copy (技术方案 §8.3). The
 * server resolves pushes; this decides what a pull does to a local record
 * that may have been edited after the last sync (an edit made while a sync
 * was running, or before a push failed).
 *
 * - Records are compared whole on updatedAt (HLC): last writer wins.
 * - A local record is dirty when updatedAt > syncedAt.
 * - Deletes are tombstones: a delete wins over an edit made before it; an
 *   edit made after a delete brings the record back.
 * - Text is never lost: when the remote record replaces a dirty local one
 *   and both changed the text since the last sync, the local text is kept
 *   as a conflict copy (a new record), as the server does on push.
 */
export interface LocalVersion {
  updatedAt: number
  deletedAt: number | null
  syncedAt: number
  body?: string
}

export interface RemoteVersion {
  updatedAt: number
  deleted: boolean
  body?: string
}

export type PullAction =
  /** Take the remote record (or delete the local one when the remote is a tombstone). */
  | 'apply'
  /** Keep the local record: it is newer and will be pushed. */
  | 'keep'
  /** Nothing to do (already the same, or a tombstone for a record never here). */
  | 'skip'

export interface PullDecision {
  action: PullAction
  /** Save the local text as a conflict copy before applying. */
  copyLocal: boolean
}

export const isDirty = (l: LocalVersion): boolean => l.updatedAt > l.syncedAt

export function decidePull(local: LocalVersion | null | undefined, remote: RemoteVersion): PullDecision {
  const no = (action: PullAction): PullDecision => ({ action, copyLocal: false })
  if (!local) return no(remote.deleted ? 'skip' : 'apply')
  const localDeleted = local.deletedAt !== null
  if (remote.updatedAt === local.updatedAt && remote.deleted === localDeleted) return no('skip')
  if (!isDirty(local)) {
    // Not changed here since the last sync: the server's version is the truth.
    if (remote.deleted && localDeleted) return no('skip')
    return no(remote.updatedAt >= local.updatedAt ? 'apply' : 'keep')
  }
  if (remote.deleted) {
    if (localDeleted) return no('skip')
    return no(remote.updatedAt >= local.updatedAt ? 'apply' : 'keep')
  }
  if (localDeleted) return no(remote.updatedAt > local.updatedAt ? 'apply' : 'keep')
  if (remote.updatedAt > local.updatedAt) {
    const both =
      remote.updatedAt > local.syncedAt &&
      local.syncedAt > 0 &&
      !!local.body &&
      !!remote.body &&
      local.body !== remote.body
    return { action: 'apply', copyLocal: both }
  }
  return no('keep')
}

/** The tag an annotation conflict copy carries, and the prefix of an idea's (as on the server). */
export const CONFLICT_TAG = '冲突副本'
export const CONFLICT_PREFIX = '【冲突副本】'

/**
 * A stable id for the local conflict copy of a record's version, so applying
 * the same pull twice makes one copy. UUID-shaped (version nibble 8: custom).
 */
export function conflictCopyId(id: string, updatedAt: number): string {
  const s = `${id}:${updatedAt}`
  // Two FNV-1a passes with different offsets give 64 bits; four make 128.
  const words: number[] = []
  for (let k = 0; k < 4; k++) {
    let h = (0x811c9dc5 ^ (k * 0x9e3779b9)) >>> 0
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 0x01000193) >>> 0
    }
    words.push(h)
  }
  const hex = words.map((w) => w.toString(16).padStart(8, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${(
    (parseInt(hex.slice(16, 17), 16) & 0x3) |
    0x8
  ).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * Highlights merge field by field (技术方案 §8.3): the text (body, kind,
 * tags) and the colour carry their own stamps, so a colour changed on one
 * device and the text changed on another both survive. Used when a pull
 * brings a newer version of an annotation that was also edited here
 * (decidePull said apply on a dirty, live record).
 */
export interface AnnotationSide {
  body: string
  color: string
  textAt: number
  colorAt: number
}

export interface AnnotationMerge {
  /** Whose text (body, kind, tags) and colour the record keeps. */
  text: 'local' | 'remote'
  color: 'local' | 'remote'
  /** Whose text to keep as a conflict copy: both sides changed it since the last sync. */
  copy: 'local' | 'remote' | null
  /** The merged record is the remote one (nothing of ours is left to push). */
  remoteOnly: boolean
}

export function mergeAnnotationPull(
  local: AnnotationSide & { syncedAt: number },
  remote: AnnotationSide,
): AnnotationMerge {
  const text = local.textAt > remote.textAt ? 'local' : 'remote'
  const color = local.colorAt > remote.colorAt ? 'local' : 'remote'
  const both =
    local.syncedAt > 0 &&
    local.textAt > local.syncedAt &&
    remote.textAt > local.syncedAt &&
    !!local.body &&
    !!remote.body &&
    local.body !== remote.body
  const copy = both ? (text === 'local' ? 'remote' : 'local') : null
  const remoteOnly =
    (text === 'remote' || local.body === remote.body) && (color === 'remote' || local.color === remote.color)
  return { text, color, copy, remoteOnly }
}

/**
 * Shelf groups merge field by field too (技术方案 §8.3): the name and the
 * position carry their own stamps, so a rename on one device and a reorder
 * on another both survive. Used when a pull brings a newer version of a
 * group that was also edited here (decidePull said apply on a dirty, live
 * record). On a tie the remote field is taken (the server's version).
 */
export interface GroupSide {
  name: string
  position: number
  nameAt: number
  positionAt: number
}

export interface GroupMerge {
  /** The merged fields with their stamps. */
  name: string
  nameAt: number
  position: number
  positionAt: number
  /** The merged record is the remote one (nothing of ours is left to push). */
  remoteOnly: boolean
}

export function mergeGroupPull(local: GroupSide, remote: GroupSide): GroupMerge {
  const name = local.nameAt > remote.nameAt ? local : remote
  const pos = local.positionAt > remote.positionAt ? local : remote
  return {
    name: name.name,
    nameAt: name.nameAt,
    position: pos.position,
    positionAt: pos.positionAt,
    remoteOnly:
      (name === remote || local.name === remote.name) &&
      (pos === remote || local.position === remote.position),
  }
}
