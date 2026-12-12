/**
 * 听书 voices (PRD F-TT-03): the system voice, always there, and voices of
 * the built-in engine (sherpa-onnx), whose models come in voice packs
 * downloaded on demand from k2-fsa/sherpa-onnx's `tts-models` release (or a
 * mirror of it). Sizes, checksums and licences were checked against the
 * archives themselves (2026-12, docs/architecture.md §10). Optionally the
 * cloud voice of the sync server (cloud.ts), only while it can read.
 */
import type {
  NativeVoice,
  OfflineNativeVoice,
  PackSpec,
  SherpaNativeVoice,
} from '../../../modules/qingjian-tts'

export interface VoicePack {
  id: string
  /** Archive file name in the release. */
  file: string
  /** i18n key suffix: tts.packs.<tier> (标准 / 多音色 / 轻量). */
  tier: 'standard' | 'multi' | 'light'
  /** Download size in bytes. */
  bytes: number
  sha256: string
  /** On disk once unpacked (without the skipped files). */
  installedBytes: number
  license: string
  /** Where the model comes from (shown with the licence). */
  source: string
  /** Archive paths not unpacked: files the engine does not use. */
  skip: string[]
  model: Omit<SherpaNativeVoice, 'engine' | 'pack' | 'sid'>
  recommended?: boolean
}

export interface Voice {
  /** Stored in settings ('system' is the system voice). */
  id: string
  /** i18n key suffix: tts.voices.<id>. */
  label: string
  pack?: string
  sid?: number
  /** The sync server's cloud voice. */
  cloud?: boolean
}

export const PACKS: VoicePack[] = [
  {
    id: 'vits-melo-tts-zh_en',
    file: 'vits-melo-tts-zh_en.tar.bz2',
    tier: 'standard',
    bytes: 167006755,
    sha256: 'e58351ed7149f290a54534538badd4077cdbe6fddc964b24d0bee870415d1514',
    installedBytes: 177503426,
    license: 'MIT',
    source: 'MeloTTS (MyShell.ai)',
    // jieba dictionaries (dictDir is unused since sherpa-onnx 2.0) and a Git LFS pointer.
    skip: ['dict/', 'model.int8.onnx'],
    model: {
      kind: 'vits',
      model: 'model.onnx',
      tokens: 'tokens.txt',
      lexicon: 'lexicon.txt',
      ruleFsts: 'phone.fst,date.fst,number.fst',
    },
    recommended: true,
  },
  {
    id: 'kokoro-int8-multi-lang-v1_1',
    file: 'kokoro-int8-multi-lang-v1_1.tar.bz2',
    tier: 'multi',
    bytes: 147052523,
    sha256: '259c9c8bc906d6078e4e0570421885dabb68b539c2f970fcbb890a58eeaf3e9c',
    installedBytes: 176296499,
    license: 'Apache-2.0',
    source: 'Kokoro-82M v1.1-zh (hexgrad)',
    // espeak-ng data and dictionaries are unused since sherpa-onnx 2.0 (lexicons instead).
    skip: ['espeak-ng-data/', 'dict/', 'lexicon-gb-en.txt'],
    model: {
      kind: 'kokoro',
      model: 'model.int8.onnx',
      voices: 'voices.bin',
      tokens: 'tokens.txt',
      lexicon: 'lexicon-us-en.txt,lexicon-zh.txt',
      ruleFsts: 'phone-zh.fst,date-zh.fst,number-zh.fst',
    },
  },
  {
    id: 'vits-icefall-zh-aishell3',
    file: 'vits-icefall-zh-aishell3.tar.bz2',
    tier: 'light',
    bytes: 31559701,
    sha256: 'ab468db3a3308cdd861495e0db2f25d79418a0c00639f74944c7cdf5dd8c6ec1',
    installedBytes: 32762508,
    license: 'Apache-2.0',
    source: 'icefall VITS · AISHELL-3',
    // rule.far (181 MB unpacked) is optional text normalisation; the FSTs cover numbers and dates.
    skip: ['rule.far'],
    model: {
      kind: 'vits',
      model: 'model.onnx',
      tokens: 'tokens.txt',
      lexicon: 'lexicon.txt',
      ruleFsts: 'phone.fst,date.fst,number.fst,new_heteronym.fst',
    },
  },
]

export const SYSTEM_VOICE: Voice = { id: 'system', label: 'system' }

/** 云端音色（经同步服务器）: offered only while the sync server can read (cloud.ts). */
export const CLOUD_VOICE: Voice = { id: 'cloud', label: 'cloud', cloud: true }

/** Voices of the packs. Kokoro: zf_001 (female) and zm_014 (male, the lowest of its Chinese voices). */
export const PACK_VOICES: Voice[] = [
  { id: 'melo', label: 'melo', pack: 'vits-melo-tts-zh_en', sid: 0 },
  { id: 'kokoro-gentle', label: 'gentle', pack: 'kokoro-int8-multi-lang-v1_1', sid: 3 },
  { id: 'kokoro-calm', label: 'calm', pack: 'kokoro-int8-multi-lang-v1_1', sid: 63 },
  { id: 'aishell3-female', label: 'lightFemale', pack: 'vits-icefall-zh-aishell3', sid: 0 },
  { id: 'aishell3-male', label: 'lightMale', pack: 'vits-icefall-zh-aishell3', sid: 10 },
]

export const packById = (id: string): VoicePack | undefined => PACKS.find((p) => p.id === id)

/**
 * The voices that can read now: the system voice, then those of installed
 * packs, then the cloud voice when the sync server can read (`cloud`).
 */
export function availableVoices(installed: ReadonlySet<string>, engine: boolean, cloud = false): Voice[] {
  return [
    SYSTEM_VOICE,
    ...(engine ? PACK_VOICES.filter((v) => v.pack && installed.has(v.pack)) : []),
    ...(cloud ? [CLOUD_VOICE] : []),
  ]
}

/**
 * The voice to read with: the chosen one if it can read now; for 'auto' (the
 * default) the first installed pack voice, recommended pack first; the
 * system voice when no pack is installed (DRD §8). 'auto' never picks the
 * cloud voice, and a chosen cloud voice the server cannot serve now reads
 * offline like 'auto'.
 */
export function resolveVoice(
  choice: string,
  installed: ReadonlySet<string>,
  engine: boolean,
  cloud = false,
): Voice {
  const voices = availableVoices(installed, engine, cloud)
  const chosen = voices.find((v) => v.id === choice)
  if (chosen) return chosen
  return voices.find((v) => v.pack) ?? SYSTEM_VOICE
}

/** The offline voice the cloud voice falls back to: what 'auto' reads with. */
export const offlineVoice = (installed: ReadonlySet<string>, engine: boolean): Voice =>
  resolveVoice('auto', installed, engine)

/** Where the cloud voice reads: the sync server, its login, and its settings' version. */
export interface CloudLink {
  server: string
  token: string
  tag: string
}

function offlineNative(v: Voice): OfflineNativeVoice {
  const pack = v.pack ? packById(v.pack) : undefined
  if (!pack) return { engine: 'system' }
  return { engine: 'sherpa', pack: pack.id, sid: v.sid ?? 0, ...pack.model }
}

/**
 * What the native player needs for a voice. The cloud voice needs the link
 * to the sync server and the offline voice to fall back to; without a link
 * it is that offline voice.
 */
export function nativeVoice(v: Voice, link?: CloudLink | null, fallback: Voice = SYSTEM_VOICE): NativeVoice {
  if (!v.cloud) return offlineNative(v)
  const off = offlineNative(fallback.cloud ? SYSTEM_VOICE : fallback)
  if (!link) return off
  return { engine: 'cloud', server: link.server, token: link.token, tag: link.tag, fallback: off }
}

/** The upstream release (GitHub). */
export const DEFAULT_MIRROR = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/'

/**
 * A download address typed in settings, made usable: full-width forms from
 * Chinese IMEs folded to ASCII (ｈｔｔｐｓ：／／…, 。 → .), a missing
 * scheme taken as https. '' = the default; null = not a web address. It is
 * either a folder the archive names are appended to, or a template with
 * `{file}` where the name goes.
 */
export function normalizeMirror(input: string): string | null {
  let s = input.normalize('NFKC').replace(/[。｡]/g, '.').replace(/\s+/g, '').trim()
  if (!s) return ''
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`
  if (!/^https?:\/\/[^/?#]+/i.test(s)) return null
  if (s.includes('{file}')) return s
  return s.replace(/[?#].*$/, '').replace(/\/*$/, '/')
}

/** Where to download a pack from, given the mirror setting ('' = upstream). */
export function packUrl(pack: Pick<VoicePack, 'file'>, mirror: string): string {
  const base = normalizeMirror(mirror) || DEFAULT_MIRROR
  return base.includes('{file}') ? base.replace('{file}', pack.file) : `${base}${pack.file}`
}

/** What the native downloader needs. */
export function packSpec(pack: VoicePack, mirror: string): PackSpec {
  return { id: pack.id, url: packUrl(pack, mirror), sha256: pack.sha256, size: pack.bytes, skip: pack.skip }
}

/** Sizes as the release lists them: decimal megabytes (167 MB, 31.6 MB). */
export function megabytes(bytes: number): string {
  const mb = bytes / 1e6
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`
}
