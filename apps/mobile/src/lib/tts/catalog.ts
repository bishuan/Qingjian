/**
 * 听书 voices (PRD F-TT-03): the system voice, always there, and voices of
 * the built-in engine (sherpa-onnx), whose models come in voice packs
 * downloaded on demand: from Qingjian's own copy of the archives (the
 * `tts-models` release of this repository, filled by .github/workflows/
 * tts-mirror.yml from tts-mirror.txt), else from k2-fsa/sherpa-onnx's
 * `tts-models` release, or from a mirror set in settings. Upstream sometimes
 * repacks an archive (2026-12-22 and 12-26: new checksums, failed
 * downloads), so the copy pins what was checked. Sizes, checksums and
 * licences were checked against the archives themselves (2026-12-30), and
 * each voice was synthesized once with these settings. Optionally the
 * cloud voice of the sync server (cloud.ts), only while it can read.
 */
import type { TFunction } from 'i18next'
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
  /** i18n key suffix: tts.packs.<tier> and tts.packDesc.<tier>, one per pack. */
  tier: 'narrator' | 'standard' | 'multi' | 'compactFemale' | 'compactMale' | 'light'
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
  /** Single files put next to the archive's (a Matcha vocoder), from upstream's `folder` release. */
  extras?: { name: string; folder: string; bytes: number; sha256: string }[]
  model: Omit<SherpaNativeVoice, 'engine' | 'pack' | 'sid'>
  recommended?: boolean
}

export interface Voice {
  /** Stored in settings ('system' is the system voice). */
  id: string
  /** i18n key suffix: tts.voices.<id> (with `n` for numbered voices). */
  label: string
  /** The number in a numbered voice's name (Kokoro 女声 3). */
  n?: number
  pack?: string
  sid?: number
  /** The sync server's cloud voice. */
  cloud?: boolean
}

export const PACKS: VoicePack[] = [
  {
    id: 'matcha-icefall-zh-baker',
    file: 'matcha-icefall-zh-baker.tar.bz2',
    tier: 'narrator',
    bytes: 75452562,
    sha256: '1ca24e187cdc5bbe2845dcc471ebbf469d49c462933cf665e8d3f0b0a7c13ea6',
    installedBytes: 77220544 + 53884024,
    license: 'Apache-2.0 · 数据集仅限非商业使用',
    source: 'Matcha-TTS (icefall) · 标贝 BZNSYP',
    skip: ['dict/'],
    // The vocoder is published on its own (vocoder-models release).
    extras: [
      {
        name: 'vocos-22khz-univ.onnx',
        folder: 'vocoder-models',
        bytes: 53884024,
        sha256: '0574a135aa1db2de6e181050db2ec528496cacd4a4701fc5d7faf9f9804c0081',
      },
    ],
    model: {
      kind: 'matcha',
      model: 'model-steps-3.onnx',
      vocoder: 'vocos-22khz-univ.onnx',
      tokens: 'tokens.txt',
      lexicon: 'lexicon.txt',
      ruleFsts: 'phone.fst,date.fst,number.fst',
    },
    recommended: true,
  },
  {
    id: 'vits-melo-tts-zh_en',
    file: 'vits-melo-tts-zh_en.tar.bz2',
    tier: 'standard',
    bytes: 167218472,
    sha256: '826530766943389dad1512371db97997f51676922039268178105d79b5db8217',
    installedBytes: 177503426,
    license: 'MIT',
    source: 'MeloTTS (MyShell.ai)',
    // jieba dictionaries (dictDir is unused since sherpa-onnx 2.0).
    skip: ['dict/'],
    model: {
      kind: 'vits',
      model: 'model.onnx',
      tokens: 'tokens.txt',
      lexicon: 'lexicon.txt',
      ruleFsts: 'phone.fst,date.fst,number.fst,new_heteronym.fst',
    },
  },
  {
    id: 'kokoro-int8-multi-lang-v1_1',
    file: 'kokoro-int8-multi-lang-v1_1.tar.bz2',
    tier: 'multi',
    bytes: 147082503,
    sha256: '6ea79a9e7384721688b715d0fd4075a057559ca98e82b17760ead993918c777c',
    installedBytes: 176356055,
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
    id: 'vits-piper-zh_CN-xiao_ya-medium-int8',
    file: 'vits-piper-zh_CN-xiao_ya-medium-int8.tar.bz2',
    tier: 'compactFemale',
    bytes: 14016124,
    sha256: 'eab027e194e70289233cf12308373611fa4e2e96ef2d97354ef433ab663d831f',
    installedBytes: 20933412,
    license: 'MIT · 数据集仅限非商业使用',
    source: 'Piper 小雅 · 标贝 BZNSYP',
    skip: [],
    model: {
      kind: 'vits',
      model: 'zh_CN-xiao_ya-medium.onnx',
      tokens: 'tokens.txt',
      lexicon: 'lexicon.txt',
      ruleFsts: 'phone.fst,date.fst,number.fst',
    },
  },
  {
    id: 'vits-piper-zh_CN-chaowen-medium-int8',
    file: 'vits-piper-zh_CN-chaowen-medium-int8.tar.bz2',
    tier: 'compactMale',
    bytes: 14011298,
    sha256: 'f5f7c8628427fbb259ea4b7ec1a9a822a0c04e3f267071f0abfa0610371d9e0c',
    installedBytes: 20933252,
    license: 'MIT · 数据集 CC0',
    source: 'Piper 超文 (OHF voice-datasets)',
    skip: [],
    model: {
      kind: 'vits',
      model: 'zh_CN-chaowen-medium.onnx',
      tokens: 'tokens.txt',
      lexicon: 'lexicon.txt',
      ruleFsts: 'phone.fst,date.fst,number.fst',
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

const KOKORO = 'kokoro-int8-multi-lang-v1_1'
/**
 * Kokoro v1.1-zh has 55 Chinese female (sid 3–57) and 45 male (58–102)
 * voices; these are spread over both ranges, to pick by ear (试听). The
 * first of each keeps its old id (zf_001, zm_014).
 */
const KOKORO_FEMALE = [3, 8, 16, 24, 33, 40, 47, 54]
const KOKORO_MALE = [63, 58, 70, 77, 84, 92]

/** Voices of the packs. */
export const PACK_VOICES: Voice[] = [
  { id: 'matcha-baker', label: 'baker', pack: 'matcha-icefall-zh-baker', sid: 0 },
  { id: 'melo', label: 'melo', pack: 'vits-melo-tts-zh_en', sid: 0 },
  ...KOKORO_FEMALE.map((sid, i): Voice =>
    i === 0
      ? { id: 'kokoro-gentle', label: 'gentle', pack: KOKORO, sid }
      : { id: `kokoro-f${sid}`, label: 'kokoroFemale', n: i + 1, pack: KOKORO, sid },
  ),
  ...KOKORO_MALE.map((sid, i): Voice =>
    i === 0
      ? { id: 'kokoro-calm', label: 'calm', pack: KOKORO, sid }
      : { id: `kokoro-m${sid}`, label: 'kokoroMale', n: i + 1, pack: KOKORO, sid },
  ),
  { id: 'piper-xiaoya', label: 'xiaoya', pack: 'vits-piper-zh_CN-xiao_ya-medium-int8', sid: 0 },
  { id: 'piper-chaowen', label: 'chaowen', pack: 'vits-piper-zh_CN-chaowen-medium-int8', sid: 0 },
  { id: 'aishell3-female', label: 'lightFemale', pack: 'vits-icefall-zh-aishell3', sid: 0 },
  { id: 'aishell3-male', label: 'lightMale', pack: 'vits-icefall-zh-aishell3', sid: 10 },
]

/** A voice's name for the UI (t is i18next's). */
export const voiceName = (t: TFunction, v: Pick<Voice, 'label' | 'n'>): string =>
  v.n === undefined ? t(`tts.voices.${v.label}`) : t(`tts.voices.${v.label}`, { n: v.n })

export const packById = (id: string): VoicePack | undefined => PACKS.find((p) => p.id === id)

/** Any voice by its id (pack voices, the system voice, the cloud voice). */
export const voiceById = (id: string): Voice | undefined =>
  id === SYSTEM_VOICE.id
    ? SYSTEM_VOICE
    : id === CLOUD_VOICE.id
      ? CLOUD_VOICE
      : PACK_VOICES.find((v) => v.id === id)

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

/** Qingjian's copy of the archives (filled by .github/workflows/tts-mirror.yml). */
export const QINGJIAN_MIRROR = 'https://github.com/bishuan/Qingjian/releases/download/tts-models/'
/** Upstream: k2-fsa/sherpa-onnx's releases (`tts-models`, `vocoder-models`). */
export const UPSTREAM = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/'
/** The upstream release of the archives (GitHub). */
export const DEFAULT_MIRROR = `${UPSTREAM}tts-models/`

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

const withFile = (base: string, file: string) =>
  base.includes('{file}') ? base.replace('{file}', file) : `${base}${file}`

/** Where to download a pack from, given the mirror setting ('' = upstream). */
export function packUrl(pack: Pick<VoicePack, 'file'>, mirror: string): string {
  return withFile(normalizeMirror(mirror) || DEFAULT_MIRROR, pack.file)
}

/**
 * The addresses to try for a file, in turn: the mirror set in settings
 * alone; otherwise Qingjian's copy, then upstream's `folder` release.
 */
export function fileUrls(file: string, mirror: string, folder = 'tts-models'): string[] {
  const set = normalizeMirror(mirror)
  if (set) return [withFile(set, file)]
  return [`${QINGJIAN_MIRROR}${file}`, `${UPSTREAM}${folder}/${file}`]
}

/** What the native downloader needs. */
export function packSpec(pack: VoicePack, mirror: string): PackSpec {
  return {
    id: pack.id,
    urls: fileUrls(pack.file, mirror),
    sha256: pack.sha256,
    size: pack.bytes,
    skip: pack.skip,
    ...(pack.extras?.length
      ? {
          extras: pack.extras.map((x) => ({
            name: x.name,
            urls: fileUrls(x.name, mirror, x.folder),
            sha256: x.sha256,
            size: x.bytes,
          })),
        }
      : {}),
  }
}

/** Everything a pack downloads, in bytes (its archive and extra files). */
export const downloadBytes = (pack: Pick<VoicePack, 'bytes' | 'extras'>): number =>
  pack.bytes + (pack.extras ?? []).reduce((n, x) => n + x.bytes, 0)

/** The files Qingjian's copy holds (`<upstream folder>/<file> <sha256>`), as tts-mirror.txt lists them. */
export const mirrorList = (): string[] =>
  PACKS.flatMap((p) => [
    `tts-models/${p.file} ${p.sha256}`,
    ...(p.extras ?? []).map((x) => `${x.folder}/${x.name} ${x.sha256}`),
  ])

/** Sizes as the release lists them: decimal megabytes (167 MB, 31.6 MB). */
export function megabytes(bytes: number): string {
  const mb = bytes / 1e6
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(1)} MB`
}
