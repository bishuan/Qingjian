import { describe, expect, it } from 'vitest'
import { movedPosition } from './groups'

describe('movedPosition', () => {
  const g = [{ position: 1 }, { position: 2 }, { position: 3 }]
  it('moves between the neighbours', () => {
    expect(movedPosition(g, 2, -1)).toBe(1.5)
    expect(movedPosition(g, 0, 1)).toBe(2.5)
  })
  it('moves past the ends', () => {
    expect(movedPosition(g, 1, -1)).toBe(0)
    expect(movedPosition(g, 1, 1)).toBe(4)
  })
  it('cannot move out of the list', () => {
    expect(movedPosition(g, 0, -1)).toBeNull()
    expect(movedPosition(g, 2, 1)).toBeNull()
  })
})
