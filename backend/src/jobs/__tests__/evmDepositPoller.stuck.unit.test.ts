import { beforeEach, describe, expect, it, vi } from 'vitest'

/** On 2 Jan 2027 the BSC cursor sat 31 million blocks back, where no free node has logs, and never moved. */
const m = vi.hoisted(() => ({
  store: new Map<string, string>(), head: vi.fn(), getLogs: vi.fn(), balance: vi.fn(), process: vi.fn(), notify: vi.fn(), deposits: vi.fn(),
  env: { ALCHEMY_API_KEY: undefined as string | undefined, MAX_LOG_SCAN_BLOCKS: 500 },
}))
vi.mock('../../lib/redis', () => ({
  redis: {
    get: async (k: string) => m.store.get(k) ?? null,
    set: async (k: string, v: string) => { m.store.set(k, v) },
    del: async (k: string) => { m.store.delete(k) },
    incr: async (k: string) => { const n = Number(m.store.get(k) ?? 0) + 1; m.store.set(k, String(n)); return n },
    expire: async () => 1,
  },
}))
vi.mock('../../lib/env', () => ({ env: m.env }))
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../../lib/evmRpc', () => ({ getBlockNumber: m.head, getLogs: m.getLogs, getErc20Balance: m.balance }))
vi.mock('../../lib/prisma', () => ({ db: { depositAddress: { findMany: async () => [{ address: ADDRESS }] }, deposit: { findMany: m.deposits } } }))
vi.mock('../../services/depositWatcher.service', () => ({ processDepositEvent: m.process }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: m.notify }))
vi.mock('../../services/chainRegistry.service', () => ({
  getAllChains: async () => [{ id: 'bsc', chainId: 56, family: 'EVM', tokens: [{ symbol: 'USDT', address: USDT, decimals: 18 }] }],
  getRpcUrl: () => undefined,
}))

import { runEvmDepositPoller } from '../evmDepositPoller.job'

const ADDRESS = '0x7BA39529cdA42B7A089d2b583d751289F59Cf41D'
const USDT = '0x55d398326f99059fF775485246999027B3197955'
const CURSOR = 'evm_deposit_poller_last_block:bsc'
const UNREADABLE = 'evm_deposit_poller_unreadable:bsc'
const HEAD = 142_934_870
const firstRange = () => Number((m.getLogs.mock.calls[0]![2] as { fromBlock: bigint }).fromBlock)

beforeEach(() => {
  vi.clearAllMocks()
  m.store.clear()
  m.env.ALCHEMY_API_KEY = undefined
  m.head.mockResolvedValue(BigInt(HEAD))
  m.getLogs.mockResolvedValue([])
  m.balance.mockResolvedValue(0n)
  m.deposits.mockResolvedValue([])
})

describe('evm deposit poller: unreadable history', () => {
  it('restarts near the head, reports money it finds, and credits nothing', async () => {
    m.store.set(CURSOR, '111337771')
    m.balance.mockResolvedValue(1_100_000_000_000_000_000n)
    await runEvmDepositPoller()
    expect(firstRange()).toBe(HEAD - 1000)
    expect(m.store.get(CURSOR)).toBe(String(HEAD))
    expect(m.process).not.toHaveBeenCalled()
    expect(m.notify).toHaveBeenCalledOnce()
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Uncredited deposits found on bsc', body: expect.stringContaining(`${ADDRESS} holds 1.1 USDT, recorded deposits 0`) }))
  })

  it('does not flag an address whose deposits are all recorded', async () => {
    m.store.set(CURSOR, '111337771')
    m.balance.mockResolvedValue(2_000_000_000_000_000_000n)
    m.deposits.mockResolvedValue([{ toAddress: ADDRESS.toLowerCase(), asset: USDT.toLowerCase(), amount: '2' }])
    await runEvmDepositPoller()
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Deposit scanner restarted on bsc' }))
  })

  it('catches up normally after a short outage, without skipping', async () => {
    m.store.set(CURSOR, String(HEAD - 20_000))
    await runEvmDepositPoller()
    expect(firstRange()).toBe(HEAD - 20_060)
    expect(m.notify).not.toHaveBeenCalled()
  })

  it('keeps the cursor and alerts after an hour when no node answers, then restarts', async () => {
    const at = String(HEAD - 10_000)
    m.store.set(CURSOR, at)
    m.getLogs.mockRejectedValue(new Error('Archive requests require a personal token'))
    for (let i = 0; i < 14; i++) await runEvmDepositPoller()
    expect(m.notify).not.toHaveBeenCalled()
    await runEvmDepositPoller()
    expect(m.notify).toHaveBeenCalledWith(expect.objectContaining({ repeatKey: 'evm-deposit-failing:bsc' }))
    expect(m.store.get(CURSOR)).toBe(at)
    m.getLogs.mockReset(); m.getLogs.mockResolvedValue([])
    await runEvmDepositPoller()
    expect(firstRange()).toBe(HEAD - 1000)
    expect(m.store.has(UNREADABLE)).toBe(false)
  })

  it('never skips blocks because our own side failed', async () => {
    m.store.set(CURSOR, String(HEAD - 10_000))
    m.getLogs.mockResolvedValue([{ address: USDT, topics: ['0x', '0x' + '1'.repeat(64), '0x' + '2'.repeat(64)], data: '0x1', transactionHash: '0xa', blockNumber: 1n }])
    m.process.mockRejectedValue(new Error('database down'))
    for (let i = 0; i < 20; i++) await runEvmDepositPoller()
    expect(m.store.get(CURSOR)).toBe(String(HEAD - 10_000))
    expect(m.store.has(UNREADABLE)).toBe(false)
  })

  it('reads Alchemy in the 10-block pages its free plan allows', async () => {
    m.env.ALCHEMY_API_KEY = 'k'
    m.env.MAX_LOG_SCAN_BLOCKS = 50
    m.store.set(CURSOR, String(HEAD))
    m.getLogs.mockImplementation(async (url: string, _c: string, p: { fromBlock: bigint; toBlock: bigint }) => {
      if (!url.includes('alchemy') || p.toBlock - p.fromBlock >= 10n) throw new Error('refused')
      return []
    })
    await runEvmDepositPoller()
    m.env.MAX_LOG_SCAN_BLOCKS = 500
    expect(m.getLogs.mock.calls.filter(([u]) => (u as string).includes('alchemy'))).toHaveLength(7) // 61 blocks
    expect(m.store.get(CURSOR)).toBe(String(HEAD))
  })
})
