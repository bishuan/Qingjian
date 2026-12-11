import { describe, expect, it } from 'vitest'
import { MAX_SENTENCE, markNames, segmentFractions, speakable, splitPoints, startIndex } from './tts'

describe('听书 sentences', () => {
  it('reads the mark names of a block, in order', () => {
    const ssml =
      '<speak xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="zh"><mark name="0"/>我从乡下跑到京城里。' +
      '<mark name="1"/>一转眼已经六年了。<emphasis><mark name="2"/>其间耳闻目睹。</emphasis></speak>'
    expect(markNames(ssml)).toEqual(['0', '1', '2'])
    expect(markNames('<speak/>')).toEqual([])
  })

  it('keeps only text with something to say', () => {
    expect(speakable('  我从乡下\n   跑到京城里。 ')).toBe('我从乡下 跑到京城里。')
    expect(speakable('* * *')).toBe('')
    expect(speakable('——')).toBe('')
    expect(speakable('1921')).toBe('1921')
    expect(speakable('Chapter One.')).toBe('Chapter One.')
  })

  it('splits long sentences after commas, short ones not at all', () => {
    expect(splitPoints('短句。')).toEqual([])
    const clause = '我的生活好像是一个在一道很长的走廊里慢慢地走着的人，' // 26 characters
    const long = clause.repeat(10)
    const points = splitPoints(long, 60)
    expect(points.length).toBeGreaterThan(2)
    let prev = 0
    for (const p of points) {
      expect(long[p - 1]).toBe('，')
      expect(p - prev).toBeLessThanOrEqual(60)
      prev = p
    }
    expect(long.length - prev).toBeLessThanOrEqual(60)
    // No punctuation at all: hard cuts at the limit.
    expect(splitPoints('字'.repeat(MAX_SENTENCE * 2 + 5))).toEqual([MAX_SENTENCE, MAX_SENTENCE * 2])
  })

  it('starts at the sentence holding the selection or the page start', () => {
    // A stand-in for epubcfi.js compare() over simple numeric positions:
    // sentences [10,18] [20,28] [30,38] [40,48].
    const cmp = (a: string, b: string) => Number(a) - Number(b)
    const starts = ['10', '20', '30', '40']
    const ends = ['18', '28', '38', '48']
    expect(startIndex(starts, ends, '25', cmp)).toBe(1) // inside the second
    expect(startIndex(starts, ends, '30', cmp)).toBe(2) // at its start
    expect(startIndex(starts, ends, '19', cmp)).toBe(1) // between: the next one
    expect(startIndex(starts, ends, '5', cmp)).toBe(0)
    expect(startIndex(starts, ends, '99', cmp)).toBe(3)
    expect(
      startIndex(starts, ends, 'x', () => {
        throw new Error('bad cfi')
      }),
    ).toBe(0)
  })

  it('places each sentence in the book', () => {
    // Three sections of 100, 0 (non-linear) and 300 characters; section 2 read.
    const f = segmentFractions([10, 20, 30], [100, 0, 300], 2)
    expect(f[0]).toBeCloseTo(100 / 400)
    expect(f[1]).toBeCloseTo((100 + (10 / 60) * 300) / 400)
    expect(f[2]).toBeCloseTo((100 + (30 / 60) * 300) / 400)
    expect(segmentFractions([1, 2], [0, 0], 0)).toEqual([0, 0])
  })
})
