/**
 * Payment attribution must never credit:
 *  - a transfer older than the order (replaying an old transfer to our deposit address), or
 *  - a transfer from the platform's own / owner-listed wallets (a hot-wallet top-up), or
 *  - a submitted tx hash whose amount doesn't match the order.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const OWNER = '0x1111111111111111111111111111111111111111'
const HOT = '0x2222222222222222222222222222222222222222'
const CUSTOMER = '0x3333333333333333333333333333333333333333'
const DEPOSIT = HOT

const findFirst = vi.fn()
const findMany = vi.fn()
const updateMany = vi.fn()
const configRows: { key: string; value: string }[] = []

vi.mock('../../env', () => ({ env: new Proxy({}, { get: () => undefined }) }))
vi.mock('../../logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../redis', () => ({ redis: { lpush: vi.fn(), ltrim: vi.fn(), expire: vi.fn(), zadd: vi.fn(), zremrangebyrank: vi.fn(), sadd: vi.fn(), set: vi.fn(), get: vi.fn() } }))
vi.mock('../../prisma', () => ({
  db: {
    gasFeeOrder: { findFirst: (a: unknown) => findFirst(a), findMany: (a: unknown) => findMany(a), updateMany: (a: unknown) => updateMany(a), findUnique: vi.fn() },
    platformConfig: { findMany: vi.fn(async () => configRows) },
  },
}))
vi.mock('../../../queues/definitions', () => ({ queues: new Proxy({}, { get: () => ({ add: vi.fn() }) }) }))
vi.mock('../../../services/adminNotification.service', () => ({ createAdminNotif: vi.fn() }))
vi.mock('../gas.ledger', () => ({ appendLedgerEntry: vi.fn() }))
vi.mock('../gasWalletService', () => ({ getEvmHotWalletAddress: () => HOT, getEvmTreasuryAddress: () => null, getTronHotWalletAddress: () => 'TXyzTronHotWallet', getTronTreasuryAddress: () => null }))
vi.mock('../aptosWalletService', () => ({ getAptosHotWalletAddress: () => null }))
vi.mock('../gas.chains', () => ({
  GAS_CHAINS: { BSC: { getDepositAddress: () => DEPOSIT } },
  fromDbChain: (c: string) => c,
  paymentNetworkSettlementChain: () => 'BSC',
}))

import { amountWithinTolerance, clearInternalSendersCache, isInternalSender, getInternalSenders, normalizeAddress, paidAfterOrderCreated, parseAddressList } from '../gas.paymentGuards'
import { matchAndDeliverGasPayment } from '../gas.matching'

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0)

function params(over: Partial<Parameters<typeof matchAndDeliverGasPayment>[0]> = {}) {
  return {
    paymentNetwork: 'BEP20', txHash: '0xabc', incoming: 70, confirmations: 20,
    senderAddress: CUSTOMER, depositAddress: DEPOSIT, graceCutoff: new Date(T0 - 3600_000),
    source: 'poller' as const, getBlockTimestampMs: async () => T0,
    ...over,
  }
}

beforeEach(() => {
  findFirst.mockReset(); findMany.mockReset(); updateMany.mockReset()
  findFirst.mockResolvedValue(null); findMany.mockResolvedValue([]); updateMany.mockResolvedValue({ count: 0 })
  configRows.length = 0
  clearInternalSendersCache()
})

describe('pure guards', () => {
  it('rejects a transfer made before the order existed (beyond 2 min skew)', () => {
    const created = new Date(T0)
    expect(paidAfterOrderCreated(T0 + 1000, created)).toBe(true)
    expect(paidAfterOrderCreated(T0 - 60_000, created)).toBe(true)
    expect(paidAfterOrderCreated(T0 - 3 * 60_000, created)).toBe(false)
    expect(paidAfterOrderCreated(T0 - 30 * 86_400_000, created)).toBe(false)
    expect(paidAfterOrderCreated(null, created)).toBe(true)
  })

  it('checks amounts within ±1%', () => {
    expect(amountWithinTolerance(70, 70)).toBe(true)
    expect(amountWithinTolerance(70.6, 70)).toBe(true)
    expect(amountWithinTolerance(71, 70)).toBe(false)
    expect(amountWithinTolerance(5, 70)).toBe(false)
    expect(amountWithinTolerance(70, 0)).toBe(false)
  })

  it('parses owner-listed addresses case-insensitively', async () => {
    expect(parseAddressList(` ${OWNER.toUpperCase()}, 0xAB\n0xcd `)).toEqual([OWNER, '0x' + 'ab'.padStart(64, '0'), '0x' + 'cd'.padStart(64, '0')])
    configRows.push({ key: 'gas_internal_sender_addresses', value: OWNER })
    const set = await getInternalSenders()
    expect(isInternalSender(OWNER.toUpperCase(), set)).toBe(true)
    expect(isInternalSender(HOT, set)).toBe(true)
    expect(isInternalSender(CUSTOMER, set)).toBe(false)
    expect(isInternalSender(undefined, set)).toBe(false)
  })
})

describe('matchAndDeliverGasPayment', () => {
  it('never credits a top-up from the owner wallet to an open order', async () => {
    configRows.push({ key: 'gas_internal_sender_addresses', value: OWNER })
    findMany.mockResolvedValue([{ id: 'o1', orderRef: 'ORD1', chain: 'BSC', paymentAmount: 70, createdAt: new Date(T0 - 60_000) }])
    const r = await matchAndDeliverGasPayment(params({ senderAddress: OWNER }))
    expect(r).toEqual({ matched: false, reason: 'internal_sender' })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('never credits a transfer from the hot wallet itself', async () => {
    const r = await matchAndDeliverGasPayment(params({ senderAddress: HOT }))
    expect(r.reason).toBe('internal_sender')
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('only looks at orders created before the transfer (+skew)', async () => {
    await matchAndDeliverGasPayment(params())
    const queries = findMany.mock.calls.map((c) => (c[0] as { where: { createdAt?: { lte: Date } } }).where)
    expect(queries.length).toBeGreaterThan(0)
    for (const w of queries) expect(w.createdAt?.lte.getTime()).toBe(T0 + 2 * 60_000)
  })

  it('rejects a submitted tx hash whose amount does not match the order', async () => {
    findFirst.mockImplementation(async (a: { where: { status?: unknown } }) =>
      a.where.status === 'payment_uploaded' ? { id: 'o2', orderRef: 'ORD2', chain: 'BSC', paymentAmount: 500, createdAt: new Date(T0 - 60_000) } : null)
    const r = await matchAndDeliverGasPayment(params({ incoming: 5 }))
    expect(r).toEqual({ matched: false, reason: 'tx_hash_amount_mismatch' })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('still credits a normal customer payment', async () => {
    findMany.mockImplementation(async (a: { where: { paymentAmount: { gte: string } } }) =>
      Number(a.where.paymentAmount.gte) < 70 ? [{ id: 'o3', orderRef: 'ORD3', chain: 'BSC', paymentAmount: 70, createdAt: new Date(T0 - 60_000) }] : [])
    updateMany.mockResolvedValue({ count: 1 })
    const r = await matchAndDeliverGasPayment(params())
    expect(r.matched).toBe(true)
    expect(r.orderRef).toBe('ORD3')
  })
})

describe('normalizeAddress', () => {
  it('pads short Aptos addresses so both spellings match', () => {
    expect(normalizeAddress('0x1AB')).toBe('0x' + '1ab'.padStart(64, '0'))
    expect(normalizeAddress('0x' + '0'.repeat(61) + '1ab')).toBe(normalizeAddress('0x1ab'))
  })
  it('leaves EVM addresses at 20 bytes and lowercases them', () => {
    expect(normalizeAddress('0x9fe17b21303312CFe6e35CE0cdC1C35dE1F13bDe')).toBe('0x9fe17b21303312cfe6e35ce0cdc1c35de1f13bde')
  })
  it('treats a short and padded Aptos sender as the same internal wallet', () => {
    const set = new Set(parseAddressList('0x00abc'))
    expect(isInternalSender('0xabc', set)).toBe(true)
  })
  it('includes the TRON hot wallet in the internal senders', async () => {
    clearInternalSendersCache()
    expect(isInternalSender('TXyzTronHotWallet', await getInternalSenders())).toBe(true)
  })
})
