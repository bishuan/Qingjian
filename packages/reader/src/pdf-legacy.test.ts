import { afterEach, describe, expect, it } from 'vitest'
import { needsLegacyPDFJS } from './pdf'

const P = Promise as unknown as { withResolvers?: unknown }
const M = Map.prototype as unknown as { getOrInsertComputed?: unknown }
const saved = { wr: P.withResolvers, gic: M.getOrInsertComputed }

afterEach(() => {
  P.withResolvers = saved.wr
  M.getOrInsertComputed = saved.gic
})

describe('needsLegacyPDFJS', () => {
  it('picks the modern build when both APIs exist', () => {
    P.withResolvers = () => ({})
    M.getOrInsertComputed = () => undefined
    expect(needsLegacyPDFJS()).toBe(false)
  })
  it('falls back without Promise.withResolvers (old Android WebView)', () => {
    P.withResolvers = undefined
    M.getOrInsertComputed = () => undefined
    expect(needsLegacyPDFJS()).toBe(true)
  })
  it('falls back without Map#getOrInsertComputed', () => {
    P.withResolvers = () => ({})
    M.getOrInsertComputed = undefined
    expect(needsLegacyPDFJS()).toBe(true)
  })
})
