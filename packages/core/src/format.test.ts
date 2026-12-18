import type { Book } from '@qingjian/api'
import { describe, expect, it } from 'vitest'
import {
  badgeOf,
  coverColors,
  dateTime,
  greetingKey,
  localDay,
  matchFilter,
  readerTitle,
  relativeTime,
  relativeTimeParts,
} from './format'

const book = (p: Partial<Book>): Book =>
  ({
    id: 'x',
    type: 'novel',
    format: 'epub',
    title: 't',
    authors: [],
    series: '',
    lang: '',
    direction: 'ltr',
    pageCount: 0,
    hasCover: false,
    addedAt: 0,
    ...p,
  }) as Book

describe('format helpers', () => {
  it('greets by hour', () => {
    expect(greetingKey(8)).toBe('morning')
    expect(greetingKey(12)).toBe('noon')
    expect(greetingKey(15)).toBe('afternoon')
    expect(greetingKey(23)).toBe('evening')
  })
  it('filters the shelf', () => {
    const reading = book({
      progress: { locator: 'x', percent: 0.4, chapter: '', finished: false, updatedAt: 1 },
    })
    const done = book({ progress: { locator: 'x', percent: 1, chapter: '', finished: true, updatedAt: 1 } })
    expect(matchFilter(reading, 'reading')).toBe(true)
    expect(matchFilter(done, 'reading')).toBe(false)
    expect(matchFilter(done, 'done')).toBe(true)
    expect(matchFilter(book({ type: 'comic' }), 'comic')).toBe(true)
    expect(matchFilter(book({ type: 'pro' }), 'novel')).toBe(false)
  })
  it('formats times like the DRD', () => {
    const now = new Date(2026, 11, 9, 15, 0).getTime()
    expect(relativeTime(now - 10_000, now)).toBe('刚刚')
    expect(relativeTime(new Date(2026, 11, 9, 9, 5).getTime(), now)).toBe('今天 09:05')
    expect(relativeTime(new Date(2026, 11, 8, 9, 5).getTime(), now)).toBe('昨天')
    expect(relativeTime(new Date(2026, 10, 3).getTime(), now)).toBe('11月3日')
    expect(relativeTimeParts(new Date(2026, 11, 9, 9, 5).getTime(), now)).toEqual({
      key: 'today',
      time: '09:05',
      month: 12,
      day: 9,
    })
    expect(localDay(new Date(2026, 0, 2))).toBe('2026-01-02')
    expect(dateTime(new Date(2026, 11, 8, 9, 5).getTime())).toBe('2026-12-08 09:05')
    expect(dateTime(0)).toBe('')
  })
  it('derives badges and stable cover colours', () => {
    expect(badgeOf(book({ type: 'pro' }))?.text).toBe('专业')
    expect(badgeOf(book({ type: 'comic', direction: 'rtl' }))?.text).toBe('日漫')
    expect(badgeOf(book({ type: 'comic', direction: 'ttb' }))?.text).toBe('条漫')
    expect(badgeOf(book({ type: 'novel' }))).toBeNull()
    expect(coverColors('呐喊')).toEqual(coverColors('呐喊'))
  })
})

describe('readerTitle', () => {
  it('joins title and chapter', () => {
    expect(readerTitle('呐喊', '孔乙己')).toBe('呐喊 · 孔乙己')
  })
  it('drops a chapter that repeats the title', () => {
    expect(readerTitle('背影', '背影')).toBe('背影')
    expect(readerTitle('背影', ' 背影 ')).toBe('背影')
  })
  it('handles missing parts', () => {
    expect(readerTitle(undefined, '第一章')).toBe('第一章')
    expect(readerTitle('呐喊', undefined)).toBe('呐喊')
    expect(readerTitle(undefined, undefined)).toBe('')
  })
})
