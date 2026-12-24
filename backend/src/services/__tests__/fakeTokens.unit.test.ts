/** A token is what its contract says it is. Anyone can deploy one that calls itself "USDT" or "BNB". */
import { describe, expect, it, vi } from 'vitest'

const findUser = vi.hoisted(() => vi.fn(async () => ({ id: 'u1', userId: 'u1' })))
vi.mock('../../lib/env', () => ({ env: new Proxy({}, { get: () => undefined }) }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../lib/redis', () => ({ redis: {} }))
vi.mock('../../lib/prisma', () => ({ db: new Proxy({}, { get: () => new Proxy({}, { get: () => findUser }) }) }))
vi.mock('../../queues/definitions', () => ({ queues: {} }))

import { isRealUsdt } from '../../routes/webhook.routes'
import { lastPlausibleTrade } from '../markets.service'

const FAKE = '0x' + 'ab'.repeat(20)

describe('gas payments', () => {
  it('accepts only the real USDT contract of that network', () => {
    expect(isRealUsdt('0x55d398326f99059ff775485246999027b3197955', 'BEP20')).toBe(true)
    expect(isRealUsdt('0xdAC17F958D2ee523a2206206994597C13D831ec7', 'ERC20')).toBe(true)
    expect(isRealUsdt('0xdAC17F958D2ee523a2206206994597C13D831ec7', 'BEP20')).toBe(false)
    expect(isRealUsdt(FAKE, 'BEP20')).toBe(false)
    expect(isRealUsdt('', 'TRC20')).toBe(false)
  })
})

describe('lastPlausibleTrade', () => {
  const t = (price: number, at = String(price)) => ({ price, at })
  it('takes the newest trade but skips a mistyped price', () => {
    expect(lastPlausibleTrade([t(4), t(5)])?.price).toBe(5)
    expect(lastPlausibleTrade([t(4), t(5), t(500)])?.price).toBe(5)
    expect(lastPlausibleTrade([])).toBeNull()
  })
})
