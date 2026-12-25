import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const m = vi.hoisted(() => ({ saved: [] as Row[], logs: [] as Row[], ads: [] as Row[], ctm: [] as Row[], reqBids: [] as Row[], listBids: [] as Row[], ctmTrades: [] as Row[], trades: [] as Row[], tradeLogs: [] as Row[], messages: [] as Row[], notes: [] as string[][], raced: false, writes: [] as string[], where: {} as Row }))

vi.mock('../../lib/prisma', () => {
  const table = (name: string, rows: () => Row[]) => ({
    findMany: async (a: Row) => { m.where[name] = a.where; return rows() },
    findFirst: async (a: Row) => rows().find((r) => r.id === a.where.id && r.userId === a.where.userId) ?? null,
    update: (a: Row) => ({ name, id: a.where.id, data: a.data }),
    create: (a: Row) => ({ name, id: 'new', data: a.data }),
    updateMany: (a: Row) => ({ name, id: a.where.id, data: a.data, where: a.where, count: m.raced ? 0 : 1 }),
  })
  return {
    db: {
      savedAddress: { ...table('saved', () => m.saved), findMany: async (a: Row) => m.saved.filter((s) => s.coin === a.where.coin && s.network === a.where.network) },
      auditLog: { ...table('logs', () => m.logs), findMany: async (a: Row) => (a.where.targetType === 'SavedAddress' ? m.logs : m.tradeLogs), create: (a: Row) => { m.tradeLogs.push({ targetId: a.data.targetId, metadata: a.data.metadata }); return { name: 'audit', id: a.data.targetId, data: {} } } },
      ctmTrade: { ...table('ctmTrade', () => m.ctmTrades), findMany: async (a: Row) => (a.where.sellerId ? m.ctmTrades.filter((t) => t.usdtDeliveryAddress) : m.ctmTrades) },
      trade: table('trade', () => m.trades),
      ctmTradeMessage: { create: async (a: Row) => { m.messages.push(a.data) } },
      tradeMessage: { create: async (a: Row) => { m.messages.push(a.data) } },
      ad: table('ad', () => m.ads),
      ctmListing: table('ctm', () => m.ctm),
      ctmBid: table('ctmBid', () => m.reqBids),
      ctmListingBid: table('ctmListingBid', () => m.listBids),
      $transaction: async (ops: Row[]) => { m.writes = ops.map((o) => `${o.name}:${o.id}`); return ops.map((o) => ('count' in o ? { count: o.count } : { id: o.id, ...o.data })) },
    },
  }
})
vi.mock('../../lib/notify', () => ({ notify: (to: string, type: string, title: string) => { m.notes.push([to, type, title]) } }))
vi.mock('../chatThread.service', () => ({ bumpThreadForTradeStep: vi.fn() }))
vi.mock('../blockchainVerification.service', () => ({ HARD_REJECT_STATUSES: ['mismatch_receiver', 'mismatch_amount', 'not_found', 'pending', 'failed', 'reverted'] }))
vi.mock('../../lib/redis', () => ({ redis: {} }))
vi.mock('../../lib/env', () => ({ env: {} }))
vi.mock('../../lib/audit', () => ({ recordAuditLog: vi.fn(async () => {}) }))
vi.mock('../../lib/blockedAddresses', () => ({ assertAddressAllowed: vi.fn() }))
vi.mock('../../lib/payoutGuard', () => ({ assertPayoutsOpen: vi.fn(), checkWithdrawalPattern: vi.fn() }))
vi.mock('../../lib/withdrawal.sender', () => ({ sendWithdrawalOnChain: vi.fn() }))
vi.mock('../../lib/tradingHold', () => ({ assertFeatureAllowed: vi.fn() }))
vi.mock('../chainRegistry.service', () => ({ getChainByNetworkLabel: vi.fn(), isEvmNetwork: vi.fn() }))
vi.mock('../depositAddress.service', () => ({ getOrCreateEvmDepositAddress: vi.fn(), getOrCreateAptosDepositAddress: vi.fn() }))
vi.mock('../platformFlags.service', () => ({ getNumberConfig: vi.fn() }))
vi.mock('../withdrawal-risk.service', () => ({ assessWithdrawalRisk: vi.fn(), getWithdrawalTierConfig: vi.fn() }))
vi.mock('../email.service', () => ({ sendWithdrawalEmail: vi.fn(), sendWithdrawalConfirmationEmail: vi.fn() }))

import { addSavedAddress, deleteSavedAddress, updateSavedAddress } from '../wallet.service'
import { currentListingAddress, planAddressSync } from '../savedAddressSync.service'
import { db } from '../../lib/prisma'
import { verifyAnyTradeAddress } from '../tradeAddressChange.service'

const RUBI = { symbol: 'RUBI', addressRegex: '^R[a-z0-9]+$', addressExample: 'Rabc1' }
const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40), C = '0x' + 'c'.repeat(40)
const rubi = (address: string, id = 's1') => ({ id, userId: 'u', coin: 'RUBI', network: 'CTM', address, label: 'Rubi' })
const usdt = (network: string, address: string, id = 's1') => ({ id, userId: 'u', coin: 'USDT', network, address, label: 'x' })
const buy = (id: string, settlementMethod: string) => ({ id, settlementMethod, tokenDeliveryType: 'blockchain', token: RUBI })
const edited = (targetId: string, before: string, base: Row = { coin: 'RUBI', network: 'CTM' }) => ({ targetId, metadata: { ...base, before: { address: before } } })
const removed = (address: string) => ({ targetId: 'gone', metadata: { coin: 'RUBI', network: 'CTM', address } })

beforeEach(() => { Object.assign(m, { saved: [], logs: [], ads: [], ctm: [], reqBids: [], listBids: [], ctmTrades: [], trades: [], tradeLogs: [], messages: [], notes: [], raced: false, writes: [], where: {} }) })

describe('changing a saved address', () => {
  it('moves every live listing and open bid that used the old one, and nothing else', async () => {
    m.saved = [rubi('Rold1')]
    m.ctm = [buy('l1', 'Rold1'), buy('l2', ' Rold1 '), buy('l3', 'Rsomeoneelse')]
    m.reqBids = [{ id: 'b1', buyerSettlementId: 'Rold1', request: { token: RUBI } }]
    m.listBids = [{ id: 'b2', buyerSettlementId: 'Rold1', listing: { tokenDeliveryType: 'blockchain', token: RUBI } }]
    const r = await updateSavedAddress('u', 's1', { address: 'Rnew1' })
    expect(r).toMatchObject({ address: 'Rnew1', updatedListings: 2, updatedBids: 2 })
    expect(m.writes).toEqual(['saved:s1', 'ctm:l1', 'ctm:l2', 'ctmBid:b1', 'ctmListingBid:b2'])
    expect(m.where.ctm).toMatchObject({ merchantProfile: { userId: 'u' }, side: 'buy' })
    expect(m.where.ctmBid).toMatchObject({ bidderId: 'u' })
  })

  it('repairs listings left behind by an earlier change when the address is simply saved again', async () => {
    m.saved = [rubi('Rnew1')]; m.logs = [edited('s1', 'Rold1')]; m.ctm = [buy('l1', 'Rold1')]
    expect(await updateSavedAddress('u', 's1', { label: 'Rubi' })).toMatchObject({ updatedListings: 1 })
  })

  it('refuses an address that does not fit the token, and changes nothing', async () => {
    m.saved = [rubi('Rold1')]; m.ctm = [buy('l1', 'Rold1')]
    await expect(updateSavedAddress('u', 's1', { address: '0300 1234567' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
    expect(m.writes).toEqual([])
  })

  it('checks the format of USDT addresses on edit', async () => {
    m.saved = [usdt('BEP20', A)]
    await expect(updateSavedAddress('u', 's1', { address: 'hello' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' })
  })

  it('changes only the matching destination of a USDT ad and keeps the primary address in step', async () => {
    m.saved = [usdt('BEP20', A)]
    m.ads = [
      { id: 'a1', network: 'BEP20', networks: ['BEP20'], tokenDeliveryTypes: ['wallet_blockchain', 'Binance'], settlementMethod: A, settlementDestinations: [{ method: 'wallet_blockchain', network: 'BEP20', address: A }, { method: 'Binance', network: null, address: '12345678' }] },
      { id: 'a2', network: 'BEP20', networks: [], tokenDeliveryTypes: [], settlementMethod: A.toUpperCase().replace('0X', '0x'), settlementDestinations: null },
      { id: 'a3', network: 'Polygon', networks: ['Polygon'], tokenDeliveryTypes: [], settlementMethod: A, settlementDestinations: [{ method: 'wallet_blockchain', network: 'Polygon', address: A }] },
    ]
    m.ctm = [{ id: 'l1', usdtSettlementDestinations: [{ method: 'BEP20', address: A, label: 'Main' }, { method: 'OKX', address: '999' }] }]
    const plan = await planAddressSync('u', m.saved[0] as never, B)
    expect(plan.listings).toBe(3)
    const w = plan.writes as unknown as Row[]
    expect(w.map((x) => x.id)).toEqual(['a1', 'a2', 'l1'])
    expect(w[0]!.data).toEqual({ settlementMethod: B, settlementDestinations: [{ method: 'wallet_blockchain', network: 'BEP20', address: B }, { method: 'Binance', network: null, address: '12345678' }] })
    expect(w[2]!.data.usdtSettlementDestinations).toEqual([{ method: 'BEP20', address: B, label: 'Main' }, { method: 'OKX', address: '999' }])
  })

  it('leaves an address alone while it is still saved under another entry', async () => {
    m.saved = [usdt('BEP20', C), usdt('BEP20', A, 's2')]
    m.logs = [edited('s1', A, { coin: 'USDT', network: 'BEP20' })]
    m.ads = [{ id: 'a1', network: 'BEP20', networks: [], tokenDeliveryTypes: [], settlementMethod: A, settlementDestinations: null }]
    expect((await planAddressSync('u', m.saved[0] as never, B)).listings).toBe(0)
  })
})

describe('removing an address and adding the new one', () => {
  it('counts as a change when it is the only address saved for that token', async () => {
    m.logs = [removed('Rold1')]; m.ctm = [buy('l1', 'Rold1')]
    expect(await addSavedAddress('u', { coin: 'RUBI', network: 'CTM', address: 'Rnew1', label: 'x' })).toMatchObject({ updatedListings: 1 })
  })
  it('does nothing when another address is saved, or the new one does not fit', async () => {
    m.logs = [removed('Rold1')]; m.ctm = [buy('l1', 'Rold1')]
    expect(await addSavedAddress('u', { coin: 'RUBI', network: 'CTM', address: 'me@mail.com', label: 'x' })).toMatchObject({ updatedListings: 0 })
    expect(await addSavedAddress('u', { coin: 'RUBI', network: 'CTM', address: '12345', label: 'x' })).toMatchObject({ updatedListings: 0 })
    m.saved = [rubi('Rother', 's9')]
    expect(await addSavedAddress('u', { coin: 'RUBI', network: 'CTM', address: 'Rnew1', label: 'x' })).toMatchObject({ updatedListings: 0 })
  })
})

describe('open trades when the receiving address changes', () => {
  const trade = (status: string, extra: Row = {}) => ({ id: 't1', tradeRef: 'ref1', displayRef: 'CTM-1', sellerId: 'seller', status, disputeResumeStatus: null, takerFirst: true, buyerSettlementId: 'Rold1', token: RUBI, listing: { tokenDeliveryType: null }, ...extra })
  const change = () => updateSavedAddress('u', 's1', { address: 'Rnew1' })
  beforeEach(() => { m.saved = [rubi('Rold1')] })

  it('moves a trade nobody is sending for yet, and tells the seller', async () => {
    m.ctmTrades = [trade('awaiting_payment')]
    expect(await change()).toMatchObject({ address: 'Rnew1', updatedTrades: 1, warnedTrades: 0 })
    expect(m.writes).toEqual(['saved:s1', 'ctmTrade:t1', 'audit:t1'])
    expect(m.messages[0]!.message).toMatch(/Old: Rold1\nNew: Rnew1/)
    expect(m.notes).toEqual([['seller', 'CTM_ADDRESS_CHANGED', 'Receiving address changed'], ['u', 'CTM_ADDRESS_CHANGED', 'Your receiving address changed']])
  })

  it('CTM-20261225-0002: once the seller is sending, keeps the address but alerts them at once', async () => {
    m.ctmTrades = [trade('payment_uploaded')]
    expect(await change()).toMatchObject({ updatedTrades: 0, warnedTrades: 1 })
    expect(m.writes).toEqual(['saved:s1', 'audit:t1'])
    expect(m.messages[0]!.message).toContain('after sending had started')
    expect(m.notes[0]![2]).toBe('Stop: receiving address changed')
    m.saved = [rubi('Rnew1')]; m.logs = [edited('s1', 'Rold1')]
    expect(await updateSavedAddress('u', 's1', { label: 'Renamed' })).toMatchObject({ warnedTrades: 0 }) // same address again: no second alert
    expect(m.notes).toHaveLength(2)
  })

  it('treats a trade that started sending in the same moment as already being sent', async () => {
    m.ctmTrades = [trade('awaiting_payment')]; m.raced = true
    expect(await change()).toMatchObject({ updatedTrades: 0, warnedTrades: 1 })
  })

  it('never moves a disputed trade, and ignores trades already proven or on another address', async () => {
    m.ctmTrades = [trade('disputed', { disputeResumeStatus: 'awaiting_payment' })]
    expect(await change()).toMatchObject({ updatedTrades: 0, warnedTrades: 1 })
    m.ctmTrades = [trade('payment_confirmed'), trade('awaiting_payment', { buyerSettlementId: 'Rother' })]
    expect(await change()).toMatchObject({ updatedTrades: 0, warnedTrades: 0 })
  })

  it('moves a classic trade right up to the moment the seller starts', async () => {
    m.ctmTrades = [trade('payment_confirmed', { takerFirst: false })]
    expect(await change()).toMatchObject({ updatedTrades: 1 })
  })

  it('covers USDT trades, on the matching network only, and sellers paid in USDT', async () => {
    m.saved = [usdt('BEP20', A)]
    const t = { id: 'x', orderRef: 'TRD-1', sellerId: 'seller', status: 'payment_pending', disputeResumeStatus: null, takerFirst: true, network: 'BEP20', buyerWalletAddress: `wallet_blockchain:${A}`, buyerDeliveryMethod: 'wallet_blockchain', buyerDeliveryAddress: A }
    m.trades = [t, { ...t, id: 'y', network: 'Polygon' }]
    m.ctmTrades = [trade('awaiting_payment', { id: 'z', takerFirst: false, buyerId: 'payer', usdtDeliveryMethod: 'BEP20', usdtDeliveryAddress: A, sellerPaymentSnapshot: { type: 'usdt', address: A } })]
    const plan = await planAddressSync('u', m.saved[0] as never, B)
    expect(plan.trades.map((c) => [c.id, c.receiver, c.senderId])).toEqual([['x', 'buyer', 'seller'], ['z', 'seller', 'payer']])
    expect((plan.trades[0]!.move as unknown as Row).data).toEqual({ buyerWalletAddress: `wallet_blockchain:${B}`, buyerDeliveryAddress: B })
    expect((plan.trades[1]!.move as unknown as Row).data).toEqual({ usdtDeliveryAddress: B, sellerPaymentSnapshot: { type: 'usdt', address: B } })
  })

  it('still accepts proof for the address the seller was shown, but not for a stranger', async () => {
    m.tradeLogs = [{ metadata: { from: 'Rold1', to: 'Rnew1' } }]
    const sentTo = (dest: string) => async (a: string) => ({ status: a === dest ? 'verified' : 'mismatch_receiver', message: '', details: {} }) as never
    expect((await verifyAnyTradeAddress('CtmTrade', 't1', 'Rnew1', sentTo('Rold1'))).status).toBe('verified')
    expect((await verifyAnyTradeAddress('CtmTrade', 't1', 'Rnew1', sentTo('Rthief'))).status).toBe('mismatch_receiver')
  })
})

describe('listings that still hold a replaced address', () => {
  const listing = (settlementMethod: string) => ({ id: 'l1', settlementMethod, token: { symbol: 'RUBI' } })
  it('opens the next trade on the new address', async () => {
    m.saved = [rubi('Rnew1')]; m.logs = [edited('s1', 'Rold1')]
    vi.spyOn(db.savedAddress, 'findMany').mockResolvedValueOnce(m.saved as never)
    expect(await currentListingAddress('u', listing('Rold1'))).toBe('Rnew1')
  })
  it('leaves an address that was typed by hand and never replaced', async () => {
    m.saved = [rubi('Rnew1')]; m.logs = [edited('s1', 'Rold1')]
    vi.spyOn(db.savedAddress, 'findMany').mockResolvedValueOnce(m.saved as never)
    expect(await currentListingAddress('u', listing('Rtyped'))).toBe('Rtyped')
  })
})

describe('removing a saved address', () => {
  it('is refused while a live listing or an unsent trade still pays to it', async () => {
    m.saved = [rubi('Rold1')]; m.ctm = [buy('l1', 'Rold1')]
    await expect(deleteSavedAddress('u', 's1')).rejects.toMatchObject({ code: 'ADDRESS_IN_USE' })
    m.ctm = []; m.ctmTrades = [{ id: 't1', tradeRef: 'r', displayRef: 'CTM-1', sellerId: 's', status: 'awaiting_payment', takerFirst: true, buyerSettlementId: 'Rold1', token: RUBI, listing: null }]
    await expect(deleteSavedAddress('u', 's1')).rejects.toMatchObject({ code: 'ADDRESS_IN_USE' })
  })
})
