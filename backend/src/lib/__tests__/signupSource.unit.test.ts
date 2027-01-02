import { describe, it, expect } from 'vitest'
import { cleanSignupSource, summarizeSources } from '../signupSource'

describe('cleanSignupSource', () => {
  it('keeps names and domains, lowercased', () => {
    expect(cleanSignupSource(' Google ')).toBe('google')
    expect(cleanSignupSource('coingecko.com')).toBe('coingecko.com')
  })
  it('falls back to direct for anything else', () => {
    for (const bad of [undefined, null, 5, {}, '', '<script>', 'a b', 'https://x.com/a', 'a'.repeat(61)]) expect(cleanSignupSource(bad)).toBe('direct')
  })
})

describe('summarizeSources', () => {
  const all = [{ source: 'google', count: 5 }, { source: 'telegram', count: 8 }, { source: 'direct', count: 6 }, { source: null, count: 10 }]
  const invited = [{ source: 'telegram', count: 3 }, { source: 'direct', count: 2 }, { source: null, count: 4 }]

  it('counts everyone once, and an invited user with no known app as a friend invite', () => {
    const s = summarizeSources(all, invited)
    expect(s.sources).toEqual([{ source: 'telegram', count: 8 }, { source: 'friend', count: 6 }, { source: 'google', count: 5 }])
    expect(s).toMatchObject({ total: 29, known: 19, direct: 4, notRecorded: 6, rest: 0 })
    expect(s.known + s.direct + s.notRecorded).toBe(s.total)
  })
  it('puts sources past the limit in rest', () => {
    expect(summarizeSources(all, [], 1)).toMatchObject({ sources: [{ source: 'telegram', count: 8 }], rest: 5, known: 13 })
  })
  it('handles no users', () => {
    expect(summarizeSources([], [])).toEqual({ total: 0, known: 0, sources: [], rest: 0, direct: 0, notRecorded: 0 })
  })
})
