/**
 * 云端音色（经同步服务器）: the optional cloud voice. The App never talks to a
 * speech service itself and never holds an AI key: when the user has
 * connected and signed in to a sync server whose owner set up a speech
 * endpoint there (设置 → 听书 on the Web), the native player sends each
 * sentence to POST {server}/api/tts/speak with the sync login's token.
 * Without a server nothing here touches the network, and whenever the
 * server cannot read (offline, login expired, not set up, bad audio) the
 * player falls back to an offline voice and the user is told why.
 *
 * Pure (fetch is injectable) so it is unit-tested without React Native;
 * cloudState.ts keeps the result for the screens.
 */
import { offlineVoice, resolveVoice, type CloudLink, type Voice } from './catalog'

/** Why the cloud voice cannot read (i18n tts.cloudReasons.<reason>). */
export type CloudReason =
  | 'noServer'
  | 'offline'
  | 'auth'
  | 'notConfigured'
  | 'decode'
  | 'key'
  | 'quota'
  | 'rate'
  | 'timeout'
  | 'model'
  | 'server'
  | 'bad_response'
  | 'network'
  | 'unknown'

const REASONS: ReadonlySet<string> = new Set<CloudReason>([
  'noServer',
  'offline',
  'auth',
  'notConfigured',
  'decode',
  'key',
  'quota',
  'rate',
  'timeout',
  'model',
  'server',
  'bad_response',
  'network',
  'unknown',
])

/** A reason from the native player (Cloud.kt CloudException) or the server, as one of ours. */
export function cloudReason(r: string | null | undefined): CloudReason {
  if (r === 'not_configured') return 'notConfigured'
  return r && REASONS.has(r) ? (r as CloudReason) : 'unknown'
}

export type CloudStatus =
  | { state: 'ready'; link: CloudLink }
  | { state: 'unavailable'; reason: CloudReason }
  /** Not checked yet (a server is connected). */
  | { state: 'unknown' }

type Fetch = (
  url: string,
  init?: { signal?: AbortSignal; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

/**
 * Asks the sync server whether it can read aloud: GET /api/tts/settings
 * with the sync login. No server or no login: no request at all.
 */
export async function probeCloud(
  server: string | null,
  token: string | null,
  fetchImpl: Fetch = fetch,
  timeoutMs = 5000,
): Promise<CloudStatus> {
  if (!server || !token) return { state: 'unavailable', reason: 'noServer' }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const res = await fetchImpl(`${server}/api/tts/settings`, {
      signal: ctl.signal,
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
    })
    if (res.status === 401 || res.status === 403) return { state: 'unavailable', reason: 'auth' }
    // A server older than cloud voices (v0.2.3 and before).
    if (res.status === 404 || res.status === 405) return { state: 'unavailable', reason: 'notConfigured' }
    if (!res.ok) return { state: 'unavailable', reason: 'server' }
    const body = (await res.json()) as { configured?: unknown; updatedAt?: unknown } | null
    if (!body || body.configured !== true) return { state: 'unavailable', reason: 'notConfigured' }
    const tag = typeof body.updatedAt === 'number' ? String(body.updatedAt) : '0'
    return { state: 'ready', link: { server, token, tag } }
  } catch {
    return { state: 'unavailable', reason: 'offline' }
  } finally {
    clearTimeout(timer)
  }
}

export interface VoiceChoice {
  /** The voice to read with. */
  voice: Voice
  /** The offline voice the cloud voice falls back to. */
  fallback: Voice
  /** The cloud voice was chosen but cannot read now: why (the user is told). */
  unavailable: CloudReason | null
}

/**
 * The voice to start with for the setting `choice`: the cloud voice only
 * when the server can read; otherwise what 'auto' would read with, and why.
 */
export function chooseVoice(
  choice: string,
  installed: ReadonlySet<string>,
  engine: boolean,
  cloud: CloudStatus,
): VoiceChoice {
  const ready = cloud.state === 'ready'
  const voice = resolveVoice(choice, installed, engine, ready)
  const fallback = offlineVoice(installed, engine)
  const unavailable =
    choice === 'cloud' && !ready ? (cloud.state === 'unavailable' ? cloud.reason : 'offline') : null
  return { voice, fallback, unavailable }
}

/**
 * After the player fell back from the cloud voice: whether the cloud voice
 * should be taken off the list until the next check (the server is gone, the
 * login expired or nothing is set up), or only this sentence failed.
 */
export const cloudGone = (reason: CloudReason): boolean =>
  reason === 'offline' || reason === 'auth' || reason === 'notConfigured' || reason === 'noServer'
