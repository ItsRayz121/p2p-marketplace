/**
 * POST /gas-fee/orders/:ref/verify-payment: one on-chain payment pays for one order, its own.
 *  - the same hash in another letter case is the same payment
 *  - a payment that fits another open order equally well is not handed to whoever asks first
 *  - an order opened after the payment can't claim it
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const DEPOSIT = '0x2222222222222222222222222222222222222222'
const CUSTOMER = '0x3333333333333333333333333333333333333333'
const HASH = '0x' + 'ab'.repeat(32)
const PAID_AT = Date.UTC(2026, 11, 1, 12, 0, 0)
type Row = { id: string; orderRef: string; status: string; paymentAmount: number; paymentTxHash: string | null; createdAt: Date; expiresAt: Date; paymentCoin: string; paymentNetwork: string; chain: string }
let rows: Row[] = []
const enqueue = vi.fn()

const pad = (a: string) => '0x' + a.slice(2).padStart(64, '0')
vi.mock('viem', async (orig) => ({
  ...(await orig<typeof import('viem')>()),
  createPublicClient: () => ({
    getTransactionReceipt: async () => ({
      status: 'success', blockNumber: 100n,
      logs: [{ address: '0x55d398326f99059fF775485246999027B3197955', topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', pad(CUSTOMER), pad(DEPOSIT)], data: '0x' + (5n * 10n ** 18n).toString(16) }],
    }),
    getBlockNumber: async () => 200n,
    getBlock: async () => ({ timestamp: BigInt(PAID_AT / 1000) }),
  }),
}))
vi.mock('../../lib/env', () => ({ env: new Proxy({}, { get: (_t, k) => (k === 'NODE_ENV' ? 'test' : 'http://127.0.0.1:1') }) }))
vi.mock('../../lib/redis', () => ({ redis: new Proxy({}, { get: (_t, k) => async () => (k === 'incr' ? 1 : k === 'zrange' ? [] : null) }) }))
vi.mock('../../queues/definitions', () => ({ queues: new Proxy({}, { get: () => ({ add: enqueue, remove: vi.fn() }) }) }))
vi.mock('../../lib/gas/customEvmChains', () => ({ ensureCustomEvmChainsLoaded: async () => undefined, getCustomEvmChainSync: () => null, isCustomEvmChainSync: () => false }))
vi.mock('../../lib/gas/gasWalletService', async (orig) => ({ ...(await orig<object>()), getEvmHotWalletAddress: () => DEPOSIT, getEvmTreasuryAddress: () => null, getTronHotWalletAddress: () => null, getTronTreasuryAddress: () => null }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: vi.fn() }))
vi.mock('../../lib/gas/gas.ledger', () => ({ appendLedgerEntry: vi.fn(async () => undefined) }))
vi.mock('../../lib/prisma', () => {
  type Where = { id?: string | { not: string }; orderRef?: string; status?: string | { in: string[] }; paymentTxHash?: string | null; paymentAmount?: { gte?: string; lte?: string; gt?: number; lt?: number }; expiresAt?: { gt: Date }; OR?: Where[] }
  const hit = (r: Row, w: Where): boolean =>
    (w.id === undefined || (typeof w.id === 'string' ? r.id === w.id : r.id !== w.id.not)) &&
    (w.orderRef === undefined || r.orderRef === w.orderRef) &&
    (w.status === undefined || (typeof w.status === 'string' ? r.status === w.status : w.status.in.includes(r.status))) &&
    (w.paymentTxHash === undefined || r.paymentTxHash === w.paymentTxHash) &&
    (w.paymentAmount === undefined || (r.paymentAmount >= Number(w.paymentAmount.gte ?? -1) && r.paymentAmount <= Number(w.paymentAmount.lte ?? 1e9) && r.paymentAmount > (w.paymentAmount.gt ?? -1) && r.paymentAmount < (w.paymentAmount.lt ?? 1e9))) &&
    (w.expiresAt === undefined || r.expiresAt > w.expiresAt.gt) &&
    (w.OR === undefined || w.OR.some((o) => hit(r, o)))
  const find = async (a: { where: Where }) => rows.find((r) => hit(r, a.where)) ?? null
  return { db: {
    gasHotWallet: { findMany: async () => [] },
    platformConfig: { findUnique: async (a: { where: { key: string } }) => (a.where.key.startsWith('gas_usdt') ? { value: DEPOSIT } : null), findMany: async () => [] },
    gasFeeOrder: { findUnique: find, findFirst: find, updateMany: async (a: { where: Where; data: Partial<Row> }) => { const m = rows.filter((r) => hit(r, a.where)); for (const r of m) Object.assign(r, a.data); return { count: m.length } } },
  } }
})

import Fastify from 'fastify'
import { gasFeeRoutes } from '../gasFee.routes'

const order = (id: string, over: Partial<Row> = {}): Row => ({
  id, orderRef: `GF-${id}`, status: 'payment_pending', paymentAmount: 5, paymentTxHash: null, createdAt: new Date(PAID_AT - 60_000),
  expiresAt: new Date(Date.now() + 600_000), paymentCoin: 'USDT', paymentNetwork: 'BEP20', chain: 'BSC', ...over,
})
async function verify(ref: string, txHash: string) {
  const app = Fastify()
  await app.register(gasFeeRoutes)
  const res = await app.inject({ method: 'POST', url: `/gas-fee/orders/${ref}/verify-payment`, payload: { txHash } })
  await app.close()
  return res
}

// The route loads this on demand and it is slow the first time.
beforeAll(async () => { await import('viem/chains') }, 180_000)
beforeEach(() => { rows = []; enqueue.mockClear() })

describe('verify-payment', () => {
  it('rejects settlement after expiry even before the expiry sweep runs', async () => {
    rows = [order('late', { expiresAt: new Date(PAID_AT - 1000) })]
    expect((await verify('GF-late', HASH)).statusCode).toBe(409)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('releases gas once for a real payment', async () => {
    rows = [order('a')]
    expect((await verify('GF-a', HASH)).statusCode).toBe(200)
    expect(rows[0]).toMatchObject({ status: 'payment_detected', paymentTxHash: HASH })
    expect(enqueue).toHaveBeenCalledWith('deliver', { orderId: 'a' }, { priority: 1 })
  })

  it('does not let the same payment pay a second order in another letter case', async () => {
    rows = [order('a')]
    await verify('GF-a', HASH)
    rows.push(order('b', { paymentAmount: 5.001 }))
    const res = await verify('GF-b', '0x' + 'AB'.repeat(32))
    expect(res.statusCode).toBe(409)
    expect(rows[1]!.status).toBe('payment_pending')
    expect(enqueue).toHaveBeenCalledTimes(1)
  })

  it('does not hand over a payment that fits another open order just as well', async () => {
    rows = [order('victim'), order('sniper')]
    expect((await verify('GF-sniper', HASH)).statusCode).toBe(400)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('accepts a second try after an earlier order of the same size expired', async () => {
    rows = [order('old', { status: 'expired', expiresAt: new Date(Date.now() - 60_000) }), order('new')]
    expect((await verify('GF-new', HASH)).statusCode).toBe(200)
    expect(enqueue).toHaveBeenCalledWith('deliver', { orderId: 'new' }, { priority: 1 })
  })

  it('refuses an order opened after the payment was already on-chain', async () => {
    rows = [order('late', { createdAt: new Date(PAID_AT + 20_000) })]
    expect((await verify('GF-late', HASH)).statusCode).toBe(400)
    expect(enqueue).not.toHaveBeenCalled()
  })
})
