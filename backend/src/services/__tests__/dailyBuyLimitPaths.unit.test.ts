import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Prisma } from '@prisma/client'

/**
 * The three places a buy counts towards the daily limit, up to the moment the usage is
 * saved. The fake user.update records what would be written, then stops the transaction.
 */
const st = vi.hoisted(() => ({
  buyer: {} as Record<string, unknown>,
  side: 'buy',
  bidFiat: '10220',
  saved: null as null | { where: { id: string }; data: { dailyBuyUsed: unknown; dailyBuyReset: Date } },
}))
const STOP = 'usage saved'

vi.mock('../../lib/prisma', () => {
  const ad = () => ({
    id: 'ad1', userId: 'owner', side: st.side, coin: 'USDT', network: 'BEP20', networks: ['BEP20'], price: '292',
    availableAmount: new Prisma.Decimal(1000), minOrder: '1', maxOrder: '1000', status: 'active', tradeWindow: 30,
    paymentMethods: [], settlementMethod: '0xabc', settlementDestinations: null, tokenDeliveryTypes: [],
  })
  const tx = {
    $queryRaw: async (q: TemplateStringsArray) => [q.join('').includes('FROM "Ad"') ? ad() : st.buyer],
    ad: { update: async () => ({}) },
    user: { update: async (a: never) => { st.saved = a; throw new Error('usage saved') } },
  }
  return {
    db: {
      ad: { findUnique: async () => ad() },
      adBid: {
        findUnique: async () => ({
          id: 'bid1', bidderId: 'taker', status: 'accepted_pending_buyer', fiatAmount: st.bidFiat,
          expiresAt: new Date(Date.now() + 1e6), ad: ad(), bidder: { id: 'taker' },
        }),
      },
      platformConfig: { findUnique: async () => null },
      $transaction: async (fn: (t: unknown) => unknown) => fn(tx),
    },
  }
})
vi.mock('../../lib/redis', () => ({
  redis: { get: async (k: string) => (k.startsWith('rate:') ? JSON.stringify({ rate: 292 }) : null), set: async () => 'OK', del: async () => 1 },
}))
vi.mock('../../lib/tradingHold', () => ({ assertNotOnTradingHold: vi.fn(), assertCounterpartyNotOnHold: vi.fn() }))
vi.mock('../../lib/activeHours', () => ({ getUserAvailability: async () => ({ online: true }) }))
vi.mock('../../lib/upload', () => ({ assertCloudinaryUrl: vi.fn() }))
vi.mock('../../lib/notify', () => ({ notify: vi.fn() }))
vi.mock('../../lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
vi.mock('../../lib/audit', () => ({ recordAuditLog: vi.fn() }))
vi.mock('../../lib/priceGuardrail', () => ({ checkPriceMargin: vi.fn() }))
vi.mock('../../queues/definitions', () => ({ queues: {} }))
vi.mock('../email.service', () => ({ sendTradeEmail: vi.fn() }))
vi.mock('../adminNotification.service', () => ({ createAdminNotif: vi.fn() }))
vi.mock('../platformFlags.service', () => ({ FLAGS: {}, isFlagEnabled: async () => false, getNumberConfig: async (_k: string, d: number) => d }))
vi.mock('../riskAlerts.service', () => ({ alertOnCancellation: vi.fn(), alertOnDisputeOpened: vi.fn() }))
vi.mock('../tradeConcurrency.service', () => ({ assertCanOpenTrade: vi.fn(), isTradeLimitBypassed: async () => false }))
vi.mock('../nokycTaker.service', () => ({ assertNoKycTakerAllowed: vi.fn() }))
vi.mock('../settlementMode.service', () => ({ isTakerFirstForMarket: async () => true }))
vi.mock('../chatThread.service', () => ({ openEpisode: vi.fn(), closeEpisode: vi.fn(), bumpThreadForTradeMessage: vi.fn(), bumpThreadForTradeStep: vi.fn() }))
vi.mock('../trustpilotReview.service', () => ({ maybeSendTrustpilotReviewNudge: vi.fn() }))
vi.mock('../disputeResume', () => ({ ladderStatus: vi.fn(), advanceTo: vi.fn(), claimRung: vi.fn(), assertPartySettleable: vi.fn(), settleDisputeOnCompletion: vi.fn() }))
vi.mock('../makerBond.service', () => ({ getBondConfig: async () => ({}), lockMakerBondTx: vi.fn(), releaseMakerBond: vi.fn() }))
vi.mock('../blockchainVerification.service', () => ({ verifyTradeTx: vi.fn(), assertNoDuplicateTradeTxHash: vi.fn(), HARD_REJECT_STATUSES: [] }))
vi.mock('../tradeStreak.service', () => ({ incrementTradeStreak: vi.fn(), getTradeStreak: vi.fn() }))
vi.mock('../tradeAddressChange.service', () => ({ verifyAnyTradeAddress: vi.fn() }))
vi.mock('../airdrop.service', () => ({ awardTradePointsTx: vi.fn() }))

import { createTrade } from '../trade.service'
import { confirmBidDetails } from '../ad.bid.service'
import { createOrder } from '../instantBuy.service'

const HOUR = 60 * 60 * 1000
const paths = {
  trade: () => createTrade('taker', 'ad1', { amount: 35, paymentMethod: 'x' } as never),
  bid: () => confirmBidDetails('taker', 'bid1', { paymentMethod: 'x', buyerUsdtAddress: '0xabc' }),
  instant: () => createOrder('taker', { coin: 'USDT', network: 'BEP20', paymentMode: 'pkr', amount: 10220, destinationAddress: '0xabc' }),
}
const cases = [
  { name: 'selling into a buy ad', run: paths.trade, side: 'buy', buyerId: 'owner' },
  { name: 'buying from a sell ad', run: paths.trade, side: 'sell', buyerId: 'taker' },
  { name: 'an accepted offer on a buy ad', run: paths.bid, side: 'buy', buyerId: 'owner' },
  { name: 'an accepted offer on a sell ad', run: paths.bid, side: 'sell', buyerId: 'taker' },
  { name: 'instant buy', run: paths.instant, side: 'sell', buyerId: 'taker' },
]

beforeEach(() => {
  st.saved = null
  st.buyer = { id: 'b', isBanned: false, isSuspended: false, kycStatus: 'approved', dailyBuyUsed: new Prisma.Decimal(49900), dailyBuyLimit: new Prisma.Decimal(50000), dailyBuyReset: null }
})

describe.each(cases)('daily buy limit: $name', ({ run, side, buyerId }) => {
  beforeEach(() => { st.side = side })

  it('allows 35 USDT when the old total was never reset, and starts the 24h clock', async () => {
    await expect(run()).rejects.toThrow(STOP)
    expect(st.saved?.where.id).toBe(buyerId)
    expect(String(st.saved?.data.dailyBuyUsed)).toBe('10220')
    const left = st.saved!.data.dailyBuyReset.getTime() - Date.now()
    expect(left).toBeGreaterThan(23.9 * HOUR)
    expect(left).toBeLessThanOrEqual(24 * HOUR)
  })

  it('blocks inside the window and words it for whoever is looking', async () => {
    st.buyer.dailyBuyReset = new Date(Date.now() + HOUR)
    await expect(run()).rejects.toMatchObject({
      code: 'DAILY_LIMIT_EXCEEDED',
      message: expect.stringContaining(buyerId === 'owner' ? "the buyer's daily buying limit" : 'You have PKR 100 left'),
    })
    expect(st.saved).toBeNull()
  })
})
