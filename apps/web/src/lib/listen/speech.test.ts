import { describe, expect, it, vi } from 'vitest'
import {
  MAX_UTTERANCE,
  chunkText,
  langScore,
  pickVoice,
  sortVoices,
  waitForVoices,
  type VoiceLike,
} from './speech'

const voice = (name: string, lang: string, extra: Partial<VoiceLike> = {}): VoiceLike => ({
  voiceURI: `uri:${name}`,
  name,
  lang,
  localService: true,
  default: false,
  ...extra,
})

describe('chunkText', () => {
  it('keeps short text whole', () => {
    expect(chunkText('我从乡下跑到京城里。')).toEqual(['我从乡下跑到京城里。'])
    expect(chunkText('  ')).toEqual([])
  })
  it('cuts long text at sentence ends, then commas, at most max characters each', () => {
    const s = '一转眼已经六年了，其间耳闻目睹的所谓国家大事，算起来也很不少。但在我心里，都不留什么痕迹。'
    const pieces = chunkText(s, 20)
    expect(pieces.join('')).toBe(s)
    for (const p of pieces) expect(p.length).toBeLessThanOrEqual(20)
    expect(pieces[0]).toBe('一转眼已经六年了，')
  })
  it('cuts English at spaces and hard-cuts text without any break', () => {
    const en = 'It was the best of times it was the worst of times it was the age of wisdom'
    const pieces = chunkText(en, 30)
    expect(pieces.join(' ')).toBe(en)
    expect(pieces.every((p) => p.length <= 30)).toBe(true)
    const solid = '字'.repeat(200)
    expect(chunkText(solid).map((p) => p.length)).toEqual([MAX_UTTERANCE, MAX_UTTERANCE, 40])
  })
})

describe('voices', () => {
  const voices = [
    voice('Samantha', 'en-US', { default: true }),
    voice('Google 普通话（中国大陆）', 'zh-CN', { localService: false }),
    voice('Tingting', 'zh_CN'),
    voice('Meijia', 'zh-TW'),
  ]
  it('scores languages', () => {
    expect(langScore('zh-CN', 'zh')).toBe(3)
    expect(langScore('zh_CN', 'zh-CN')).toBe(3)
    expect(langScore('zh-TW', 'zh-CN')).toBe(2)
    expect(langScore('en-US', 'zh')).toBe(0)
  })
  it('sorts the book language first, local before network', () => {
    expect(sortVoices(voices, 'zh').map((v) => v.name)).toEqual([
      'Tingting',
      'Google 普通话（中国大陆）',
      'Meijia',
      'Samantha',
    ])
    expect(sortVoices(voices, 'en')[0]!.name).toBe('Samantha')
  })
  it('keeps the saved voice when it speaks the language', () => {
    expect(pickVoice(voices, 'zh', 'uri:Meijia')?.name).toBe('Meijia')
    expect(pickVoice(voices, 'zh', 'uri:Samantha')?.name).toBe('Tingting')
    expect(pickVoice(voices, 'zh', 'uri:gone')?.name).toBe('Tingting')
    expect(pickVoice(voices, 'ja')).toBeNull()
    expect(pickVoice([], 'zh')).toBeNull()
  })
  it('waits for the voice list', async () => {
    vi.useFakeTimers()
    let list: VoiceLike[] = []
    const fns = new Set<() => void>()
    const synth = {
      getVoices: () => list,
      addEventListener: (_: 'voiceschanged', fn: () => void) => fns.add(fn),
      removeEventListener: (_: 'voiceschanged', fn: () => void) => fns.delete(fn),
    }
    const p = waitForVoices(synth)
    list = voices
    fns.forEach((f) => f())
    await expect(p).resolves.toHaveLength(4)
    expect(fns.size).toBe(0)
    // A browser that never fires voiceschanged: an empty list after the wait.
    list = []
    const q = waitForVoices(synth, 1000)
    vi.advanceTimersByTime(1000)
    await expect(q).resolves.toEqual([])
    await expect(waitForVoices({ ...synth, getVoices: () => voices })).resolves.toHaveLength(4)
    vi.useRealTimers()
  })
})
