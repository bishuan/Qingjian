import type { TTSBatch } from '@qingjian/reader'
import { describe, expect, it } from 'vitest'
import {
  LOW_WATER,
  SLEEP_CHOICES,
  SPEEDS,
  type Sentence,
  chapterEnd,
  chapterProgress,
  nextRequest,
  nextSpeed,
  sentencesOf,
  sleepDeadline,
  speedLabel,
  timeLeft,
} from './queue'

const batch = (section: number, after: number, n: number, done = false): TTSBatch => ({
  section,
  after,
  done,
  chapter: `第${section}章`,
  segments: Array.from({ length: n }, (_, i) => ({
    text: `句子${section}-${after + i}`,
    cfi: `epubcfi(/6/${section * 2}!/4/${after + i})`,
    fraction: section / 10 + (after + i) / 1000,
  })),
})

describe('sentencesOf', () => {
  it('numbers the sentences from the batch offset', () => {
    const s = sentencesOf(batch(3, 5, 2))
    expect(s).toEqual([
      { text: '句子3-5', cfi: 'epubcfi(/6/6!/4/5)', fraction: 0.305, section: 3, pos: 5, chapter: '第3章' },
      { text: '句子3-6', cfi: 'epubcfi(/6/6!/4/6)', fraction: 0.306, section: 3, pos: 6, chapter: '第3章' },
    ])
    expect(sentencesOf(batch(1, 0, 0))).toEqual([])
  })
})

describe('nextRequest', () => {
  const q = sentencesOf(batch(2, 0, 20))

  it('nothing for an empty queue or a finished book', () => {
    expect(nextRequest([], 0, false, false)).toBeNull()
    expect(nextRequest(q, 19, true, true)).toBeNull()
  })

  it('waits while enough sentences are left', () => {
    expect(nextRequest(q, 0, false, false)).toBeNull()
    expect(nextRequest(q, 19 - LOW_WATER, false, false)).toBeNull()
  })

  it('asks for the rest of the section, then the next section', () => {
    expect(nextRequest(q, 20 - LOW_WATER, false, false)).toEqual({ section: 2, after: 20 })
    expect(nextRequest(q, 20 - LOW_WATER, true, false)).toEqual({ section: 3, after: 0 })
  })
})

describe('chapterEnd (本章结束)', () => {
  const q = [...sentencesOf(batch(1, 4, 3, true)), ...sentencesOf(batch(2, 0, 2))]

  it('the last sentence of the section being read', () => {
    expect(chapterEnd(q, 0, false)).toBe(2)
    expect(chapterEnd(q, 2, false)).toBe(2)
  })

  it('unknown while the section is still being fetched', () => {
    expect(chapterEnd(q, 3, false)).toBe(-1)
    expect(chapterEnd(q, 3, true)).toBe(4)
  })

  it('-1 for no sentence', () => {
    expect(chapterEnd([], 0, true)).toBe(-1)
    expect(chapterEnd(q, 9, true)).toBe(-1)
  })
})

describe('sleep timer', () => {
  const now = 1_700_000_000_000

  it('offers off, minutes and the end of the chapter', () => {
    expect(SLEEP_CHOICES).toEqual(['off', 15, 30, 60, 'chapter'])
  })

  it('deadlines only for minute timers', () => {
    expect(sleepDeadline(15, now)).toBe(now + 15 * 60_000)
    expect(sleepDeadline(60, now)).toBe(now + 3_600_000)
    expect(sleepDeadline('off', now)).toBe(0)
    expect(sleepDeadline('chapter', now)).toBe(0)
  })

  it('shows the time left, never below zero', () => {
    const d = sleepDeadline(30, now)
    expect(timeLeft(d, now)).toBe('30:00')
    expect(timeLeft(d, now + 1)).toBe('30:00')
    expect(timeLeft(d, now + 25 * 60_000 - 5_000)).toBe('5:05')
    expect(timeLeft(d, d)).toBe('0:00')
    expect(timeLeft(d, d + 10_000)).toBe('0:00')
  })
})

describe('chapterProgress', () => {
  it('sentences heard over those known in the section', () => {
    const q: Sentence[] = [...sentencesOf(batch(1, 0, 4, true)), ...sentencesOf(batch(2, 0, 1))]
    expect(chapterProgress(q, 0)).toBe(0)
    expect(chapterProgress(q, 2)).toBe(0.5)
    expect(chapterProgress(q, 4)).toBe(0)
    expect(chapterProgress([], 0)).toBe(0)
  })
})

describe('speed', () => {
  it('cycles through the offered speeds', () => {
    expect(SPEEDS).toEqual([0.8, 1, 1.25, 1.5, 2])
    expect(nextSpeed(1)).toBe(1.25)
    expect(nextSpeed(2)).toBe(0.8)
    expect(nextSpeed(1.7)).toBe(0.8)
  })

  it('labels', () => {
    expect(speedLabel(1)).toBe('1.0×')
    expect(speedLabel(2)).toBe('2.0×')
    expect(speedLabel(1.25)).toBe('1.25×')
    expect(speedLabel(0.8)).toBe('0.8×')
  })
})
