/**
 * Voice packs on this phone (设置 → 听书 → 音色): installed or not, download
 * progress and errors, from the native module's VoicePacks.
 */
import { create } from 'zustand'
import { QingjianTts, type DownloadEvent, type PackStatus } from '../../../modules/qingjian-tts'
import { PACKS, downloadBytes, packById, packSpec } from './catalog'

export interface PackProgress {
  phase: 'download' | 'verify' | 'extract'
  received: number
  total: number
}

interface Packs {
  /** The built-in engine runs on this phone (arm64-v8a / x86_64). */
  engine: boolean
  status: Record<string, PackStatus | undefined>
  progress: Record<string, PackProgress | undefined>
  errors: Record<string, string | undefined>
  /** Bumped when a pack finishes or is deleted (the player re-resolves its voice). */
  version: number
}

export const usePacks = create<Packs>()(() => ({
  engine: false,
  status: {},
  progress: {},
  errors: {},
  version: 0,
}))

/** Re-reads every pack's state from the phone. */
export function refreshPacks(): void {
  const n = QingjianTts
  if (!n) return
  const status: Packs['status'] = {}
  for (const p of PACKS) {
    try {
      status[p.id] = n.packStatus(p.id)
    } catch (e) {
      console.warn(`[tts] pack ${p.id}: ${String(e)}`)
    }
  }
  usePacks.setState({ engine: n.engineAvailable(), status })
}

/** The ids of installed packs. */
export function installedPacks(s: Pick<Packs, 'status'> = usePacks.getState()): Set<string> {
  return new Set(PACKS.filter((p) => s.status[p.id]?.installed).map((p) => p.id))
}

export function downloadPack(id: string, mirror: string): void {
  const pack = packById(id)
  if (!pack || !QingjianTts) return
  usePacks.setState((s) => ({
    errors: { ...s.errors, [id]: undefined },
    progress: {
      ...s.progress,
      [id]: { phase: 'download', received: s.status[id]?.partial ?? 0, total: downloadBytes(pack) },
    },
  }))
  QingjianTts.downloadPack(packSpec(pack, mirror))
}

export function cancelDownload(id: string): void {
  QingjianTts?.cancelDownload(id)
}

export function deletePack(id: string): void {
  QingjianTts?.deletePack(id)
  usePacks.setState((s) => ({ version: s.version + 1 }))
  refreshPacks()
}

function onDownload(e: DownloadEvent): void {
  const { id } = e
  if (e.phase === 'download' || e.phase === 'verify' || e.phase === 'extract') {
    const p: PackProgress = { phase: e.phase, received: e.received, total: e.total }
    usePacks.setState((s) => ({ progress: { ...s.progress, [id]: p } }))
    return
  }
  usePacks.setState((s) => ({
    progress: { ...s.progress, [id]: undefined },
    errors: { ...s.errors, [id]: e.phase === 'error' ? e.message : undefined },
    version: e.phase === 'done' ? s.version + 1 : s.version,
  }))
  if (e.phase === 'error') console.warn(`[tts] pack ${id}: ${e.message}`)
  if (e.phase === 'done') console.log(`[tts] pack ${id} installed (${e.bytes} bytes)`)
  refreshPacks()
}

QingjianTts?.addListener('onDownload', onDownload)
