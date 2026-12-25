import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const m = vi.hoisted(() => ({ saved: [] as Row[], logs: [] as Row[], ads: [] as Row[], ctm: [] as Row[], reqBids: [] as Row[], listBids: [] as Row[], writes: [] as string[], where: {} as Row }))

vi.mock('../../lib/prisma', () => {
  const table = (name: string, rows: () => Row[]) => ({
    findMany: async (a: Row) => { m.where[name] = a.where; return rows() },
    findFirst: async (a: Row) => rows().find((r) => r.id === a.where.id && r.userId === a.where.userId) ?? null,
    update: (a: Row) => ({ name, id: a.where.id, data: a.data }),
    create: (a: Row) => ({ name, id: 'new', data: a.data }),
  })
  return {
    db: {
      savedAddress: { ...table('saved', () => m.saved), findMany: async (a: Row) => m.saved.filter((s) => s.coin === a.where.coin && s.network === a.where.network) },
      auditLog: table('logs', () => m.logs),
      ad: table('ad', () => m.ads),
      ctmListing: table('ctm', () => m.ctm),
      ctmBid: table('ctmBid', () => m.reqBids),
      ctmListingBid: table('ctmListingBid', () => m.listBids),
      $transaction: async (ops: Row[]) => { m.writes = ops.map((o) => `${o.name}:${o.id}`); return ops.map((o) => ({ id: o.id, ...o.data })) },
    },
  }
})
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

import { addSavedAddress, updateSavedAddress } from '../wallet.service'
import { planAddressSync } from '../savedAddressSync.service'

const RUBI = { symbol: 'RUBI', addressRegex: '^R[a-z0-9]+$', addressExample: 'Rabc1' }
const A = '0x' + 'a'.repeat(40), B = '0x' + 'b'.repeat(40), C = '0x' + 'c'.repeat(40)
const rubi = (address: string, id = 's1') => ({ id, userId: 'u', coin: 'RUBI', network: 'CTM', address, label: 'Rubi' })
const usdt = (network: string, address: string, id = 's1') => ({ id, userId: 'u', coin: 'USDT', network, address, label: 'x' })
const buy = (id: string, settlementMethod: string) => ({ id, settlementMethod, tokenDeliveryType: 'blockchain', token: RUBI })
const edited = (targetId: string, before: string, base: Row = { coin: 'RUBI', network: 'CTM' }) => ({ targetId, metadata: { ...base, before: { address: before } } })
const removed = (address: string) => ({ targetId: 'gone', metadata: { coin: 'RUBI', network: 'CTM', address } })

beforeEach(() => { Object.assign(m, { saved: [], logs: [], ads: [], ctm: [], reqBids: [], listBids: [], writes: [], where: {} }) })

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
