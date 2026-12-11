import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MIRROR,
  PACKS,
  PACK_VOICES,
  SYSTEM_VOICE,
  availableVoices,
  megabytes,
  nativeVoice,
  normalizeMirror,
  packById,
  packSpec,
  packUrl,
  resolveVoice,
} from './catalog'

const melo = packById('vits-melo-tts-zh_en')!
const kokoro = packById('kokoro-int8-multi-lang-v1_1')!
const aishell = packById('vits-icefall-zh-aishell3')!

describe('voice packs', () => {
  it('lists the three packs with their licences and checksums', () => {
    expect(PACKS.map((p) => [p.id, p.license])).toEqual([
      ['vits-melo-tts-zh_en', 'MIT'],
      ['kokoro-int8-multi-lang-v1_1', 'Apache-2.0'],
      ['vits-icefall-zh-aishell3', 'Apache-2.0'],
    ])
    for (const p of PACKS) {
      expect(p.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(p.file).toBe(`${p.id}.tar.bz2`)
      expect(p.bytes).toBeGreaterThan(0)
    }
    expect(PACKS.filter((p) => p.recommended).map((p) => p.id)).toEqual(['vits-melo-tts-zh_en'])
  })

  it('every pack voice belongs to a pack', () => {
    for (const v of PACK_VOICES) expect(packById(v.pack!)).toBeDefined()
    expect(new Set(PACK_VOICES.map((v) => v.id)).size).toBe(PACK_VOICES.length)
  })
})

describe('voices', () => {
  const none = new Set<string>()
  const some = new Set([aishell.id, kokoro.id])

  it('only the system voice without packs or without the engine', () => {
    expect(availableVoices(none, true)).toEqual([SYSTEM_VOICE])
    expect(availableVoices(some, false)).toEqual([SYSTEM_VOICE])
  })

  it('the voices of installed packs after the system voice', () => {
    expect(availableVoices(some, true).map((v) => v.id)).toEqual([
      'system',
      'kokoro-gentle',
      'kokoro-calm',
      'aishell3-female',
      'aishell3-male',
    ])
  })

  it('resolves auto to the first installed pack voice, recommended pack first', () => {
    expect(resolveVoice('auto', none, true)).toBe(SYSTEM_VOICE)
    expect(resolveVoice('auto', some, true).id).toBe('kokoro-gentle')
    expect(resolveVoice('auto', new Set([aishell.id, melo.id]), true).id).toBe('melo')
    expect(resolveVoice('auto', some, false)).toBe(SYSTEM_VOICE)
  })

  it('keeps a chosen voice that can read, falls back when its pack is gone', () => {
    expect(resolveVoice('aishell3-male', some, true).id).toBe('aishell3-male')
    expect(resolveVoice('system', some, true)).toBe(SYSTEM_VOICE)
    expect(resolveVoice('melo', some, true).id).toBe('kokoro-gentle')
    expect(resolveVoice('melo', none, true)).toBe(SYSTEM_VOICE)
  })

  it('native voices carry the pack model and speaker', () => {
    expect(nativeVoice(SYSTEM_VOICE)).toEqual({ engine: 'system' })
    const calm = PACK_VOICES.find((v) => v.id === 'kokoro-calm')!
    expect(nativeVoice(calm)).toEqual({ engine: 'sherpa', pack: kokoro.id, sid: 63, ...kokoro.model })
    expect(nativeVoice({ id: 'x', label: 'x', pack: 'missing' })).toEqual({ engine: 'system' })
  })
})

describe('mirror', () => {
  it('empty means the upstream release', () => {
    expect(normalizeMirror('')).toBe('')
    expect(normalizeMirror('   ')).toBe('')
    expect(packUrl(melo, '')).toBe(`${DEFAULT_MIRROR}vits-melo-tts-zh_en.tar.bz2`)
    expect(DEFAULT_MIRROR).toBe('https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/')
  })

  it('folds full-width input from Chinese IMEs to ASCII', () => {
    expect(normalizeMirror('ｈｔｔｐｓ：／／ｍｉｒｒｏｒ。ｅｘａｍｐｌｅ。ｃｏｍ／ｔｔｓ')).toBe(
      'https://mirror.example.com/tts/',
    )
    expect(normalizeMirror('https://mirror｡example.com/tts/')).toBe('https://mirror.example.com/tts/')
    expect(normalizeMirror(' https://mirror.example.com /tts ')).toBe('https://mirror.example.com/tts/')
  })

  it('adds https and a trailing slash, drops query and fragment', () => {
    expect(normalizeMirror('mirror.example.com')).toBe('https://mirror.example.com/')
    expect(normalizeMirror('http://10.0.0.2:8080/tts//')).toBe('http://10.0.0.2:8080/tts/')
    expect(normalizeMirror('https://m.example.com/tts?x=1#y')).toBe('https://m.example.com/tts/')
  })

  it('keeps a {file} template as is', () => {
    const t = 'https://ghproxy.example.com/https://github.com/x/releases/download/tts-models/{file}?dl=1'
    expect(normalizeMirror(t)).toBe(t)
    expect(packUrl(aishell, t)).toBe(
      'https://ghproxy.example.com/https://github.com/x/releases/download/tts-models/vits-icefall-zh-aishell3.tar.bz2?dl=1',
    )
  })

  it('refuses what is not a web address', () => {
    expect(normalizeMirror('ftp://example.com/')).toBeNull()
    expect(normalizeMirror('https://')).toBeNull()
    expect(normalizeMirror('file:///sdcard/')).toBeNull()
  })

  it('a refused mirror falls back to upstream', () => {
    expect(packUrl(melo, 'https://')).toBe(`${DEFAULT_MIRROR}${melo.file}`)
  })

  it('pack specs for the downloader', () => {
    expect(packSpec(kokoro, 'mirror.example.com/a')).toEqual({
      id: kokoro.id,
      url: 'https://mirror.example.com/a/kokoro-int8-multi-lang-v1_1.tar.bz2',
      sha256: kokoro.sha256,
      size: kokoro.bytes,
      skip: kokoro.skip,
    })
  })
})

describe('megabytes', () => {
  it('decimal megabytes as the release lists them', () => {
    expect(megabytes(melo.bytes)).toBe('167 MB')
    expect(megabytes(aishell.bytes)).toBe('31.6 MB')
    expect(megabytes(kokoro.bytes)).toBe('147 MB')
  })
})
