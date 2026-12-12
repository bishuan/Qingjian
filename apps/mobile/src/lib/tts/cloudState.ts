/**
 * Whether the sync server's cloud voice can read right now (cloud.ts), for
 * the voice lists and the player. Checked when 设置 → 听书 or the player
 * opens and when listening starts with the cloud voice chosen; reset when
 * the sync server or its login changes. Never checked without a server.
 */
import { create } from 'zustand'
import { useSession } from '../session'
import { cloudGone, probeCloud, type CloudReason, type CloudStatus } from './cloud'
import type { CloudLink } from './catalog'

interface CloudState {
  status: CloudStatus
  checking: boolean
}

const initial = (): CloudStatus => {
  const { server, token } = useSession.getState()
  return server && token ? { state: 'unknown' } : { state: 'unavailable', reason: 'noServer' }
}

export const useCloud = create<CloudState>()(() => ({ status: initial(), checking: false }))

let pending: Promise<CloudStatus> | null = null

/** Asks the sync server (at most one request at a time). */
export function checkCloud(): Promise<CloudStatus> {
  if (pending) return pending
  const { server, token } = useSession.getState()
  if (!server || !token) {
    const status: CloudStatus = { state: 'unavailable', reason: 'noServer' }
    useCloud.setState({ status, checking: false })
    return Promise.resolve(status)
  }
  useCloud.setState({ checking: true })
  pending = probeCloud(server, token)
    .then((status) => {
      // The login changed meanwhile: that answer is for another account.
      const now = useSession.getState()
      if (now.server === server && now.token === token) useCloud.setState({ status, checking: false })
      return status
    })
    .finally(() => {
      pending = null
    })
  return pending
}

/** The link to read through, when the cloud voice can read. */
export function cloudLink(): CloudLink | null {
  const s = useCloud.getState().status
  return s.state === 'ready' ? s.link : null
}

export const cloudReady = (): boolean => useCloud.getState().status.state === 'ready'

/** The player gave up on the cloud voice: off the list until the next check when the server is gone. */
export function cloudFailed(reason: CloudReason): void {
  if (cloudGone(reason)) useCloud.setState({ status: { state: 'unavailable', reason } })
}

useSession.subscribe((s, prev) => {
  if (s.server !== prev.server || s.token !== prev.token) useCloud.setState({ status: initial() })
})
