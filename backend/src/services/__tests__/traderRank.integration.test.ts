import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import type { PrismaClient } from '@prisma/client'

/** Market order and linked accounts against a real Postgres. Skipped unless TEST_DATABASE_URL is set; local databases only. */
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
import { getAllLinkedAccounts } from '../linkedAccounts.service'
import { getAds, getTopAds } from '../marketplace.service'

describe.skipIf(!url)('market order and linked accounts against a real database', () => {
  const db = () => h.client as PrismaClient
  const tag = Math.random().toString(36).slice(2, 8)
  const users: string[] = []
  let token = ''
  const addUser = async (name: string, over: Record<string, unknown> = {}) => {
    const u = await db().user.create({ data: { email: `${name}-${tag}@example.test`, fullName: name, username: `${name}_${tag}`, passwordHash: 'x', isEmailVerified: true, lastSeenAt: new Date(), ...over } as never })
    users.push(u.id)
    return u.id
  }

  beforeAll(async () => {
    token = (await db().ctmToken.create({ data: { name: tag, symbol: `R${tag}`.toUpperCase(), slug: `r${tag}`, network: 'App', description: 'x', settlementType: 'MANUAL' } as never })).id
    const sellers: Array<[string, number | null, Record<string, unknown>?]> = [
      ['g60', 60], ['g90', 90], ['fresh', null], ['g70', 70], ['g80', 80], ['away', 99, { lastSeenAt: new Date(Date.now() - 9 * 86_400_000) }],
    ]
    for (const [name, trust, over] of sellers) {
      const userId = await addUser(name, over)
      await db().tradeStats.create({ data: { userId, ...(trust === null ? {} : { totalTrades: 20, completedTrades: 19, completionRate: 0.95, avgRating: 4.8, trustScore: trust }) } })
      const merchantProfileId = (await db().ctmMerchantProfile.create({ data: { userId } })).id
      await db().ctmListing.create({ data: { merchantProfileId, tokenId: token, side: 'sell', status: 'active', pricePerUnit: 1, totalAmount: 10, availableAmount: 10, minOrderTokens: 1, maxOrderTokens: 10, settlementNote: '', paymentMethods: [], settlementType: 'MANUAL', settlementMethod: 'x' } as never })
      await db().ad.create({ data: { userId, side: 'sell', coin: 'USDT', network: 'BEP20', priceType: 'fixed', price: 290, totalAmount: 50, availableAmount: 50, minOrder: 1, maxOrder: 50, paymentMethods: [], tradeWindow: 15, terms: '', status: 'active' } as never })
    }
  })
  afterAll(async () => {
    await db().ad.deleteMany({ where: { userId: { in: users } } })
    await db().ctmListing.deleteMany({ where: { tokenId: token } })
    await db().ctmMerchantProfile.deleteMany({ where: { userId: { in: users } } })
    await db().ctmToken.delete({ where: { id: token } })
    await db().user.deleteMany({ where: { id: { in: users } } })
    await db().$disconnect()
  })

  const order = ['g90', 'g80', 'g70', 'fresh', 'g60', 'away']
  const short = (username: string) => username.replace(`_${tag}`, '')

  it('ranks both markets the same way, and pages do not overlap or skip', async () => {
    const ads = async (page: number) => { const r = await getAds({ seller: tag, page, limit: 4 }); expect(r.total).toBe(6); return r.ads.map((a) => short(a.seller.username)) }
    expect([...(await ads(1)), ...(await ads(2)), ...(await ads(3))]).toEqual(order)
    const ctm = async (page: number) => { const r = await getListings({ tokenId: token, page, limit: 4 }); expect(r.total).toBe(6); return r.listings.map((l) => short((l as never as { merchantProfile: { user: { username: string } } }).merchantProfile.user.username)) }
    expect([...(await ctm(1)), ...(await ctm(2))]).toEqual(order)
  })
  it('keeps newest first for the admin list and the Newest sort', async () => {
    const admin = await getAds({ seller: tag, newestFirst: true })
    expect(admin.ads.map((a) => short(a.seller.username))).toEqual(['away', 'g80', 'g70', 'fresh', 'g90', 'g60'])
    expect(admin.total).toBe(6)
    expect((await getListings({ tokenId: token, sortBy: 'createdAt' })).total).toBe(6)
  })
  it('gives one of the four home places to a new trader', async () => {
    const home = (await getTopAds()).usdt.filter((a) => a.seller.username.endsWith(tag)).map((a) => short(a.seller.username))
    expect(home).toEqual(['g90', 'g80', 'g70', 'fresh'])
  })

  it('lists real duplicates only: not web plus Telegram, not strangers behind Cloudflare', async () => {
    const tg = (n: number) => ({ email: `telegram_${tag}${n}@users.rupchain.invalid`, telegramId: BigInt(Math.floor(Math.random() * 1e12)) })
    const web1 = await addUser('one-web', { fullName: `One ${tag}`, registrationIp: '39.40.1.2' })
    await addUser('one-tg', { fullName: `one ${tag}`, registrationIp: '39.40.1.2', ...tg(1) })
    const cf = await addUser('cf-a', { fullName: `Cf ${tag}`, registrationIp: '172.69.111.138' })
    await addUser('cf-b', { fullName: `Cf ${tag}`, registrationIp: '172.69.111.138' })
    const dup = await addUser('dup-a', { fullName: `Dup ${tag}`, registrationIp: '39.40.1.3', kycLevel: 'enhanced' })
    const dup2 = await addUser('dup-b', { fullName: `Dup ${tag}`, registrationIp: '39.40.1.3' })
    const groups = await getAllLinkedAccounts()
    const members = groups.flatMap((g) => g.members)
    expect(members.some((m) => m.id === web1 || m.id === cf)).toBe(false)
    expect(groups.find((g) => g.members.some((m) => m.id === dup))!.members.map((m) => m.id).sort()).toEqual([dup, dup2].sort())
    expect(members.find((m) => m.id === dup)!.kycLevel).toBe('enhanced')
    expect(() => JSON.stringify(groups)).not.toThrow() // telegramId is a BigInt and must not leak out
    await db().user.update({ where: { id: web1 }, data: { tradingHold: true } })
    expect((await getAllLinkedAccounts()).flatMap((g) => g.members).some((m) => m.id === web1)).toBe(true)
  })
})
