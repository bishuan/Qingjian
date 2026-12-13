import { describe, expect, it } from 'vitest'
import { transferPercent } from './desktop'

describe('transferPercent', () => {
  it('is 0 while the size is unknown and never above 100', () => {
    expect(transferPercent({ done: 500, total: -1 })).toBe(0)
    expect(transferPercent({ done: 0, total: 0 })).toBe(0)
    expect(transferPercent({ done: 333, total: 1000 })).toBe(33)
    expect(transferPercent({ done: 1200, total: 1000 })).toBe(100)
  })
})
