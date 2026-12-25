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
  parseAddressList: (s: string) => s.split(',').filter(Boolean),
}))
vi.mock('../moderation', () => ({ computeModerationStatus: () => 'active', recordModerationAction: async () => {} }))
vi.mock('../tradingHold', () => ({ pauseUserListings: async () => ({ ads: 0, listings: 0 }) }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: m.notif }))
vi.mock('../../queues/definitions', () => ({ queues: { gasFee: { add: m.queued } } }))

import { checkWithdrawalPattern, findGasPattern, findWithdrawalPattern, gasOrderGate, isPayoutsPaused, mayDeliverGas, resumePayouts, type GasPayout } from '../payoutGuard'
import { mergeLinks } from '../../services/linkedAccounts.service'

const SCAM = '0x467dA810050d0E426875D350c6AE10e4508f4eD1'
const limits = { sameAddress: 4, sameAmountBuyers: 5, hourlyUsd: 100 }
const pay = (over: Partial<GasPayout> = {}): GasPayout => ({ buyer: 'a', address: '0x1', chain: 'BSC', amount: '0.001', usd: 0.6, freeCode: false, ...over })
const order = (id: string, over: Row = {}): Row => ({
  id, orderRef: id, userId: id, merchantApiKeyId: null, ipAddress: '1.1.1.1', toAddress: `0x${id}`, chain: 'BSC',
  gasAmountNative: '0.01', gasAmountUSD: '1', gasFreeCodeId: null, status: 'delivered', ...over,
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
    m.orders = [...['a', 'b', 'c', 'd'].map((id) => order(id, { ipAddress: 'admin' })), order('e', { status: 'payment_detected' })]
    expect(await mayDeliverGas('e')).toBe(true)
  })
  it('fails an order to a blocked address and holds the account, without pausing everyone', async () => {
    m.orders = [order('s', { toAddress: SCAM, status: 'payment_detected' })]
    expect(await mayDeliverGas('s')).toBe(false)
    expect(m.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'failed' }) }))
    expect(m.userUpdate.mock.calls[0]![0].data).toMatchObject({ tradingHold: true, restrictedFeatures: ['withdraw'] })
    expect(await isPayoutsPaused()).toBe(false)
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
    expect(m.since!.getTime()).toBeGreaterThanOrEqual(before)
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
