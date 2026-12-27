import { beforeEach, expect, test, vi } from 'vitest'
import { recordWalletSample, walletBlocked } from '../walletSafety'

const cache = vi.hoisted(() => new Map<string, string>())
vi.mock('../../prisma', () => ({ db: {} }))
vi.mock('../../redis', () => ({ redis: {
  get: (key: string) => cache.get(key),
  mget: (...keys: string[]) => keys.map(k => cache.get(k)),
  del: (key: string) => cache.delete(key),
  set: (key: string, value: string, mode: string, seconds: number) => {
    expect([mode, seconds]).toEqual(['EX', 360])
    cache.set(key, value)
  },
} }))
beforeEach(() => { cache.clear() })

test('requires a fresh reading for the same wallet above the current threshold', async () => {
  const blocked = () => walletBlocked('ETH', 'wallet', 10)
  expect(await blocked()).toBe(true)
  await recordWalletSample('ETH', 'wallet', 11)
  expect(await blocked()).toBe(false)
  expect(await walletBlocked('ETH', 'other', 10)).toBe(true)
  expect(await walletBlocked('ETH', 'wallet', 11)).toBe(true)
  cache.set('gas_wallet_paused:ETH', '1')
  expect(await blocked()).toBe(true)
  cache.clear()
  expect(await blocked()).toBe(true)
})

test.each([null, NaN, Infinity, -1, 0, 10])('invalid or low sample %s closes orders', async usd => {
  await recordWalletSample('ETH', 'wallet', 12)
  await recordWalletSample('ETH', 'wallet', usd)
  expect(await walletBlocked('ETH', 'wallet', 10)).toBe(true)
})

test('no threshold respects the existing pause and wallet checks', async () => {
  expect(await walletBlocked('ETH', 'wallet', null)).toBe(false)
  expect(await walletBlocked('ETH', undefined, null)).toBe(true)
  cache.set('gas_wallet_paused:ETH', '1')
  expect(await walletBlocked('ETH', 'wallet', null)).toBe(true)
})
