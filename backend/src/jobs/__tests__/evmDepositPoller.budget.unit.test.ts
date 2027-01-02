import { beforeEach, describe, expect, it, vi } from 'vitest'

const { redis } = vi.hoisted(() => ({ redis: { incr: vi.fn(), expire: vi.fn(), get: vi.fn(), set: vi.fn() } }))
vi.mock('../../lib/redis', () => ({ redis }))
vi.mock('../../lib/env', () => ({ env: { ALCHEMY_API_KEY: undefined, MAX_LOG_SCAN_BLOCKS: 50 } }))
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../../lib/evmRpc', () => ({ getBlockNumber: vi.fn(), getLogs: vi.fn(), getErc20Balance: vi.fn() }))
vi.mock('../../lib/prisma', () => ({ db: {} }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: vi.fn() }))
vi.mock('../../services/depositWatcher.service', () => ({ processDepositEvent: vi.fn() }))
vi.mock('../../services/chainRegistry.service', () => ({ getAllChains: vi.fn(), getRpcUrl: vi.fn() }))

import { ALCHEMY_SCAN_CALLS_PER_DAY, claimAlchemyScanCall, EVM_DEPOSIT_POLL_INTERVAL_MS } from '../evmDepositPoller.job'

describe('evm deposit poller: Alchemy budget', () => {
  beforeEach(() => vi.clearAllMocks())

  it('keeps a full month at the cap well under the free allowance', () => {
    expect(ALCHEMY_SCAN_CALLS_PER_DAY * 60 * 31).toBeLessThan(10_000_000)
    expect(EVM_DEPOSIT_POLL_INTERVAL_MS).toBe(240_000)
  })

  it('counts per day and expires the counter', async () => {
    redis.incr.mockResolvedValue(1)
    expect(await claimAlchemyScanCall(new Date('2026-12-25T10:00:00Z'))).toBe(true)
    expect(redis.incr).toHaveBeenCalledWith('evm_deposit_poller_alchemy_calls:2026-12-25')
    expect(redis.expire).toHaveBeenCalledTimes(1)
  })

  it('allows the last call and refuses the next', async () => {
    redis.incr.mockResolvedValueOnce(ALCHEMY_SCAN_CALLS_PER_DAY).mockResolvedValueOnce(ALCHEMY_SCAN_CALLS_PER_DAY + 1)
    expect(await claimAlchemyScanCall()).toBe(true)
    expect(await claimAlchemyScanCall()).toBe(false)
  })

  it('refuses when the counter is unavailable', async () => {
    redis.incr.mockRejectedValue(new Error('redis down'))
    expect(await claimAlchemyScanCall()).toBe(false)
  })
})
