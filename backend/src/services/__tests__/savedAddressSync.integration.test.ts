import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import type { PrismaClient } from '@prisma/client'

/** The saved-address change against a real Postgres. Skipped unless TEST_DATABASE_URL is set; local databases only. */
const url = process.env.TEST_DATABASE_URL
const host = url ? (() => { try { return new URL(url).hostname } catch { return '' } })() : ''
if (url && !['localhost', '127.0.0.1', '::1'].includes(host)) throw new Error(`Refusing to run integration tests against non-local database host "${host}"`)

const h = vi.hoisted(() => ({ client: null as unknown, notes: [] as string[] }))
vi.mock('../../lib/prisma', async () => {
  const { PrismaClient: P } = await import('@prisma/client')
  h.client = process.env.TEST_DATABASE_URL ? new P({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } }) : null
  return { db: h.client }
})
vi.mock('../../lib/redis', () => ({ redis: {} }))
vi.mock('../../lib/notify', () => ({ notify: (to: string) => { h.notes.push(to) } }))
vi.mock('../chatThread.service', () => ({ bumpThreadForTradeStep: vi.fn() }))

import { deleteSavedAddress, updateSavedAddress } from '../wallet.service'
import { currentListingAddress } from '../savedAddressSync.service'

const OLD = '0x' + '1'.repeat(40), NEW = '0x' + '2'.repeat(40), NEXT = '0x' + '3'.repeat(40)

describe.skipIf(!url)('changing a saved address against a real database', () => {
  const db = () => h.client as PrismaClient
  const tag = Math.random().toString(36).slice(2, 8)
  const symbol = `T${tag}`.toUpperCase()
  const id = { buyer: '', seller: '', token: '', merchant: '', listing: '', saved: '' }
  let n = 0

  beforeAll(async () => {
    const user = async (k: string) => (await db().user.create({ data: { email: `${k}-${tag}@example.test`, fullName: k, username: `${k}_${tag}`, passwordHash: 'x', isEmailVerified: true } as never })).id
    id.buyer = await user('buyer'); id.seller = await user('seller')
    id.token = (await db().ctmToken.create({ data: { name: symbol, symbol, slug: tag, network: 'App', description: 'x', settlementType: 'MANUAL' } as never })).id
    id.merchant = (await db().ctmMerchantProfile.create({ data: { userId: id.buyer } })).id
    id.listing = (await db().ctmListing.create({
      data: { merchantProfileId: id.merchant, tokenId: id.token, side: 'buy', status: 'active', pricePerUnit: 5, totalAmount: 1000, availableAmount: 1000, minOrderTokens: 1, maxOrderTokens: 1000, settlementNote: '', paymentMethods: [], settlementType: 'MANUAL', settlementMethod: OLD } as never,
    })).id
    id.saved = (await db().savedAddress.create({ data: { userId: id.buyer, coin: symbol, network: 'CTM', address: NEW, label: 'Mine' } })).id
    // The edit that was made before listings followed the address book.
    await db().auditLog.create({ data: { actorId: id.buyer, action: 'SAVED_ADDRESS_EDITED', targetType: 'SavedAddress', targetId: id.saved, metadata: { coin: symbol, network: 'CTM', before: { address: OLD }, after: { address: NEW } } } })
  })
  afterAll(async () => {
    await db().ctmTradeMessage.deleteMany({ where: { trade: { tokenId: id.token } } })
    await db().ctmTrade.deleteMany({ where: { tokenId: id.token } })
    await db().ctmListing.deleteMany({ where: { tokenId: id.token } })
    await db().ctmMerchantProfile.deleteMany({ where: { id: id.merchant } })
    await db().ctmToken.delete({ where: { id: id.token } })
    await db().auditLog.deleteMany({ where: { actorId: id.buyer } })
    await db().savedAddress.deleteMany({ where: { userId: id.buyer } })
    await db().user.deleteMany({ where: { id: { in: [id.buyer, id.seller] } } })
    await db().$disconnect()
  })
  const trade = (status: string) => db().ctmTrade.create({
    data: { displayRef: `T-${tag}-${++n}`, listingId: id.listing, buyerId: id.buyer, sellerId: id.seller, tokenId: id.token, settlementType: 'MANUAL', tokenAmount: 10, pricePerUnit: 5, fiatAmount: 50, paymentMethod: 'x', settlementMethod: NEW, buyerSettlementId: NEW, takerFirst: true, status, expiresAt: new Date(Date.now() + 1e6) } as never,
  })

  it('repairs a listing left on the old address when the same address is saved again', async () => {
    expect(await updateSavedAddress(id.buyer, id.saved, { label: 'Mine', address: NEW })).toMatchObject({ updatedListings: 1 })
    expect((await db().ctmListing.findUniqueOrThrow({ where: { id: id.listing } })).settlementMethod).toBe(NEW)
  })

  it('corrects a listing that is still stale when a trade opens', async () => {
    await db().ctmListing.update({ where: { id: id.listing }, data: { settlementMethod: OLD } })
    expect(await currentListingAddress(id.buyer, { id: id.listing, settlementMethod: OLD, token: { symbol } })).toBe(NEW)
    expect((await db().ctmListing.findUniqueOrThrow({ where: { id: id.listing } })).settlementMethod).toBe(NEW)
  })

  it('moves the unsent trade, keeps the one being sent, and blocks removal', async () => {
    const unsent = await trade('awaiting_payment'), sending = await trade('payment_uploaded')
    expect(await updateSavedAddress(id.buyer, id.saved, { address: NEXT })).toMatchObject({ updatedListings: 1, updatedTrades: 1, warnedTrades: 1 })
    const at = async (t: string) => (await db().ctmTrade.findUniqueOrThrow({ where: { id: t } })).buyerSettlementId
    expect(await at(unsent.id)).toBe(NEXT)
    expect(await at(sending.id)).toBe(NEW)
    expect(await db().ctmTradeMessage.count({ where: { tradeId: { in: [unsent.id, sending.id] } } })).toBe(2)
    expect(h.notes.filter((to) => to === id.seller)).toHaveLength(2)
    await expect(deleteSavedAddress(id.buyer, id.saved)).rejects.toMatchObject({ code: 'ADDRESS_IN_USE' })
  })
})
