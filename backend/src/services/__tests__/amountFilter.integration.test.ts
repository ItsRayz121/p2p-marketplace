import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import type { PrismaClient } from '@prisma/client'

/** The Amount filter of both markets against a real Postgres. Skipped unless TEST_DATABASE_URL is set; local databases only. */
const url = process.env.TEST_DATABASE_URL
const host = url ? (() => { try { return new URL(url).hostname } catch { return '' } })() : ''
if (url && !['localhost', '127.0.0.1', '::1'].includes(host)) throw new Error(`Refusing to run integration tests against non-local database host "${host}"`)

const h = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('../../lib/prisma', async () => {
  const { PrismaClient: P } = await import('@prisma/client')
  h.client = process.env.TEST_DATABASE_URL ? new P({ datasources: { db: { url: process.env.TEST_DATABASE_URL } } }) : null
  return { db: h.client }
})
vi.mock('../../lib/redis', () => ({ redis: { get: async () => null, set: async () => 'OK', mget: async (...k: string[]) => k.map(() => null) } }))
vi.mock('../../lib/notify', () => ({ notify: vi.fn() }))

import { getListings } from '../../ctm/ctm.listing.service'
import { getAds } from '../marketplace.service'

describe.skipIf(!url)('amount filter against a real database', () => {
  const db = () => h.client as PrismaClient
  const tag = Math.random().toString(36).slice(2, 8)
  let user = '', token = '', merchant = ''

  beforeAll(async () => {
    user = (await db().user.create({ data: { email: `amt-${tag}@example.test`, fullName: 'Amt', username: `amt_${tag}`, passwordHash: 'x', isEmailVerified: true } as never })).id
    token = (await db().ctmToken.create({ data: { name: tag, symbol: `A${tag}`.toUpperCase(), slug: tag, network: 'App', description: 'x', settlementType: 'MANUAL' } as never })).id
    merchant = (await db().ctmMerchantProfile.create({ data: { userId: user } })).id
    // Worth PKR 5–50, 500–5,000 and 10,000–100,000 per trade.
    for (const [price, min, max] of [[0.5, 10, 100], [5, 100, 1000], [100, 100, 1000]] as const) {
      await db().ctmListing.create({ data: { merchantProfileId: merchant, tokenId: token, side: 'sell', status: 'active', pricePerUnit: price, totalAmount: 1000, availableAmount: 1000, minOrderTokens: min, maxOrderTokens: max, settlementNote: '', paymentMethods: [], settlementType: 'MANUAL', settlementMethod: 'x' } as never })
    }
    for (const [min, max] of [[1, 50], [200, 5000]] as const) {
      await db().ad.create({ data: { userId: user, side: 'sell', coin: 'USDT', network: 'BEP20', priceType: 'fixed', price: 290, totalAmount: 5000, availableAmount: 5000, minOrder: min, maxOrder: max, paymentMethods: [], tradeWindow: 15, terms: '', status: 'active' } as never })
    }
  })
  afterAll(async () => {
    await db().ad.deleteMany({ where: { userId: user } })
    await db().ctmListing.deleteMany({ where: { tokenId: token } })
    await db().ctmMerchantProfile.deleteMany({ where: { id: merchant } })
    await db().ctmToken.delete({ where: { id: token } })
    await db().user.delete({ where: { id: user } })
    await db().$disconnect()
  })

  const prices = async (r: { minAmount?: number; maxAmount?: number }) => {
    const res = await getListings({ tokenId: token, ...r })
    expect(res.total).toBe(res.listings.length)
    return res.listings.map((l) => Number(l.pricePerUnit)).sort((a, b) => a - b)
  }
  it('token market: keeps listings whose PKR limits overlap the range', async () => {
    expect(await prices({})).toEqual([0.5, 5, 100])
    expect(await prices({ minAmount: 100, maxAmount: 6000 })).toEqual([5])
    expect(await prices({ minAmount: 5000 })).toEqual([5, 100])
    expect(await prices({ maxAmount: 500 })).toEqual([0.5, 5])
    expect(await prices({ minAmount: 60, maxAmount: 400 })).toEqual([])
  })

  const mins = async (r: { minAmount?: number; maxAmount?: number }) => (await getAds({ seller: `amt_${tag}`, ...r })).ads.map((a) => Number(a.minOrder)).sort((a, b) => a - b)
  it('USDT market: keeps ads whose limits overlap the range', async () => {
    expect(await mins({})).toEqual([1, 200])
    expect(await mins({ minAmount: 100 })).toEqual([200])
    expect(await mins({ maxAmount: 100 })).toEqual([1])
    expect(await mins({ minAmount: 60, maxAmount: 150 })).toEqual([])
  })
})
