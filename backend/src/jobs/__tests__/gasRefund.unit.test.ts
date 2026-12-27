import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  paused: false,
  failNextSave: false,
  claims: new Map<string, string>(),
  order: {} as Record<string, unknown>,
  send: vi.fn(async (..._a: unknown[]) => '0xrefund'),
}))
vi.mock('../../lib/prisma', () => ({
  db: {
    gasFeeOrder: {
      findUnique: async () => ({ ...m.order }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        if (m.failNextSave) { m.failNextSave = false; throw new Error('db down') }
        return Object.assign(m.order, data)
      },
    },
  },
}))
vi.mock('../../lib/redis', () => ({
  redis: {
    set: async (k: string, v: string) => (m.claims.has(k) ? null : (m.claims.set(k, v), 'OK')),
    get: async (k: string) => m.claims.get(k) ?? null,
    del: async (k: string) => m.claims.delete(k),
  },
}))
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../../lib/payoutGuard', () => ({ HELD_RECHECK_MS: 300_000, isPayoutsPaused: async () => m.paused }))
vi.mock('../../lib/gas/gas.refund', () => ({ sendUsdtRefund: m.send, getSenderAddressFromTx: async () => '0xpayer' }))
vi.mock('../../lib/gas/aptosRefund', () => ({ sendAptosUsdtRefund: m.send, getAptosSenderFromTx: async () => '0xpayer' }))
vi.mock('../../lib/gas/gas.merchant', () => ({ notifyMerchantWebhook: async () => {} }))
vi.mock('../../lib/gas/gas.ledger', () => ({ appendLedgerEntry: async () => {} }))
vi.mock('../../lib/gas/gas.attemptSafety', () => ({ assessPriorAttempt: vi.fn(), handBackLandedDelivery: vi.fn() }))
vi.mock('../../lib/gas/gas.chains', () => ({ fromDbChain: (c: string) => c, paymentNetworkSettlementChain: () => ({ dbChain: 'BSC' }) }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: async () => {} }))

import { processGasRefund } from '../gasRefund.job'

const job = (data: Record<string, unknown> = {}) =>
  ({ id: 'gas-refund-o1', token: 't', data: { orderId: 'o1', ...data }, attemptsMade: 0, opts: { attempts: 5 }, moveToDelayed: vi.fn(async () => {}) }) as never as
    Parameters<typeof processGasRefund>[0] & { moveToDelayed: ReturnType<typeof vi.fn> }

beforeEach(() => {
  vi.clearAllMocks()
  m.paused = false
  m.failNextSave = false
  m.claims.clear()
  m.order = { id: 'o1', orderRef: 'G1', status: 'refund_pending', chain: 'BSC', paymentNetwork: 'BEP20', paymentTxHash: '0xpay', paymentAmount: 2 }
})

describe('processGasRefund', () => {
  it('waits as the same job while payouts are paused, then refunds once', async () => {
    m.paused = true
    const j = job()
    await expect(processGasRefund(j)).rejects.toMatchObject({ name: 'DelayedError' })
    expect(j.moveToDelayed).toHaveBeenCalledWith(expect.any(Number), 't')
    expect(m.send).not.toHaveBeenCalled()
    m.paused = false
    await processGasRefund(j)
    expect(m.send).toHaveBeenCalledTimes(1)
    expect(m.order.status).toBe('refunded')
  })

  it('pays once when two jobs for one order run together', async () => {
    const results = await Promise.allSettled([processGasRefund(job()), processGasRefund(job({ toAddressOverride: '0xother' }))])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(m.send).toHaveBeenCalledTimes(1)
    await processGasRefund(job()) // the one that waited sees 'refunded'
    expect(m.send).toHaveBeenCalledTimes(1)
  })

  it.each([['the reply is lost', true], ['the result cannot be saved', false]])('never pays twice when %s', async (_n, lostReply) => {
    m.send.mockImplementationOnce(async (...a: unknown[]) => {
      await (a[a.length - 1] as (h: string) => Promise<void>)('0xrefund')
      if (lostReply) throw new Error('timeout')
      m.failNextSave = true
      return '0xrefund'
    })
    await processGasRefund(job())
    expect(m.order.status).toBe('failed')
    expect(m.order.failureReason).toMatch(/^refund_unconfirmed.*0xrefund/)
    m.order.status = 'refund_pending' // whatever queues it again, the marker holds
    await processGasRefund(job())
    expect(m.send).toHaveBeenCalledTimes(1)
    expect(m.order.status).toBe('failed')
  })

  it('lets the retry run after a send that failed before leaving', async () => {
    m.send.mockRejectedValueOnce(new Error('rpc'))
    await expect(processGasRefund(job())).rejects.toThrow('rpc')
    await processGasRefund(job())
    expect(m.order.status).toBe('refunded')
  })
})
