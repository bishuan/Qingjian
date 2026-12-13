import { DEFAULT_THEME } from '@qingjian/reader'
import { describe, expect, it } from 'vitest'
import { mergePrefs } from './prefsSync'

describe('mergePrefs', () => {
  it('takes newer server values only, and only for synced keys', () => {
    const m = mergePrefs(
      DEFAULT_THEME,
      { 'reader.fontSize': 500 },
      {
        'reader.fontSize': { value: 24, updatedAt: 400 },
        'reader.theme': { value: 'night', updatedAt: 900 },
        'ai.apiKey': { value: 'sk-1', updatedAt: 900 },
      },
    )
    expect(m).toEqual({ reader: { ...DEFAULT_THEME, name: 'night' }, at: { 'reader.theme': 900 } })
  })
  it('ignores invalid values and answers null when nothing is newer', () => {
    expect(mergePrefs(DEFAULT_THEME, {}, { 'reader.theme': { value: 'pink', updatedAt: 9 } })).toBeNull()
    expect(
      mergePrefs(DEFAULT_THEME, { 'reader.font': 9 }, { 'reader.font': { value: 'kai', updatedAt: 9 } }),
    ).toBeNull()
  })
})
