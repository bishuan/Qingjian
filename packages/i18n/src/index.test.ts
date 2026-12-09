import { describe, expect, it } from 'vitest'
import { en } from './en'
import { createI18n, detectLanguage } from './index'
import { zhCN } from './zh-CN'

const keys = (o: object, p = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) =>
    typeof v === 'object' ? keys(v as object, `${p}${k}.`) : [`${p}${k}`],
  )

describe('i18n', () => {
  it('has the same keys in every language', () => {
    expect(keys(en).sort()).toEqual(keys(zhCN).sort())
  })
  it('defaults to Chinese and interpolates', async () => {
    const i = await createI18n()
    expect(i.t('shelf.read', { percent: 46 })).toBe('已读 46%')
    expect(i.t('comic.modes.rtl')).toBe('日漫')
  })
  it('detects languages', () => {
    expect(detectLanguage(['en-US'])).toBe('en')
    expect(detectLanguage(['zh-TW', 'en'])).toBe('zh-CN')
    expect(detectLanguage(['fr'])).toBe('zh-CN')
  })
})
