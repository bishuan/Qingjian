import { describe, expect, it } from 'vitest'
import { bookProgress, comicProgress, comicResumePage, readSeconds, shownPercent } from './progress'

const now = new Date(2026, 11, 10, 9, 30)

describe('progress mapping', () => {
  it('maps a reader location to the progress body', () => {
    expect(
      bookProgress(
        { cfi: 'epubcfi(/6/4!/4/2/1:0)', fraction: 0.4242, chapter: '故乡' },
        { deviceId: 'd', seconds: 12, now },
      ),
    ).toEqual({
      locator: 'epubcfi(/6/4!/4/2/1:0)',
      percent: 0.4242,
      chapter: '故乡',
      deviceId: 'd',
      readSeconds: 12,
      day: '2026-12-10',
      updatedAt: now.getTime(),
    })
  })
  it('skips locations without a CFI and clamps the fraction', () => {
    expect(bookProgress({ cfi: '', fraction: 0.5, chapter: '' }, { deviceId: 'd', seconds: 0 })).toBeNull()
    expect(
      bookProgress({ cfi: 'x', fraction: 1.2, chapter: '' }, { deviceId: 'd', seconds: 0, now })?.percent,
    ).toBe(1)
    expect(
      bookProgress({ cfi: 'x', fraction: NaN, chapter: '' }, { deviceId: 'd', seconds: 0, now })?.percent,
    ).toBe(0)
  })
  it('stores comic pages as the 0-based index and percent from the last page', () => {
    const b = comicProgress(9, 20, { deviceId: 'd', seconds: 3, chapter: '第7话', now })
    expect(b).toMatchObject({ locator: '9', chapter: '第7话', readSeconds: 3, day: '2026-12-10' })
    expect(b.percent).toBeCloseTo(9 / 19)
    expect(comicProgress(19, 20, { deviceId: 'd', seconds: 0, now }).percent).toBe(1)
    expect(comicProgress(0, 1, { deviceId: 'd', seconds: 0, now }).percent).toBe(1)
  })
  it('resumes comics from a saved locator', () => {
    expect(comicResumePage('7', 20)).toBe(7)
    expect(comicResumePage('20', 20)).toBe(0)
    expect(comicResumePage('-1', 20)).toBe(0)
    expect(comicResumePage('epubcfi(/6/2)', 20)).toBe(0)
    expect(comicResumePage(undefined, 20)).toBe(0)
    expect(comicResumePage('', 20)).toBe(0)
  })
  it('counts read time only while active, capped at 5 minutes', () => {
    expect(readSeconds(0, 12_400, true)).toBe(12)
    expect(readSeconds(0, 12_400, false)).toBe(0)
    expect(readSeconds(0, 3_600_000, true)).toBe(300)
    expect(readSeconds(5000, 1000, true)).toBe(0)
  })
  it('shows whole percents and 1% once started', () => {
    expect(shownPercent(0.456)).toBe(46)
    expect(shownPercent(0.001, true)).toBe(1)
    expect(shownPercent(0.001)).toBe(0)
    expect(shownPercent(undefined)).toBe(0)
  })
})
