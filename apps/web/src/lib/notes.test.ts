import { describe, expect, it } from 'vitest'
import { HIGHLIGHT_HEX, annotationInput, timeLabel } from './notes'

describe('notes helpers', () => {
  it('fills defaults and a fresh client id into a new annotation', () => {
    const a = annotationInput({ locator: 'epubcfi(/6/2!/4/2,/1:0,/1:3)', quote: '今天' })
    expect(a).toMatchObject({ kind: 'highlight', color: 'teal', quote: '今天' })
    expect(a.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/)
    expect(a.updatedAt).toBeGreaterThan(0)
    expect(annotationInput({ locator: 'x', id: 'mine', color: 'rose' })).toMatchObject({
      id: 'mine',
      color: 'rose',
    })
  })
  it('has a hex colour for every highlight colour', () => {
    expect(Object.keys(HIGHLIGHT_HEX).sort()).toEqual(['amber', 'blue', 'rose', 'teal'])
    for (const v of Object.values(HIGHLIGHT_HEX)) expect(v).toMatch(/^#[0-9A-F]{6}$/i)
  })
  it('labels times through i18n keys', () => {
    const t = ((k: string, o: { time: string }) => `${k}|${o.time}`) as never
    expect(timeLabel(Date.now() - 5_000, t)).toMatch(/^time\.justNow\|/)
  })
})
