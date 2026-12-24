import { describe, it, expect, vi, beforeEach } from 'vitest'

const store = new Map<string, string>()
vi.mock('../../lib/redis', () => ({ redis: {
  get: vi.fn(async (k: string) => store.get(k) ?? null),
  set: vi.fn(async (k: string, v: string, ...o: unknown[]) => { if (o.includes('NX') && store.has(k)) return null; store.set(k, v); return 'OK' }),
} }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn() } }))
import { getDisplayRates, pickRates } from '../displayRates.service'

const good = { PKR: 276.6, INR: 92.9, BDT: 125.1, NGN: 1398.9, IDR: 18433, EUR: 0.9 }
const fetchMock = vi.fn()
beforeEach(() => { store.clear(); fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock) })
const ok = (rates: unknown) => ({ ok: true, status: 200, json: async () => ({ result: 'success', rates }) })

describe('display rates', () => {
  it('keeps only the five currencies and drops broken values', () => {
    expect(Object.keys(pickRates(good))).toEqual(['PKR', 'INR', 'BDT', 'NGN', 'IDR'])
    expect(pickRates({ ...good, NGN: 1, INR: '92' })).not.toHaveProperty('NGN')
    expect(pickRates({ INR: '92' })).toEqual({})
  })
  it('fetches once, then serves the cache', async () => {
    fetchMock.mockResolvedValue(ok(good))
    expect((await getDisplayRates())?.rates.INR).toBe(92.9)
    await getDisplayRates()
    expect(fetchMock).toHaveBeenCalledOnce()
  })
  it('keeps the last good rates when the source fails, and backs off', async () => {
    store.set('display:fx', JSON.stringify({ rates: { INR: 90 }, updatedAt: new Date(Date.now() - 86_400_000).toISOString() }))
    fetchMock.mockRejectedValue(new Error('down'))
    expect((await getDisplayRates())?.rates.INR).toBe(90)
    expect((await getDisplayRates())?.rates.INR).toBe(90)
    expect(fetchMock).toHaveBeenCalledOnce()
  })
  it('returns null when it has never had a rate', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 500, json: async () => ({}) })
    expect(await getDisplayRates()).toBeNull()
  })
})
