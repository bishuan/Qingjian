import { describe, expect, it } from 'vitest'
import { planSync, progressWinner, type LocalRow } from './plan'

const l = (id: string, updatedAt: number, syncedAt = 0, deletedAt: number | null = null): LocalRow => ({
  id,
  updatedAt,
  syncedAt,
  deletedAt,
})
const ids = (xs: { id: string }[]) => xs.map((x) => x.id).sort()

describe('planSync (last writer wins)', () => {
  it('pushes new and newer rows, pulls newer and unknown remote rows', () => {
    const p = planSync(
      [l('new', 5), l('mine', 20, 10), l('theirs', 10, 10), l('same', 7, 7)],
      [
        { id: 'mine', updatedAt: 10 },
        { id: 'theirs', updatedAt: 30 },
        { id: 'same', updatedAt: 7 },
        { id: 'remote', updatedAt: 1 },
      ],
    )
    expect(ids(p.push)).toEqual(['mine', 'new'])
    expect(ids(p.pull)).toEqual(['remote', 'theirs'])
    expect(ids(p.same)).toEqual(['same'])
  })
  it('sends deletes, and lets a later edit on the server win over a delete here', () => {
    const p = planSync(
      [l('gone', 20, 10, 20), l('revived', 20, 10, 20), l('never', 3, 0, 3)],
      [
        { id: 'gone', updatedAt: 10 },
        { id: 'revived', updatedAt: 25 },
      ],
    )
    expect(ids(p.remove)).toEqual(['gone'])
    expect(ids(p.pull)).toEqual(['revived'])
    expect(ids(p.purge)).toEqual(['never'])
  })
  it('drops rows the server deleted, unless they changed here since', () => {
    const p = planSync([l('deletedThere', 10, 10), l('editedHere', 15, 10)], [])
    expect(ids(p.dropLocal)).toEqual(['deletedThere'])
    expect(ids(p.push)).toEqual(['editedHere'])
  })
  it('picks the newer reading position', () => {
    expect(progressWinner({ updatedAt: 2 }, { updatedAt: 1 })).toBe('push')
    expect(progressWinner(null, { updatedAt: 1 })).toBe('pull')
    expect(progressWinner({ updatedAt: 1 }, { updatedAt: 1 })).toBeNull()
    expect(progressWinner(null, null)).toBeNull()
  })
})
