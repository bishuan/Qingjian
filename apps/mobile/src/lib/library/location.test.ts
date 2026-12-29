import { describe, expect, it, vi } from 'vitest'

// location.ts only names these; the helpers tested here never touch the file system.
vi.mock('expo-file-system', () => ({ Directory: class {}, File: class {}, FileMode: {}, Paths: {} }))
vi.mock('./files', () => ({ BOOKS_DIR: 'books', isUri: (p: string) => /^[a-z]+:\/\//.test(p) }))

const { freeName, locationLabel, safeName } = await import('./location')

describe('import location', () => {
  it('names a picked folder by its last segment', () => {
    expect(locationLabel(null)).toBeNull()
    expect(
      locationLabel(
        'content://com.android.externalstorage.documents/tree/primary%3ABooks%2F%E9%9D%92%E7%AE%80',
      ),
    ).toBe('青简')
    expect(locationLabel('content://com.android.externalstorage.documents/tree/1A2B-3C4D%3A')).toBe(
      '1A2B-3C4D',
    )
  })
  it('keeps names safe for any file system', () => {
    expect(safeName('青鸾殇: 第1卷/上*')).toBe('青鸾殇 第1卷 上')
    expect(safeName('...隐藏')).toBe('隐藏')
    expect(safeName('  ')).toBe('未命名')
  })
  it('does not overwrite a file of the same name', () => {
    expect(freeName('a.epub', new Set())).toBe('a.epub')
    expect(freeName('a.epub', new Set(['a.epub', 'a (2).epub']))).toBe('a (3).epub')
    expect(freeName('第1话', new Set(['第1话']))).toBe('第1话 (2)')
  })
})
