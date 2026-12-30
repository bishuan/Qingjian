import { describe, expect, it } from 'vitest'
import {
  DEFAULT_MIRROR,
  PACKS,
  QINGJIAN_MIRROR,
  PACK_VOICES,
  SYSTEM_VOICE,
  availableVoices,
  downloadBytes,
  megabytes,
  mirrorList,
  nativeVoice,
  normalizeMirror,
  packById,
  packSpec,
  packUrl,
  resolveVoice,
  voiceById,
  voiceName,
} from './catalog'
import { readFileSync } from 'node:fs'

const melo = packById('vits-melo-tts-zh_en')!
const kokoro = packById('kokoro-int8-multi-lang-v1_1')!
const aishell = packById('vits-icefall-zh-aishell3')!
const matcha = packById('matcha-icefall-zh-baker')!

describe('voice packs', () => {
  it('lists the packs with their licences and checksums', () => {
    expect(PACKS.map((p) => [p.id, p.license])).toEqual([
      ['matcha-icefall-zh-baker', 'Apache-2.0 · 数据集仅限非商业使用'],
      ['vits-melo-tts-zh_en', 'MIT'],
      ['kokoro-int8-multi-lang-v1_1', 'Apache-2.0'],
      ['vits-piper-zh_CN-xiao_ya-medium-int8', 'MIT · 数据集仅限非商业使用'],
      ['vits-piper-zh_CN-chaowen-medium-int8', 'MIT · 数据集 CC0'],
      ['vits-icefall-zh-aishell3', 'Apache-2.0'],
    ])
    expect(new Set(PACKS.map((p) => p.tier)).size).toBe(PACKS.length)
    for (const p of PACKS) {
      expect(p.sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(p.file).toBe(`${p.id}.tar.bz2`)
      expect(p.bytes).toBeGreaterThan(0)
    }
    expect(PACKS.filter((p) => p.recommended).map((p) => p.id)).toEqual(['matcha-icefall-zh-baker'])
  })

  it('pins the checksums upstream repacked on 2026-12-22 and 12-26', () => {
    expect([melo.bytes, melo.sha256.slice(0, 8)]).toEqual([167218472, '82653076'])
    expect([kokoro.bytes, kokoro.sha256.slice(0, 8)]).toEqual([147082503, '6ea79a9e'])
  })

  it('the Matcha voice brings its vocoder along', () => {
    expect(matcha.model).toMatchObject({ kind: 'matcha', vocoder: 'vocos-22khz-univ.onnx' })
    expect(matcha.extras?.map((x) => `${x.folder}/${x.name}`)).toEqual([
      'vocoder-models/vocos-22khz-univ.onnx',
    ])
    expect(downloadBytes(matcha)).toBe(75452562 + 53884024)
    expect(downloadBytes(melo)).toBe(melo.bytes)
  })

  it('tts-mirror.txt lists exactly the files of the catalog', () => {
    const listed = readFileSync(new URL('../../../tts-mirror.txt', import.meta.url), 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
    expect(listed).toEqual(mirrorList())
  })

  it('every pack voice belongs to a pack', () => {
    for (const v of PACK_VOICES) expect(packById(v.pack!)).toBeDefined()
    expect(new Set(PACK_VOICES.map((v) => v.id)).size).toBe(PACK_VOICES.length)
  })

  it('Kokoro offers 8 female and 6 male Chinese voices, keeping the old ids', () => {
    const k = PACK_VOICES.filter((v) => v.pack === kokoro.id)
    expect(k.filter((v) => v.sid! >= 3 && v.sid! <= 57)).toHaveLength(8)
    expect(k.filter((v) => v.sid! >= 58 && v.sid! <= 102)).toHaveLength(6)
    expect(voiceById('kokoro-gentle')?.sid).toBe(3)
    expect(voiceById('kokoro-calm')?.sid).toBe(63)
    const t = ((key: string, o?: { n?: number }) => (o?.n ? `${key}#${o.n}` : key)) as never
    expect(voiceName(t, voiceById('kokoro-f16')!)).toBe('tts.voices.kokoroFemale#3')
    expect(voiceName(t, SYSTEM_VOICE)).toBe('tts.voices.system')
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
    expect(availableVoices(new Set([aishell.id, matcha.id]), true).map((v) => v.id)).toEqual([
      'system',
      'matcha-baker',
      'aishell3-female',
      'aishell3-male',
    ])
    expect(availableVoices(some, true).filter((v) => v.pack === kokoro.id)).toHaveLength(14)
  })

  it('resolves auto to the first installed pack voice, recommended pack first', () => {
    expect(resolveVoice('auto', none, true)).toBe(SYSTEM_VOICE)
    expect(resolveVoice('auto', some, true).id).toBe('kokoro-gentle')
    expect(resolveVoice('auto', new Set([aishell.id, melo.id]), true).id).toBe('melo')
    expect(resolveVoice('auto', new Set([melo.id, matcha.id]), true).id).toBe('matcha-baker')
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
    expect(nativeVoice(voiceById('matcha-baker')!)).toMatchObject({
      engine: 'sherpa',
      kind: 'matcha',
      model: 'model-steps-3.onnx',
      vocoder: 'vocos-22khz-univ.onnx',
    })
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

  it('pack specs for the downloader: a mirror set in settings alone', () => {
    expect(packSpec(kokoro, 'mirror.example.com/a')).toEqual({
      id: kokoro.id,
      urls: ['https://mirror.example.com/a/kokoro-int8-multi-lang-v1_1.tar.bz2'],
      sha256: kokoro.sha256,
      size: kokoro.bytes,
      skip: kokoro.skip,
    })
  })

  it('by default Qingjian’s copy first, then upstream (the vocoder from its own release)', () => {
    expect(QINGJIAN_MIRROR).toBe('https://github.com/bishuan/Qingjian/releases/download/tts-models/')
    const spec = packSpec(matcha, '')
    expect(spec.urls).toEqual([
      `${QINGJIAN_MIRROR}matcha-icefall-zh-baker.tar.bz2`,
      `${DEFAULT_MIRROR}matcha-icefall-zh-baker.tar.bz2`,
    ])
    expect(spec.extras).toEqual([
      {
        name: 'vocos-22khz-univ.onnx',
        urls: [
          `${QINGJIAN_MIRROR}vocos-22khz-univ.onnx`,
          'https://github.com/k2-fsa/sherpa-onnx/releases/download/vocoder-models/vocos-22khz-univ.onnx',
        ],
        sha256: '0574a135aa1db2de6e181050db2ec528496cacd4a4701fc5d7faf9f9804c0081',
        size: 53884024,
      },
    ])
  })
})

describe('megabytes', () => {
  it('decimal megabytes as the release lists them', () => {
    expect(megabytes(melo.bytes)).toBe('167 MB')
    expect(megabytes(aishell.bytes)).toBe('31.6 MB')
    expect(megabytes(kokoro.bytes)).toBe('147 MB')
    expect(megabytes(downloadBytes(matcha))).toBe('129 MB')
  })
})
