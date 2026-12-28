import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * USD/PKR must never be silently wrong: an API error answer is a failure, the hardcoded
 * fallback is flagged (so it is never cached as real), and the source is called at most hourly.
 */
const m = vi.hoisted(() => ({
  store: new Map<string, string>(),
  env: { EXCHANGERATE_API_KEY: undefined as string | undefined },
  notif: vi.fn(),
}))

vi.mock('../../lib/redis', () => ({
  redis: {
    get: async (k: string) => m.store.get(k) ?? null,
    set: async (k: string, v: string, ...args: unknown[]) => {
      if (args.includes('NX') && m.store.has(k)) return null
      m.store.set(k, v)
      return 'OK'
    },
  },
}))
vi.mock('../../lib/env', () => ({ env: m.env }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../services/platformRate.service', () => ({ FX_USD_PKR_KEY: 'fx:USD_PKR' }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: m.notif }))

import { resolveUsdPkr, HARDCODED_USD_PKR } from '../usdPkrRate'

const fetchMock = vi.fn()
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })
const http = (status: number, body: unknown) => ({ ok: false, status, json: async () => body })

beforeEach(() => {
  m.store.clear()
  m.env.EXCHANGERATE_API_KEY = undefined
  m.notif.mockReset()
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('resolveUsdPkr', () => {
  it('uses the keyless endpoint when no key is set and marks the rate fresh', async () => {
    fetchMock.mockResolvedValue(ok({ result: 'success', rates: { PKR: 276.55 } }))
    const r = await resolveUsdPkr()
    expect(r).toEqual({ usdPkr: 276.55, usingHardcodedPkr: false, source: 'open.er-api' })
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://open.er-api.com/v6/latest/USD')
    expect(m.store.get('fx:USD_PKR')).toBe('276.55')
    expect(m.store.get('fx:USD_PKR:fresh')).toBe('1')
    expect(m.store.get('fx:USD_PKR:lastOk')).toBeTruthy()
  })

  it('uses the keyed API when a key is set', async () => {
    m.env.EXCHANGERATE_API_KEY = 'k123'
    fetchMock.mockResolvedValue(ok({ result: 'success', conversion_rates: { PKR: 277.1 } }))
    const r = await resolveUsdPkr()
    expect(r.source).toBe('exchangerate-api')
    expect(r.usdPkr).toBe(277.1)
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/v6/k123/latest/USD')
  })

  it('does not call the API again while the cached rate is fresh', async () => {
    m.store.set('fx:USD_PKR', '276.55')
    m.store.set('fx:USD_PKR:fresh', '1')
    const r = await resolveUsdPkr()
    expect(r).toEqual({ usdPkr: 276.55, usingHardcodedPkr: false, source: 'cache' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['403 invalid-key (the production bug)', http(403, { result: 'error', 'error-type': 'invalid-key' })],
    ['200 with result=error', ok({ result: 'error', 'error-type': 'quota-reached' })],
    ['200 without PKR', ok({ result: 'success', rates: { EUR: 0.9 } })],
    ['200 with absurd PKR', ok({ result: 'success', rates: { PKR: 2.76 } })],
  ])('treats %s as a failure: hardcoded, flagged, alerted', async (_n, res) => {
    fetchMock.mockResolvedValue(res)
    const r = await resolveUsdPkr()
    expect(r).toEqual({ usdPkr: HARDCODED_USD_PKR, usingHardcodedPkr: true, source: 'hardcoded' })
    expect(m.notif).toHaveBeenCalledTimes(1)
  })

  it('falls back to a recently confirmed cached rate without alerting, and backs off', async () => {
    m.store.set('fx:USD_PKR', '276.55')
    m.store.set('fx:USD_PKR:lastOk', new Date(Date.now() - 3600_000).toISOString())
    fetchMock.mockRejectedValue(new Error('network down'))
    const r = await resolveUsdPkr()
    expect(r).toEqual({ usdPkr: 276.55, usingHardcodedPkr: false, source: 'stale-cache' })
    expect(m.notif).not.toHaveBeenCalled()
    expect(m.store.get('fx:USD_PKR:fresh')).toBe('1') // 15-min backoff marker
  })

  it('alerts when the cached rate was never confirmed (e.g. the old cached 278.5)', async () => {
    m.store.set('fx:USD_PKR', '278.5')
    fetchMock.mockResolvedValue(http(403, { result: 'error', 'error-type': 'invalid-key' }))
    const r = await resolveUsdPkr()
    expect(r.source).toBe('stale-cache')
    expect(m.notif).toHaveBeenCalledTimes(1)
  })

  it('sends at most one alert per window', async () => {
    fetchMock.mockRejectedValue(new Error('down'))
    await resolveUsdPkr()
    await resolveUsdPkr()
    await resolveUsdPkr()
    expect(m.notif).toHaveBeenCalledTimes(1)
  })

  it('never leaks the API key into the error it logs', async () => {
    m.env.EXCHANGERATE_API_KEY = 'secret-key-xyz'
    fetchMock.mockResolvedValue(http(403, { result: 'error', 'error-type': 'invalid-key' }))
    await resolveUsdPkr()
    const body = String(m.notif.mock.calls[0]?.[0].body)
    expect(body).toContain('invalid-key')
    expect(body).not.toContain('secret-key-xyz')
  })
})
