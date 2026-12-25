import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/** Every published PKR price must use the listing rate (292), never the bank rate (276.54). */
const m = vi.hoisted(() => ({ store: new Map<string, string>(), cfg: new Map<string, string>(), ads: [] as unknown[] }))
vi.mock('../../lib/redis', () => ({
  redis: {
    get: async (k: string) => m.store.get(k) ?? null,
    set: async (k: string, v: string) => { m.store.set(k, v); return 'OK' },
    del: async (k: string) => { m.store.delete(k) },
    incr: async () => 1,
    expire: async () => 1,
  },
}))
vi.mock('../../lib/prisma', () => ({
  db: {
    ad: { findMany: async () => m.ads },
    gasChainConfig: { findMany: async () => [] },
    gasTokenConfig: { findMany: async () => [] },
    platformConfig: {
      findUnique: async () => null,
      upsert: async (a: { where: { key: string }; update: { value: string } }) => { m.cfg.set(a.where.key, a.update.value) },
    },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  },
}))
vi.mock('../../lib/env', () => ({ env: {} }))
vi.mock('../../lib/coingeckoApi', () => ({ coingeckoAuth: () => ({ baseUrl: 'https://api.coingecko.com/api/v3', base: 'https://api.coingecko.com/api/v3', headers: {} }) }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: vi.fn() }))

import { updateRates } from '../rateUpdater.job'

beforeEach(() => {
  m.store.clear(); m.cfg.clear()
  m.ads = [
    { userId: 'a', side: 'buy', price: '291.50' },
    { userId: 'b', side: 'buy', price: '291.50' },
    { userId: 'b', side: 'sell', price: '292.50' },
  ]
  // Every price source except CoinGecko fails; it prices BNB only.
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const body = String(url).includes('er-api') ? { result: 'success', rates: { PKR: 276.54 } }
      : String(url).includes('coingecko') ? { binancecoin: { usd: 500 }, tron: { usd: 0.3 }, bitcoin: { usd: 90000 }, ethereum: { usd: 3000 } } : null
    return { ok: body !== null, status: body ? 200 : 500, json: async () => body ?? {}, text: async () => '' }
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('updateRates', () => {
  it('publishes the listing rate everywhere and keeps the bank rate on its own key', async () => {
    m.store.set('rate:SOL', JSON.stringify({ rate: 27654, usdPrice: 100, updatedAt: 'x', source: 'old' }))
    await updateRates()
    expect(m.store.get('fx:USD_PKR')).toBe('276.54')
    expect(m.store.get('rate:USD_PKR')).toBe('292')
    expect(m.cfg.get('rate_USDT_PKR')).toBe('292.00')
    expect(JSON.parse(m.store.get('rate:USDT')!)).toMatchObject({ rate: 292, source: 'active_listings' })
    expect(JSON.parse(m.store.get('rate:BNB')!)).toMatchObject({ rate: 146000, usdPrice: 500 })
    // A coin with no new price this cycle still moves to the current PKR rate.
    expect(JSON.parse(m.store.get('rate:SOL')!)).toMatchObject({ rate: 29200, usdPrice: 100, updatedAt: 'x' })
  })
})
