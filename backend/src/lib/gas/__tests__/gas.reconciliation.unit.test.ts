import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ resolved: vi.fn() }))
vi.mock('../../prisma', () => ({ db: { gasReconciliationDiscrepancy: { findMany: m.resolved } } }))
vi.mock('../../logger', () => ({ logger: {} }))
vi.mock('../../../services/adminNotification.service', () => ({ createAdminNotif: vi.fn() }))
vi.mock('../gas.confirmation', () => ({ checkTxConfirmed: vi.fn() }))
vi.mock('../gas.attemptSafety', () => ({ assessPriorAttempt: vi.fn(), handBackLandedDelivery: vi.fn() }))
vi.mock('../gas.chains', () => ({ fromDbChain: vi.fn() }))
vi.mock('../../evmRpc', () => ({ getTransactionByHash: vi.fn() }))
vi.mock('../../../services/chainRegistry.service', () => ({ getRpcUrl: vi.fn() }))
import { reconciliationAlertText, withoutResolved } from '../gas.reconciliation'

const reused = (n: number, refs: string) => ({ orderId: 'o1', type: 'payment_reused', description: `One payment (0xab) is on ${n} orders: ${refs}` })
const two = reused(2, 'GF-20261211-AAA, GF-20261213-BBB')
beforeEach(() => vi.clearAllMocks())

describe('reconciliation alerts', () => {
  it('never raises a resolved problem again', async () => {
    m.resolved.mockResolvedValue([two])
    expect(await withoutResolved([two])).toEqual([])
  })
  it('raises it again when another order uses the same payment', async () => {
    m.resolved.mockResolvedValue([two])
    const three = reused(3, 'GF-20261211-AAA, GF-20261213-BBB, GF-20261229-CCC')
    expect(await withoutResolved([two, three])).toEqual([three])
  })
  it('says what is wrong and how recent, without hashes', () => {
    const { title, body } = reconciliationAlertText([reused(4, 'GF-20261211-AAA, GF-20261213-BBB, GF-20260718-CCC, GF-20260906-DDD'), { type: 'stuck_sending', description: 'Order GF-20261229-EEE (BSC) has been' }])
    expect(title).toBe('Gas check: 2 problems to review')
    expect(body).toContain('One payment used for several orders: 1\nNewest orders: GF-20261213-BBB, GF-20261211-AAA, GF-20260906-DDD and 1 more\nLast one opened: 2026-12-13')
    expect(body).toContain('Stuck while sending: 1')
    expect(body).not.toContain('0xab')
  })
})
