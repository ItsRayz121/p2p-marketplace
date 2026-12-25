import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const m = vi.hoisted(() => ({ trade: null as Row | null, updates: [] as Row[], messages: [] as Row[], notes: [] as unknown[][] }))

vi.mock('../lib/prisma', () => ({
  db: {
    ctmTrade: {
      findUnique: async () => m.trade,
      updateMany: async (a: Row) => { m.updates.push(a); return { count: 1 } },
    },
    ctmTradeMessage: { create: async (a: Row) => { m.messages.push(a.data); return a.data } },
  },
}))
vi.mock('../lib/redis', () => ({ redis: { publish: vi.fn() } }))
vi.mock('../queues/definitions', () => ({ queues: {} }))
vi.mock('../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../lib/notify', () => ({ notify: (...a: unknown[]) => { m.notes.push(a) } }))
vi.mock('../services/chatThread.service', () => ({
  openEpisode: vi.fn(), closeEpisode: vi.fn(), reopenEpisode: vi.fn(), bumpThreadForTradeMessage: vi.fn(), bumpThreadForTradeStep: vi.fn(),
}))

import { confirmPayment, confirmReceipt } from './ctm.trade.service'
import { CTM_USDT_METHOD_VALUES } from './ctm.usdtPayment'

const trade = (over: Row = {}): Row => ({
  id: 't1', tradeRef: 'ref', buyerId: 'buyer', sellerId: 'seller', takerFirst: true, status: 'payment_confirmed',
  disputeResumeStatus: null, dispute: null, proofs: [], paymentCurrency: 'USDT', confirmDeadlineAt: new Date(), ...over,
})

beforeEach(() => { Object.assign(m, { trade: trade(), updates: [], messages: [], notes: [] }) })

describe('confirming a CTM step', () => {
  it('moves on, ends the "confirm by" timer and names the currency the trade is paid in', async () => {
    await confirmReceipt('ref', 'buyer')
    expect(m.updates[0]!.data).toMatchObject({ status: 'seller_transferring', confirmDeadlineAt: null, proofDeadlineAt: expect.any(Date) })
    expect(JSON.stringify(m.messages) + JSON.stringify(m.notes)).toContain('USDT payment')
    expect(JSON.stringify(m.messages) + JSON.stringify(m.notes)).not.toContain('PKR')
  })
  it('still says PKR on a PKR trade', async () => {
    m.trade = trade({ paymentCurrency: 'PKR' })
    await confirmReceipt('ref', 'buyer')
    expect(JSON.stringify(m.messages)).toContain('PKR payment')
  })
  it('a second press after it went through changes nothing and is not an error, also under a dispute', async () => {
    m.trade = trade({ status: 'seller_transferring' })
    await expect(confirmReceipt('ref', 'buyer')).resolves.toBeUndefined()
    m.trade = trade({ status: 'disputed', disputeResumeStatus: 'seller_transferring', dispute: { status: 'open' } })
    await expect(confirmReceipt('ref', 'buyer')).resolves.toBeUndefined()
    m.trade = trade({ takerFirst: false, status: 'payment_confirmed' })
    await expect(confirmPayment('ref', 'seller')).resolves.toBeUndefined()
    m.trade = trade({ status: 'completed' })
    await expect(confirmPayment('ref', 'seller')).resolves.toBeUndefined()
    expect(m.updates).toEqual([])
    expect(m.messages).toEqual([])
  })
  it('refuses the wrong person even when the step is already done', async () => {
    m.trade = trade({ status: 'seller_transferring' })
    await expect(confirmReceipt('ref', 'seller')).rejects.toThrow('Only buyer')
  })
  it('explains a step that is not open in plain words', async () => {
    m.trade = trade({ status: 'awaiting_payment' })
    await expect(confirmReceipt('ref', 'buyer')).rejects.toThrow('This step is not open right now')
    await expect(confirmPayment('ref', 'seller')).rejects.toThrow('This step is not open right now')
  })
  it('no longer offers a USDT method that does not name the exchange', () => {
    expect(CTM_USDT_METHOD_VALUES).not.toContain('Other')
  })
})
