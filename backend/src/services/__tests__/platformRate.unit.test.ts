import { describe, it, expect, vi, beforeEach } from 'vitest'

/** One platform USDT/PKR rate from live listings; the bank rate is only a check and last resort. */
const m = vi.hoisted(() => ({ store: new Map<string, string>(), findMany: vi.fn() }))
vi.mock('../../lib/redis', () => ({
  redis: {
    get: async (k: string) => m.store.get(k) ?? null,
    set: async (k: string, v: string) => { m.store.set(k, v); return 'OK' },
  },
}))
vi.mock('../../lib/prisma', () => ({ db: { ad: { findMany: m.findMany } } }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../platformFlags.service', () => ({ getStringConfig: async () => 'ref' }))

import { rateFromAds, publishPlatformUsdtRate, getPlatformUsdtRate, getUsdtPkr, type UsdtAd } from '../platformRate.service'

const ad = (userId: string, side: 'buy' | 'sell', price: number): UsdtAd => ({ userId, side, price })
const live = [ad('other', 'buy', 291.5), ad('ref', 'buy', 291.5), ad('ref', 'sell', 292.5)]

beforeEach(() => { m.store.clear(); m.findMany.mockReset() })

describe('rateFromAds', () => {
  it('averages the buy and sell medians (the listings live on 25 Dec 2026)', () => {
    expect(rateFromAds(live, 'ref', 276.54)).toEqual({ rate: 292, buyRate: 291.5, sellRate: 292.5, buySample: 2, sellSample: 1 })
  })
  it('uses the only side that has listings', () => {
    expect(rateFromAds([ad('a', 'buy', 291)], 'ref', 276.54)).toMatchObject({ rate: 291, sellRate: null })
  })
  it('ignores prices more than 5% from the reference trader, even when they are the majority', () => {
    const attack = ['x', 'y', 'z'].flatMap((u) => [ad(u, 'buy', 255), ad(u, 'sell', 255)])
    expect(rateFromAds([...attack, ...live], 'ref', 276.54)!.rate).toBe(292)
  })
  it('counts each trader once per side, newest ad first', () => {
    const spam = Array.from({ length: 10 }, () => ad('spam', 'sell', 300))
    expect(rateFromAds([...spam, ad('a', 'sell', 292), ...live], 'ref', 276.54)!.sellRate).toBe(292.5)
  })
  it('ignores a typo by the reference trader', () => {
    expect(rateFromAds([ad('ref', 'sell', 2925), ad('a', 'sell', 292)], 'ref', 276.54)!.rate).toBe(292)
  })
  it('works without a reference listing', () => {
    expect(rateFromAds([ad('a', 'buy', 291), ad('b', 'sell', 293), ad('c', 'sell', 330)], 'ref', 276.54)!.rate).toBe(292)
  })
  it('returns null when nothing is usable', () => {
    expect(rateFromAds([], 'ref', 276.54)).toBeNull()
    expect(rateFromAds([ad('a', 'buy', 5)], 'ref', null)).toBeNull()
  })
  it('keeps two lone ads that are far apart', () => {
    expect(rateFromAds([ad('a', 'buy', 260), ad('b', 'sell', 300)], 'ref', 276.54)!.rate).toBe(280)
  })
})

describe('publishing', () => {
  it('publishes the listing rate, not the bank rate, and readers get the same number', async () => {
    m.findMany.mockResolvedValue(live)
    expect(await publishPlatformUsdtRate(276.54)).toEqual({ rate: 292, source: 'active_listings', sampleSize: 3 })
    m.findMany.mockResolvedValue([])
    expect(await getUsdtPkr()).toBe(292)
  })
  it('keeps the last listed rate when all listings close, or the query fails', async () => {
    m.findMany.mockResolvedValue(live)
    await publishPlatformUsdtRate(276.54)
    m.findMany.mockResolvedValue([])
    expect(await publishPlatformUsdtRate(276.54)).toMatchObject({ rate: 292, source: 'last_known' })
    m.findMany.mockRejectedValue(new Error('db down'))
    expect(await publishPlatformUsdtRate(276.54)).toMatchObject({ rate: 292, source: 'last_known' })
  })
  it('uses the bank rate only when there has never been a listing', async () => {
    m.findMany.mockResolvedValue([])
    expect(await publishPlatformUsdtRate(276.54)).toEqual({ rate: 276.54, source: 'fx_spot', sampleSize: 0 })
  })
  it('works the rate out when nothing is published yet, and reports none when it cannot', async () => {
    m.findMany.mockResolvedValue(live)
    expect((await getPlatformUsdtRate())!.rate).toBe(292)
    m.store.clear(); m.findMany.mockResolvedValue([])
    expect(await getUsdtPkr()).toBe(0)
  })
})
