import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({
  config: new Map<string, string>(),
  orders: [] as Record<string, unknown>[],
  withdrawals: [] as { userId: string; toAddress: string }[],
  updateMany: vi.fn(async (_a: unknown) => ({ count: 1 })),
  userUpdate: vi.fn(async (_a: { data: Record<string, unknown> }) => ({})),
  notif: vi.fn(async (_a: { title: string }) => {}),
  queued: vi.fn(async (..._a: unknown[]) => ({})),
  webhook: vi.fn(async (..._a: unknown[]) => {}),
  since: null as Date | null,
}))
vi.mock('../prisma', () => ({
  db: {
    platformConfig: {
      findUnique: async ({ where }: { where: { key: string } }) => (m.config.has(where.key) ? { value: m.config.get(where.key) } : null),
      upsert: async ({ where, update }: { where: { key: string }; update: { value: string } }) => { m.config.set(where.key, update.value) },
      deleteMany: async ({ where }: { where: { key: string } }) => { m.config.delete(where.key) },
    },
    gasFeeOrder: {
      findUnique: async ({ where }: { where: { id: string } }) => m.orders.find((o) => o.id === where.id) ?? null,
      findMany: async ({ where }: { where: Row }) => {
        if (where.status === 'payment_detected') return m.orders.filter((o) => o.status === 'payment_detected')
        m.since = (where.OR as Array<{ deliveredAt?: { gte: Date } }>)[0]!.deliveredAt!.gte
        return m.orders.filter((o) => o.status === 'delivered')
      },
      updateMany: m.updateMany,
    },
    withdrawal: { findMany: async () => m.withdrawals },
    user: {
      findMany: async () => [{ id: 'u1', isBanned: false, isSuspended: false, bannedUntil: null, underReview: false, tradingHold: false, restrictedFeatures: [] }],
      update: m.userUpdate,
    },
  },
}))
vi.mock('../logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../gas/gas.paymentGuards', () => ({
  normalizeAddress: (a: string) => a.trim().toLowerCase(),
  getOwnWallets: async () => new Set(['0xourwallet']),
  parseAddressList: (s: string) => s.split(',').filter(Boolean),
}))
vi.mock('../moderation', () => ({ computeModerationStatus: () => 'active', recordModerationAction: async () => {} }))
vi.mock('../tradingHold', () => ({ pauseUserListings: async () => ({ ads: 0, listings: 0 }) }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: m.notif }))
vi.mock('../gas/gas.merchant', () => ({ notifyMerchantWebhook: m.webhook }))
vi.mock('../../queues/definitions', () => ({ queues: { gasFee: { add: m.queued } } }))

import { checkWithdrawalPattern, failIfAddressBlocked, findGasPattern, findWithdrawalPattern, gasOrderGate, isPayoutsPaused, mayDeliverGas, resumePayouts, type GasPayout } from '../payoutGuard'
import { linkDetails, mergeLinks } from '../../services/linkedAccounts.service'

const SCAM = '0x467dA810050d0E426875D350c6AE10e4508f4eD1'
const limits = { sameAddress: 4, sameAmountBuyers: 5, hourlyUsd: 100 }
const pay = (over: Partial<GasPayout> = {}): GasPayout => ({ buyer: 'a', address: '0x1', chain: 'BSC', amount: '0.001', usd: 0.6, freeCode: false, ...over })
const order = (id: string, over: Row = {}): Row => ({
  id, orderRef: id, userId: id, merchantApiKeyId: null, ipAddress: '1.1.1.1', toAddress: `0x${id}`, chain: 'BSC',
  gasAmountNative: '0.01', gasAmountUSD: '1', gasFreeCodeId: null, isFreeGrant: false, status: 'delivered', ...over,
})

beforeEach(() => { vi.clearAllMocks(); m.config.clear(); m.orders = []; m.withdrawals = []; m.since = null })

describe('gas patterns', () => {
  it('stops the December attack at its 4th order, or the 3rd when several accounts are used', () => {
    expect(findGasPattern(Array.from({ length: 3 }, () => pay()), limits)).toBeNull()
    expect(findGasPattern(Array.from({ length: 4 }, () => pay()), limits)).toMatch(/4 gas orders to one address/)
    expect(findGasPattern([pay(), pay({ buyer: 'b' })], limits)).toBeNull()
    expect(findGasPattern([pay(), pay({ buyer: 'b' }), pay({ buyer: 'c' })], limits)).toMatch(/3 different buyers/)
  })
  it('stops 5 buyers ordering the same amount, but not different amounts or a free-gas code', () => {
    const five = (f: (i: number) => Partial<GasPayout>) => Array.from({ length: 5 }, (_, i) => pay({ buyer: `b${i}`, address: `0x${i}`, ...f(i) }))
    expect(findGasPattern(five(() => ({})), limits)).toMatch(/5 buyers ordering exactly 0.001 BSC/)
    expect(findGasPattern(five((i) => ({ amount: `0.00${i + 1}` })), limits)).toBeNull()
    expect(findGasPattern(five(() => ({ freeCode: true })), limits)).toBeNull()
  })
  it('stops at the hourly dollar limit, and 0 turns a rule off', () => {
    const rows = [pay({ usd: 60 }), pay({ usd: 41, address: '0x2' })]
    expect(findGasPattern(rows, limits)).toMatch(/\$101\.00/)
    expect(findGasPattern(rows, { ...limits, hourlyUsd: 0 })).toBeNull()
  })
})

describe('withdrawal patterns', () => {
  it('counts people, not requests', () => {
    expect(findWithdrawalPattern([1, 2, 3].map((i) => ({ userId: 'a', address: `x${i}` })), 3)).toBeNull()
    expect(findWithdrawalPattern(['a', 'b', 'c'].map((u) => ({ userId: u, address: `x${u}` })), 3)).toMatch(/3 accounts/)
    expect(findWithdrawalPattern(['a', 'b'].map((u) => ({ userId: u, address: 'same' })), 3)).toMatch(/2 accounts withdrawing to one address/)
  })
  it('pauses everything and alerts once', async () => {
    m.withdrawals = ['a', 'b', 'c'].map((u) => ({ userId: u, toAddress: `x${u}` }))
    expect(await checkWithdrawalPattern()).toBe(false)
    expect(await checkWithdrawalPattern()).toBe(false)
    expect(await isPayoutsPaused()).toBe(true)
    expect(m.notif).toHaveBeenCalledTimes(1)
  })
})

describe('mayDeliverGas', () => {
  it('sends a normal order', async () => {
    m.orders = [order('n', { status: 'payment_detected' })]
    expect(await mayDeliverGas('n')).toBe(true)
    expect(await isPayoutsPaused()).toBe(false)
  })
  it('holds the order that completes the pattern, and everyone after it', async () => {
    m.orders = [...['a', 'b', 'c', 'd'].map((id) => order(id)), order('e', { status: 'payment_detected' }), order('z', { status: 'payment_detected', gasAmountNative: '9' })]
    expect(await mayDeliverGas('e')).toBe(false)
    expect(m.config.get('gas_global_pause_reason')).toMatch(/^Automatic: 5 buyers/)
    expect(await mayDeliverGas('z')).toBe(false)
  })
  it('does not count gas an admin gave away', async () => {
    m.orders = [...['a', 'b', 'c', 'd'].map((id) => order(id, { isFreeGrant: true })), order('e', { status: 'payment_detected' })]
    expect(await mayDeliverGas('e')).toBe(true)
  })
  it('still checks buyers who send a fake "admin" IP, and free-code orders', async () => {
    m.orders = [...['a', 'b', 'c', 'd'].map((id) => order(id, { ipAddress: 'admin' })), order('e', { ipAddress: 'admin', status: 'payment_detected' })]
    expect(await mayDeliverGas('e')).toBe(false)
    m.config.clear()
    m.orders = [...['a', 'b', 'c'].map((id) => order(id, { toAddress: '0xsame' })), order('f', { toAddress: '0xsame', isFreeGrant: true, gasFreeCodeId: 'code', status: 'payment_detected' })]
    expect(await mayDeliverGas('f')).toBe(false)
  })
  it('fails an order to a blocked address and holds the account, without pausing everyone', async () => {
    m.orders = [order('s', { toAddress: SCAM, status: 'payment_detected' })]
    expect(await mayDeliverGas('s')).toBe(false)
    expect(m.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'failed' }) }))
    expect(m.userUpdate.mock.calls[0]![0].data).toMatchObject({ tradingHold: true, restrictedFeatures: ['withdraw'] })
    expect(await isPayoutsPaused()).toBe(false)
    expect(m.webhook).toHaveBeenCalledWith('s', 'failed')
  })
  it('also stops a retry to an address blocked after the first attempt', async () => {
    const o = order('r', { toAddress: SCAM, status: 'awaiting_refund' }) as never
    expect(await failIfAddressBlocked(o, 'awaiting_refund')).toBe(true)
    expect(m.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'r', status: 'awaiting_refund' } }))
    expect(await failIfAddressBlocked(order('ok') as never, 'awaiting_refund')).toBe(false)
  })
  it('leaves an order with an earlier attempt to the worker, because that gas may have arrived', async () => {
    const o = order('r', { toAddress: SCAM, status: 'awaiting_refund', unconfirmedDeliveryTxHash: '0xsent' }) as never
    expect(await failIfAddressBlocked(o, 'awaiting_refund')).toBe(false)
    expect(m.updateMany).not.toHaveBeenCalled()
  })
})

describe('new gas orders', () => {
  const req = (toAddress: string) => ({ user: undefined, body: { toAddress } }) as never
  it('refuses while paused and refuses a blocked address in any letter case', async () => {
    await expect(gasOrderGate(req('0xok'))).resolves.toBeUndefined()
    await expect(gasOrderGate(req(SCAM.toUpperCase().replace('0X', '0x')))).rejects.toMatchObject({ code: 'ADDRESS_BLOCKED' })
    m.config.set('gas_global_pause', '1')
    await expect(gasOrderGate(req('0xok'))).rejects.toMatchObject({ code: 'PAYOUTS_PAUSED', statusCode: 503 })
  })
})

describe('resume', () => {
  it('queues the waiting orders, extends them first, and forgets payouts from before the resume', async () => {
    m.config.set('gas_global_pause', '1')
    m.updateMany.mockImplementationOnce(async () => { expect(m.config.get('gas_global_pause')).toBe('1'); return { count: 1 } })
    m.orders = [order('w', { status: 'payment_detected' })]
    const before = Date.now()
    expect(await resumePayouts()).toBe(1)
    expect(m.queued).toHaveBeenCalledWith('deliver', { orderId: 'w' }, { priority: 1 })
    expect(await mayDeliverGas('w')).toBe(true)
    expect(Number(m.config.get('payout_guard_resumed_at'))).toBeGreaterThanOrEqual(before)
  })
  it('does nothing when payouts are not paused, and keeps earlier released orders on the list', async () => {
    m.orders = [order('w', { status: 'payment_detected' })]
    expect(await resumePayouts()).toBe(0)
    expect(m.config.has('payout_guard_released_orders')).toBe(false)
    expect(m.queued).not.toHaveBeenCalled()
    m.config.set('payout_guard_released_orders', 'old')
    m.config.set('gas_global_pause', '1')
    await resumePayouts()
    expect(m.config.get('payout_guard_released_orders')).toBe('old,w')
  })
  it('delivers all the reviewed orders without tripping again, but keeps the blocked list', async () => {
    m.config.set('gas_global_pause', '1')
    m.orders = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => order(id, { status: 'payment_detected' }))
    m.orders.push(order('s', { toAddress: SCAM, status: 'payment_detected' }))
    await resumePayouts()
    for (const o of m.orders.slice(0, 6)) {
      expect(await mayDeliverGas(o.id as string)).toBe(true)
      o.status = 'delivered'
    }
    expect(await mayDeliverGas('s')).toBe(false)
    m.orders.push(order('new', { status: 'payment_detected' }))
    expect(await mayDeliverGas('new')).toBe(true)
    expect(await isPayoutsPaused()).toBe(false)
  })
})

describe('linkDetails', () => {
  it('names who is shared with, and prefers a shared wallet over an IP', () => {
    const d = linkDetails([{ users: ['a', 'b'] }, { users: ['a', 'c'], address: 'x' }, { users: ['a', 'b'] }])
    expect(d.get('a')).toEqual({ address: 'x', with: ['c'] })
    expect(d.get('b')).toEqual({ with: ['a'] })
  })
  it('keeps the people of each wallet apart, and puts a blocked wallet first', () => {
    const edges = [{ users: ['a', 'b'], address: 'x' }, { users: ['a', 'c'], address: 'y' }]
    expect(linkDetails(edges).get('a')).toEqual({ address: 'x', with: ['b'] })
    expect(linkDetails(edges, (addr) => addr === 'y').get('a')).toEqual({ address: 'y', with: ['c'] })
  })
})

describe('mergeLinks', () => {
  it('joins accounts through any shared wallet or IP, and keeps the strongest reason', () => {
    const groups = mergeLinks([{ users: ['a', 'b'], address: 'x' }, { users: ['c', 'd'], address: 'y' }, { users: ['b', 'e'] }, { users: ['e', 'f'], address: 'z' }])
    expect(groups.map((g) => [...g.users.keys()].sort())).toEqual([['a', 'b', 'e', 'f'], ['c', 'd']])
    expect(groups[0]!.users.get('b')).toBe('address')
    expect(groups[0]!.users.get('e')).toBe('address')
  })
})
