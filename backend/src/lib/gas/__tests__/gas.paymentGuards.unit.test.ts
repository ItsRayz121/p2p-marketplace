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
const parked: string[] = []
const findUnique = vi.fn()
const enqueue = vi.fn()
const aggregate = vi.fn()
const hotWallets: { address: string }[] = []
const limits: Record<string, number> = {}

vi.mock('../../env', () => ({ env: new Proxy({}, { get: () => undefined }) }))
vi.mock('../../logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../redis', () => ({ redis: { lpush: vi.fn(), ltrim: vi.fn(), expire: vi.fn(), zadd: vi.fn(), zremrangebyrank: vi.fn(), zrange: async () => parked, zrem: async (_k: string, ...m: string[]) => { for (const x of m) parked.splice(parked.indexOf(x), 1) }, sadd: vi.fn(), set: vi.fn(), get: vi.fn() } }))
vi.mock('../../prisma', () => ({
  db: {
    gasFeeOrder: { findFirst: (a: unknown) => findFirst(a), findMany: (a: unknown) => findMany(a), updateMany: (a: unknown) => updateMany(a), findUnique: (a: unknown) => findUnique(a), aggregate: (a: unknown) => aggregate(a) },
    gasHotWallet: { findMany: async () => hotWallets },
    platformConfig: { findMany: vi.fn(async (a: { where: { key: { in: string[] } } }) => configRows.filter((r) => a.where.key.in.includes(r.key))) },
  },
}))
vi.mock('../../../queues/definitions', () => ({ queues: new Proxy({}, { get: () => ({ add: (...a: unknown[]) => enqueue(...a) }) }) }))
vi.mock('../../../services/adminNotification.service', () => ({ createAdminNotif: vi.fn() }))
const paused = vi.fn(async () => false)
vi.mock('../../payoutGuard', () => ({ isPayoutsPaused: () => paused() }))
vi.mock('../../../services/platformFlags.service', () => ({ getNumberConfig: async (k: string, d: number) => limits[k] ?? d }))
vi.mock('../gas.ledger', () => ({ appendLedgerEntry: vi.fn(async () => undefined) }))
vi.mock('../gasWalletService', () => ({ getEvmHotWalletAddress: () => HOT, getEvmTreasuryAddress: () => null, getTronHotWalletAddress: () => 'TXyzTronHotWallet', getTronTreasuryAddress: () => null }))
vi.mock('../aptosWalletService', () => ({ getAptosHotWalletAddress: () => null }))
vi.mock('../gas.chains', () => ({
  GAS_CHAINS: { BSC: { getDepositAddress: () => DEPOSIT } },
  fromDbChain: (c: string) => c,
  paymentNetworkSettlementChain: () => 'BSC',
}))

import { amountWithinTolerance, canonicalTxHash, clearInternalSendersCache, isInternalSender, getInternalSenders, normalizeAddress, paidAfterOrderCreated, parseAddressList } from '../gas.paymentGuards'
import { createAdminNotif } from '../../../services/adminNotification.service'
import { db } from '../../prisma'
import { attributeParkedPayment, matchAndDeliverGasPayment } from '../gas.matching'

const T0 = Date.now() - 60_000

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
  configRows.length = 0; hotWallets.length = 0
  for (const k of Object.keys(limits)) delete limits[k]
  aggregate.mockReset(); aggregate.mockResolvedValue({ _sum: { verifiedAmount: null } })
  parked.length = 0; findUnique.mockReset(); findUnique.mockResolvedValue(null); enqueue.mockReset()
  clearInternalSendersCache()
  vi.mocked(createAdminNotif).mockClear()
})

describe('pure guards', () => {
  it('rejects a transfer made before the order existed (beyond the clock skew)', () => {
    const created = new Date(T0)
    expect(paidAfterOrderCreated(T0 + 1000, created)).toBe(true)
    expect(paidAfterOrderCreated(T0 - 3_000, created)).toBe(true)
    // An order opened 10 s after someone else's payment appeared on-chain can't claim it.
    expect(paidAfterOrderCreated(T0 - 10_000, created)).toBe(false)
    expect(paidAfterOrderCreated(T0 - 30 * 86_400_000, created)).toBe(false)
    expect(paidAfterOrderCreated(null, created)).toBe(false)
  })

  it('gives a hex hash one spelling and leaves case-sensitive hashes alone', () => {
    const h = 'ab'.repeat(32)
    expect(canonicalTxHash(' 0x' + h.toUpperCase() + ' ')).toBe('0x' + h)
    expect(canonicalTxHash(h.toUpperCase())).toBe(h)
    expect(canonicalTxHash('5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnb')).toBe('5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnb')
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
  it.each([
    { input: { senderAddress: '' }, reason: 'missing_sender' },
    { input: { confirmations: 0 }, reason: 'unconfirmed' },
    { input: { confirmations: NaN }, reason: 'unconfirmed' },
    { input: { incoming: Infinity }, reason: 'invalid_transfer' },
  ])('does not credit $reason', async ({ input, reason }) => {
    expect((await matchAndDeliverGasPayment(params(input))).reason).toBe(reason)
    expect(updateMany).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('never credits a top-up from the owner wallet to an open order', async () => {
    configRows.push({ key: 'gas_internal_sender_addresses', value: OWNER })
    findMany.mockResolvedValue([{ id: 'o1', orderRef: 'ORD1', chain: 'BSC', paymentAmount: 70, createdAt: new Date(T0 - 60_000) }])
    const r = await matchAndDeliverGasPayment(params({ senderAddress: OWNER }))
    expect(r.matched).toBe(false)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('tells staff when an owner wallet pays the exact amount of an open order, without releasing gas', async () => {
    configRows.push({ key: 'gas_withdraw_dest_evm', value: OWNER })
    findMany.mockResolvedValue([{ orderRef: 'ORD1' }])
    const r = await matchAndDeliverGasPayment(params({ senderAddress: OWNER }))
    expect(r).toEqual({ matched: false, reason: 'owner_wallet_payment' })
    expect(updateMany).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
    expect(createAdminNotif).toHaveBeenCalledWith(expect.objectContaining({
      repeatKey: 'gas-owner-payment:0xabc', body: expect.stringContaining('ORD1'),
    }))
    const where = (findMany.mock.calls[0]![0] as { where: { createdAt: { lte: Date }; expiresAt: { gt: Date } } }).where
    expect(where.createdAt.lte.getTime()).toBe(T0 + 5_000)
    expect(where.expiresAt.gt.getTime()).toBe(T0)
  })

  describe('small payments from the owner payout wallet', () => {
    const open = (over = {}) => ({ id: 'o1', orderRef: 'ORD1', chain: 'OPBNB', status: 'payment_pending', paymentAmount: 0.36, expiresAt: new Date(Date.now() + 600_000), ...over })
    const pay = (over: Parameters<typeof params>[0] = {}) => matchAndDeliverGasPayment(params({ senderAddress: OWNER, incoming: 0.36, ...over }))
    beforeEach(() => {
      configRows.push({ key: 'gas_withdraw_dest_evm', value: OWNER })
      findMany.mockResolvedValue([open()])
      updateMany.mockResolvedValue({ count: 1 })
    })

    it('releases gas automatically and alerts once', async () => {
      expect(await pay()).toEqual({ matched: true, orderId: 'o1', orderRef: 'ORD1' })
      expect(enqueue).toHaveBeenCalledOnce()
      expect(createAdminNotif).toHaveBeenCalledOnce()
      expect(createAdminNotif).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('Payment Detected') }))
    })

    it.each<[string, () => void, Parameters<typeof params>[0]]>([
      ['above the single limit', () => findMany.mockResolvedValue([open({ paymentAmount: 5.01 })]), { incoming: 5.01 }],
      ['above the daily limit', () => aggregate.mockResolvedValue({ _sum: { verifiedAmount: '19.70' } }), {}],
      ['a whole number, like a top-up', () => findMany.mockResolvedValue([open({ paymentAmount: 2 })]), { incoming: 2 }],
      ['fitting two orders', () => findMany.mockResolvedValue([open(), open({ id: 'o2' })]), {}],
      ['for an expired order', () => findMany.mockResolvedValue([open({ status: 'expired' })]), {}],
      ['of unknown time', () => {}, { getBlockTimestampMs: async () => null }],
      ['unconfirmed', () => {}, { confirmations: 0 }],
      ['switched off', () => { limits['payout_guard_owner_auto_max_usdt'] = 0 }, {}],
      ['not countable', () => aggregate.mockRejectedValue(new Error('db')), {}],
    ])('leaves a payment that is %s to staff', async (_n, setup, over) => {
      setup()
      expect(await pay(over)).toEqual({ matched: false, reason: 'owner_wallet_payment' })
      expect(updateMany).not.toHaveBeenCalled()
      expect(enqueue).not.toHaveBeenCalled()
    })

    it('never applies to a listed internal wallet or to a hot wallet, even one saved as payout wallet', async () => {
      configRows.length = 0
      configRows.push({ key: 'gas_internal_sender_addresses', value: OWNER })
      expect((await pay()).reason).toBe('owner_wallet_payment')
      configRows.push({ key: 'gas_withdraw_dest_evm', value: OWNER })
      hotWallets.push({ address: OWNER })
      clearInternalSendersCache()
      expect((await pay()).reason).toBe('internal_sender')
      expect(updateMany).not.toHaveBeenCalled()
    })
  })

  it('stays quiet for an owner top-up that fits no order, and for the hot wallet even when the amount fits', async () => {
    configRows.push({ key: 'gas_withdraw_dest_evm', value: OWNER })
    expect((await matchAndDeliverGasPayment(params({ senderAddress: OWNER }))).reason).toBe('internal_sender')
    findMany.mockResolvedValue([{ orderRef: 'ORD1' }])
    expect((await matchAndDeliverGasPayment(params({ senderAddress: HOT }))).reason).toBe('internal_sender')
    expect(createAdminNotif).not.toHaveBeenCalled()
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
    for (const w of queries) expect(w.createdAt?.lte.getTime()).toBe(T0 + 5_000)
  })

  it.each(['poller', 'webhook'] as const)('parks a transfer whose time is unknown instead of releasing gas (%s)', async (source) => {
    findMany.mockResolvedValue([{ id: 'o1', orderRef: 'ORD1', chain: 'BSC', paymentAmount: 70, createdAt: new Date(T0 - 60_000) }])
    updateMany.mockResolvedValue({ count: 1 })
    for (const getBlockTimestampMs of [async () => null, async () => NaN, async () => { throw new Error('rpc down') }]) {
      const r = await matchAndDeliverGasPayment(params({ source, getBlockTimestampMs }))
      expect(r).toEqual({ matched: false, reason: 'unknown_block_time' })
    }
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('rejects a submitted tx hash whose amount does not match the order', async () => {
    findFirst.mockImplementation(async (a: { where: { status?: unknown } }) =>
      a.where.status === 'payment_uploaded' ? { id: 'o2', orderRef: 'ORD2', chain: 'BSC', paymentAmount: 500, createdAt: new Date(T0 - 60_000) } : null)
    const r = await matchAndDeliverGasPayment(params({ incoming: 5 }))
    expect(r).toEqual({ matched: false, reason: 'tx_hash_amount_mismatch' })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('holds and alerts on unavailable sender configuration and retries the lookup', async () => {
    vi.mocked(db.platformConfig.findMany).mockRejectedValueOnce(new Error('offline'))
    expect((await matchAndDeliverGasPayment(params())).reason).toBe('sender_check_unavailable')
    expect(createAdminNotif).toHaveBeenCalledWith(expect.objectContaining({ repeatKey: 'gas-review:BEP20:sender_check_unavailable' }))
    expect(updateMany).not.toHaveBeenCalled()
    configRows.push({ key: 'gas_internal_sender_addresses', value: CUSTOMER })
    expect((await matchAndDeliverGasPayment(params())).reason).toBe('internal_sender')
  })

  it('does not choose between two expired orders', async () => {
    findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([]).mockResolvedValueOnce([{ id: 'a' }, { id: 'b' }])
    expect((await matchAndDeliverGasPayment(params())).reason).toBe('ambiguous_grace')
    expect(updateMany).not.toHaveBeenCalled()
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('requires an unambiguous payment even with a submitted hash', async () => {
    findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'a', paymentAmount: 70, expiresAt: new Date(T0 + 60000),
    }).mockResolvedValueOnce({ id: 'b' })
    expect((await matchAndDeliverGasPayment(params())).reason).toBe('ambiguous_submitted_hash')
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('alerts instead of reporting delivery queued if the job cannot be added', async () => {
    findMany.mockResolvedValueOnce([{ id: 'a', orderRef: 'GF-a', chain: 'BSC', paymentAmount: 70 }])
    updateMany.mockResolvedValueOnce({ count: 1 })
    enqueue.mockRejectedValueOnce(new Error('queue offline'))
    await matchAndDeliverGasPayment(params())
    expect(createAdminNotif).toHaveBeenCalledWith(expect.objectContaining({ repeatKey: 'gas-enqueue:a' }))
    expect(createAdminNotif).not.toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('Payment Detected') }))
  })

  it.each([[false, 'Sending 0.0005 OPBNB to 0xdest now'], [true, 'payouts are paused']])('sends a Telegram alert saying what happens next (paused: %s)', async (isPaused, text) => {
    paused.mockResolvedValueOnce(isPaused)
    findMany.mockResolvedValueOnce([{ id: 'a', orderRef: 'GF-a', chain: 'OPBNB', paymentAmount: 70 }])
    findUnique.mockResolvedValue({ chain: 'OPBNB', gasAmountNative: '0.000500', toAddress: '0xdest' })
    updateMany.mockResolvedValueOnce({ count: 1 })
    await matchAndDeliverGasPayment(params())
    expect(createAdminNotif).toHaveBeenCalledTimes(1)
    expect(createAdminNotif).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Payment Detected — 70.0000 USDT (BEP20)', telegram: true, body: expect.stringContaining(text),
    }))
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

describe('one payment releases gas once', () => {
  const entry = (over = {}) => JSON.stringify({ txHash: '0xabc', amount: '70.0000', network: 'BEP20', paymentNote: 'unknown_block_time', ...over })
  const order = { id: 'o1', orderRef: 'ORD1', status: 'payment_pending', paymentNetwork: 'BEP20', paymentAmount: 70 }

  it('forgets a parked payment once it is matched automatically, so staff cannot attribute it again', async () => {
    parked.push(entry(), entry({ txHash: '0xother' }))
    findMany.mockResolvedValue([{ id: 'o1', orderRef: 'ORD1', chain: 'BSC', paymentAmount: 70, createdAt: new Date(T0 - 60_000) }])
    updateMany.mockResolvedValue({ count: 1 })
    expect((await matchAndDeliverGasPayment(params())).matched).toBe(true)
    expect(parked).toEqual([entry({ txHash: '0xother' })])
    enqueue.mockClear()
    await expect(attributeParkedPayment('0xabc', 'o2')).rejects.toThrow(/no longer waiting/)
    expect(enqueue).not.toHaveBeenCalled()
  })

  it('attributes a parked payment once', async () => {
    parked.push(entry()); findUnique.mockResolvedValue(order); updateMany.mockResolvedValue({ count: 1 })
    await attributeParkedPayment('0xabc', 'o1')
    expect(enqueue).toHaveBeenCalledOnce()
    await expect(attributeParkedPayment('0xabc', 'o1')).rejects.toThrow()
    expect(enqueue).toHaveBeenCalledOnce()
  })

  it.each([
    ['the hash already paid for another order', () => findFirst.mockResolvedValue({ orderRef: 'ORD9' }), {}, {}, /already paid/],
    ['the order was already delivered', () => updateMany.mockResolvedValue({ count: 0 }), { status: 'delivered' }, {}, /'delivered'/],
    ['the payment is too small', () => {}, { paymentAmount: 500 }, {}, /less than/],
    ['the network differs', () => {}, {}, { network: 'ERC20' }, /ERC20/],
  ] as const)('refuses when %s', async (_n, setup, orderOver, entryOver, msg) => {
    parked.push(entry(entryOver)); findUnique.mockResolvedValue({ ...order, ...orderOver }); setup()
    await expect(attributeParkedPayment('0xabc', 'o1')).rejects.toThrow(msg)
    expect(enqueue).not.toHaveBeenCalled()
  })
})
