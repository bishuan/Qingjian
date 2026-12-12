import { describe, expect, it, vi } from 'vitest'
import { CLOUD_VOICE, SYSTEM_VOICE, availableVoices, nativeVoice, resolveVoice } from './catalog'
import { chooseVoice, cloudGone, cloudReason, probeCloud, type CloudStatus } from './cloud'

const MELO = 'vits-melo-tts-zh_en'
const none = new Set<string>()
const melo = new Set([MELO])
const link = { server: 'http://10.0.2.2:18080', token: 'tok', tag: '1765500000000' }
const ready: CloudStatus = { state: 'ready', link }

const answer = (status: number, body: unknown = {}) =>
  vi.fn(async () => ({ ok: status >= 200 && status < 300, status, json: async () => body }))

describe('probeCloud', () => {
  it('makes no request without a sync server or its login (the App stays offline)', async () => {
    const f = answer(200)
    expect(await probeCloud(null, null, f)).toEqual({ state: 'unavailable', reason: 'noServer' })
    expect(await probeCloud('http://s', null, f)).toEqual({ state: 'unavailable', reason: 'noServer' })
    expect(f).not.toHaveBeenCalled()
  })

  it('is ready when the server has a speech endpoint set up, tagged with its settings version', async () => {
    const f = answer(200, { configured: true, updatedAt: 1765500000000, baseUrl: 'x', keyLast4: 'abcd' })
    expect(await probeCloud(link.server, 'tok', f)).toEqual(ready)
    expect(f).toHaveBeenCalledWith(
      'http://10.0.2.2:18080/api/tts/settings',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) }),
    )
  })

  it('says why it cannot read', async () => {
    expect(await probeCloud('http://s', 't', answer(200, { configured: false }))).toEqual({
      state: 'unavailable',
      reason: 'notConfigured',
    })
    expect((await probeCloud('http://s', 't', answer(401))) as unknown).toEqual({
      state: 'unavailable',
      reason: 'auth',
    })
    // A server from before cloud voices.
    expect(await probeCloud('http://s', 't', answer(404))).toMatchObject({ reason: 'notConfigured' })
    expect(await probeCloud('http://s', 't', answer(500))).toMatchObject({ reason: 'server' })
    const offline = vi.fn(async () => {
      throw new TypeError('Network request failed')
    })
    expect(await probeCloud('http://s', 't', offline)).toEqual({ state: 'unavailable', reason: 'offline' })
  })

  it('gives up after the timeout', async () => {
    const hang = vi.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise<never>((_, reject) =>
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
        ),
    )
    expect(await probeCloud('http://s', 't', hang, 20)).toMatchObject({ reason: 'offline' })
  })
})

describe('the cloud voice in the voice lists', () => {
  it('is offered only while the server can read, after the offline voices', () => {
    expect(availableVoices(melo, true).map((v) => v.id)).toEqual(['system', 'melo'])
    expect(availableVoices(melo, true, true).map((v) => v.id)).toEqual(['system', 'melo', 'cloud'])
  })

  it('is never what "auto" picks', () => {
    expect(resolveVoice('auto', none, true, true)).toBe(SYSTEM_VOICE)
    expect(resolveVoice('auto', melo, true, true).id).toBe('melo')
    expect(resolveVoice('cloud', melo, true, true)).toBe(CLOUD_VOICE)
  })
})

describe('chooseVoice', () => {
  it('reads with the cloud voice when chosen and the server can read', () => {
    expect(chooseVoice('cloud', melo, true, ready)).toEqual({
      voice: CLOUD_VOICE,
      fallback: expect.objectContaining({ id: 'melo' }),
      unavailable: null,
    })
  })

  it('reads offline, and says why, when the chosen cloud voice cannot read', () => {
    const off = chooseVoice('cloud', melo, true, { state: 'unavailable', reason: 'offline' })
    expect(off.voice.id).toBe('melo')
    expect(off.unavailable).toBe('offline')
    // No voice pack: the system voice.
    const noServer = chooseVoice('cloud', none, true, { state: 'unavailable', reason: 'noServer' })
    expect(noServer.voice).toBe(SYSTEM_VOICE)
    expect(noServer.unavailable).toBe('noServer')
    expect(chooseVoice('cloud', none, false, { state: 'unknown' }).unavailable).toBe('offline')
  })

  it('leaves the other choices alone, with nothing to report', () => {
    expect(chooseVoice('system', melo, true, ready)).toMatchObject({ voice: SYSTEM_VOICE, unavailable: null })
    expect(chooseVoice('auto', melo, true, { state: 'unavailable', reason: 'offline' })).toMatchObject({
      unavailable: null,
    })
  })
})

describe('nativeVoice for the cloud voice', () => {
  it('carries the link and an offline fallback, never an AI key', () => {
    const melo = resolveVoice('melo', new Set([MELO]), true)
    const v = nativeVoice(CLOUD_VOICE, link, melo)
    expect(v).toMatchObject({ engine: 'cloud', server: link.server, token: 'tok', tag: link.tag })
    expect(v.engine === 'cloud' && v.fallback).toMatchObject({ engine: 'sherpa', pack: MELO })
    expect(JSON.stringify(v)).not.toMatch(/apiKey|sk-/)
  })

  it('is its fallback without a link (the server cannot read)', () => {
    expect(nativeVoice(CLOUD_VOICE, null)).toEqual({ engine: 'system' })
    expect(nativeVoice(CLOUD_VOICE, link, CLOUD_VOICE)).toMatchObject({ fallback: { engine: 'system' } })
  })
})

describe('reasons', () => {
  it('maps the native player and server reasons', () => {
    expect(cloudReason('offline')).toBe('offline')
    expect(cloudReason('not_configured')).toBe('notConfigured')
    expect(cloudReason('quota')).toBe('quota')
    expect(cloudReason('something new')).toBe('unknown')
    expect(cloudReason(undefined)).toBe('unknown')
  })

  it('takes the cloud voice off the list only when the server is gone', () => {
    expect(cloudGone('offline')).toBe(true)
    expect(cloudGone('auth')).toBe(true)
    expect(cloudGone('notConfigured')).toBe(true)
    expect(cloudGone('decode')).toBe(false)
    expect(cloudGone('rate')).toBe(false)
  })
})
