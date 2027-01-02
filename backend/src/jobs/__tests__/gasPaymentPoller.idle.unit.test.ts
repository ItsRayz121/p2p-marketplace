import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/**
 * The payment poller must stay cheap when no order is waiting, without ever letting that saving
 * hide a payment: a waiting order always gets a fresh address and a real scan.
 */
const m = vi.hoisted(() => ({
  calls: [] as string[],
  groupBy: vi.fn(), count: vi.fn(), chainCfg: vi.fn(), platformCfg: vi.fn(),
  blockNumber: vi.fn(), getLogs: vi.fn(), match: vi.fn(), store: new Map<string, string>(),
}))

vi.mock('viem', async (orig) => ({
  ...(await orig<typeof import('viem')>()),
  createPublicClient: () => ({ getBlockNumber: m.blockNumber, getLogs: m.getLogs, readContract: async () => 0n }),
}))
vi.mock('../../lib/prisma', () => ({
  db: {
    gasFeeOrder: { groupBy: m.groupBy, count: m.count },
    gasChainConfig: { findFirst: m.chainCfg },
    platformConfig: { findUnique: m.platformCfg },
  },
}))
vi.mock('../../lib/redis', () => ({
  redis: {
    get: async (k: string) => m.store.get(k) ?? null,
    set: async (k: string, v: string) => { m.store.set(k, v) },
    expire: async () => 1,
  },
}))
vi.mock('../../lib/env', () => ({ env: { TRON_FULLNODE_URL: 'https://tron.test', APTOS_INDEXER_URL: 'https://aptos.test', APTOS_FULLNODE_URL: 'https://aptos.test' } }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../lib/gas/aptosWalletService', () => ({ getAptosHotWalletAddress: () => '0xapt' }))
vi.mock('../../lib/gas/gasWalletService', () => ({ getEvmHotWalletAddress: () => null }))
vi.mock('../../lib/gas/rpcFallback', () => ({ getExtraRpcUrls: () => [], orderByRpcHealth: (u: string[]) => u, markRpcFailure: vi.fn(), markRpcSuccess: vi.fn() }))
vi.mock('../../lib/gas/gas.matching', () => ({ matchAndDeliverGasPayment: m.match }))
vi.mock('../../lib/moralisClient', () => ({ getWalletErc20Transfers: async () => null }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: vi.fn() }))

import { runGasPaymentPoller, resetIdleAddressCache } from '../gasPaymentPoller.job'

const OLD = '0x1111111111111111111111111111111111111111'
const NEW = '0x2222222222222222222222222222222222222222'
const fetchMock = vi.fn()
const waiting = (network: string, n = 1) => m.groupBy.mockResolvedValue([{ paymentNetwork: network, _count: { _all: n } }])

beforeEach(() => {
  vi.clearAllMocks()
  resetIdleAddressCache()
  m.store.clear()
  m.calls.length = 0
  m.groupBy.mockResolvedValue([])
  m.count.mockImplementation(async () => { m.calls.push('count'); return 0 })
  m.blockNumber.mockImplementation(async () => { m.calls.push('block'); return 1000n })
  m.getLogs.mockResolvedValue([])
  m.chainCfg.mockResolvedValue(null)
  m.platformCfg.mockResolvedValue({ value: OLD })
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [] }) })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const lookups = () => m.chainCfg.mock.calls.length + m.platformCfg.mock.calls.length
const health = (n: string) => JSON.parse(m.store.get(`gas_poller_health:${n}`)!) as { ok: boolean; configured: boolean }

describe('gas payment poller: idle ticks', () => {
  it('settles into one grouped count plus the two EVM safety counts, and still reports every network healthy', async () => {
    await runGasPaymentPoller()
    vi.clearAllMocks()
    await runGasPaymentPoller()
    expect(m.groupBy).toHaveBeenCalledTimes(1)
    expect(m.count).toHaveBeenCalledTimes(2) // BEP20 + ERC20 only
    expect(lookups()).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
    for (const n of ['BEP20', 'ERC20', 'TRC20', 'APTOS']) expect(health(n)).toMatchObject({ ok: true, configured: true })
  })

  it('refreshes the idle address after 10 minutes and never caches "not configured"', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await runGasPaymentPoller()
    const first = lookups()
    vi.setSystemTime(Date.now() + 11 * 60_000)
    await runGasPaymentPoller()
    expect(lookups()).toBe(first * 2)

    resetIdleAddressCache()
    m.platformCfg.mockResolvedValue(null)
    await runGasPaymentPoller()
    expect(health('TRC20')).toMatchObject({ ok: false, configured: false })
    m.platformCfg.mockResolvedValue({ value: OLD })
    await runGasPaymentPoller()
    expect(health('TRC20')).toMatchObject({ ok: true, configured: true })
  })
})

describe('gas payment poller: a waiting order is never missed', () => {
  it('TRC20: ignores the cached address and scans the current one', async () => {
    await runGasPaymentPoller() // idle: caches OLD
    m.platformCfg.mockResolvedValue({ value: NEW })
    waiting('TRC20')
    const transfer = {
      transaction_id: 'tx1', block_timestamp: Date.now(), type: 'Transfer', to: NEW, value: '5000000',
      token_info: { address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', decimals: 18 },
    }
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [
      { ...transfer, to: OLD }, { ...transfer, to: undefined }, { ...transfer, type: 'Approval' },
      { ...transfer, token_info: undefined }, { ...transfer, token_info: { address: 'other' } },
      { ...transfer, value: '9'.repeat(400) }, transfer,
    ] }) })
    await runGasPaymentPoller()
    expect(String(fetchMock.mock.calls[0]![0])).toContain(NEW)
    expect(m.match).toHaveBeenCalledTimes(1)
    expect(m.match).toHaveBeenCalledWith(expect.objectContaining({ paymentNetwork: 'TRC20', txHash: 'tx1', incoming: 5, depositAddress: NEW }))
  })

  it('APTOS: scans when an order is waiting', async () => {
    waiting('APTOS')
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: { fungible_asset_activities: [] } }) })
    await runGasPaymentPoller()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0]![0])).toContain('aptos.test')
  })

  it('EVM: counts after reading the block, so the cursor cannot jump past a new order', async () => {
    await runGasPaymentPoller()
    expect(m.calls).toEqual(['block', 'count', 'block', 'count'])
  })

  it('EVM: an order created mid-tick is scanned on a fresh address although the tick began idle', async () => {
    await runGasPaymentPoller() // idle: caches OLD, cursor at the confirmed tip
    m.platformCfg.mockResolvedValue({ value: NEW })
    m.blockNumber.mockResolvedValue(1010n)
    m.count.mockResolvedValue(1) // grouped count still says 0
    await runGasPaymentPoller()
    expect(m.getLogs).toHaveBeenCalledTimes(2)
    for (const [arg] of m.getLogs.mock.calls) expect(arg.args.to).toBe(NEW)
    expect(m.getLogs.mock.calls[0]![0]).toMatchObject({ fromBlock: 998n, toBlock: 1007n })
  })

  it('BEP20: after a 20-minute outage, scans every missed block instead of skipping to the newest 500', async () => {
    m.store.set('gas_poller_last_block:BEP20', '100000')
    m.blockNumber.mockResolvedValue(102_700n) // 20 minutes at 0.45 s per block
    m.count.mockResolvedValue(1)
    await runGasPaymentPoller()
    const ranges = m.getLogs.mock.calls.map(([a]) => a as { address: string; fromBlock: bigint; toBlock: bigint })
      .filter((a) => a.address === '0x55d398326f99059fF775485246999027B3197955')
    expect(ranges[0]!.fromBlock).toBe(100_001n)
    expect(ranges.at(-1)!.toBlock).toBe(102_697n)
    ranges.forEach((r, i) => {
      expect(r.toBlock - r.fromBlock).toBeLessThan(500n)
      if (i > 0) expect(r.fromBlock).toBe(ranges[i - 1]!.toBlock + 1n)
    })
    expect(m.store.get('gas_poller_last_block:BEP20')).toBe('102697')
  })

  it('falls back to a count per network when the grouped count fails', async () => {
    m.groupBy.mockRejectedValue(new Error('db hiccup'))
    m.count.mockResolvedValue(1)
    await runGasPaymentPoller()
    expect(m.count).toHaveBeenCalledTimes(4)
    expect(fetchMock).toHaveBeenCalledTimes(2) // TRON and Aptos both scanned
    expect(new Set(m.getLogs.mock.calls.map(([c]) => c.address)).size).toBe(2) // both EVM networks scanned
  })

  it('asks the next endpoint before splitting a range, and splits only when none takes it', async () => {
    waiting('BEP20'); m.count.mockResolvedValue(1)
    m.blockNumber.mockResolvedValue(1000n)
    m.store.set('gas_poller_last_block:BEP20', '900')
    m.getLogs.mockRejectedValueOnce(new Error('you can make eth_getLogs requests with up to a 10 block range'))
    await runGasPaymentPoller()
    const bsc = () => m.getLogs.mock.calls.map(([a]) => a as { address: string; fromBlock: bigint; toBlock: bigint }).filter((a) => a.address.startsWith('0x55d3')).map((a) => `${a.fromBlock}-${a.toBlock}`)
    expect(bsc()).toEqual(['901-997', '901-997'])

    m.getLogs.mockReset()
    m.store.set('gas_poller_last_block:BEP20', '900')
    m.getLogs.mockImplementation(async (a: { fromBlock: bigint; toBlock: bigint }) => {
      if (a.toBlock - a.fromBlock >= 50n) throw new Error('eth_getLogs is limited to 0 - 50 blocks range')
      return []
    })
    await runGasPaymentPoller()
    expect(bsc().slice(-2)).toEqual(['901-949', '950-997'])
    expect(m.store.get('gas_poller_last_block:BEP20')).toBe('997')
  })
})
