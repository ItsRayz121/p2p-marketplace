import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { PrismaClient } from '@prisma/client'

/**
 * Real-database checks for two background sweeps: which chats the support idle-close closes, and which users a
 * scheduled portfolio run visits. Skipped unless TEST_DATABASE_URL is set; refuses any non-local database.
 */
const url = process.env.TEST_DATABASE_URL
const host = url ? (() => { try { return new URL(url).hostname } catch { return '' } })() : ''
if (url && !['localhost', '127.0.0.1', '::1'].includes(host)) throw new Error(`Refusing to run integration tests against non-local database host "${host}"`)

const h = vi.hoisted(() => ({ client: null as unknown, queries: 0 }))
vi.mock('../../lib/prisma', async () => {
  const { PrismaClient: P } = await import('@prisma/client')
  if (!process.env.TEST_DATABASE_URL) return { db: null }
  const client = new P({ datasources: { db: { url: process.env.TEST_DATABASE_URL } }, log: [{ emit: 'event', level: 'query' }] })
  client.$on('query', () => { h.queries += 1 })
  h.client = client
  return { db: client }
})
vi.mock('../../lib/env', () => ({ env: { NODE_ENV: 'test', CNIC_HASH_SECRET: 'integration-test-cnic-0123456789abc' } }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../platformFlags.service', () => ({ getStringConfig: async (k: string, d: string) => (k === 'rate_USDT_PKR' ? '280' : d), getBoolConfig: async () => true }))

import { runSupportIdleClose } from '../../jobs/supportIdleClose.job'
import { runPortfolioSnapshots } from '../portfolioSnapshot.service'

describe.skipIf(!url)('background sweeps against a real database', () => {
  const db = () => h.client as PrismaClient
  const tag = Math.random().toString(36).slice(2, 8)
  const made: string[] = []
  const MIN = 60_000
  const ago = (min: number) => new Date(Date.now() - min * MIN)
  const mkUser = async (k: string) => {
    const u = await db().user.create({ data: { email: `${k}-${tag}@example.test`, fullName: k, username: `${k}_${tag}`, passwordHash: 'x', isEmailVerified: true } as never })
    made.push(u.id)
    return u.id
  }

  beforeAll(async () => { await db().$connect() })
  afterAll(async () => {
    const mine = { where: { userId: { in: made } } }
    await db().portfolioSnapshot.deleteMany(mine)
    await db().portfolioOpeningHolding.deleteMany(mine)
    await db().portfolioTrackingPeriod.deleteMany(mine)
    await db().portfolioEvent.deleteMany(mine)
    await db().portfolioAsset.deleteMany(mine)
    await db().supportConversation.deleteMany(mine)
    await db().user.deleteMany({ where: { id: { in: made } } })
    await db().$disconnect()
  })

  it('support: closes only idle chats whose newest message is ours', async () => {
    const userId = await mkUser('support')
    const chat = async (lastMin: number, senders: string[], status = 'open') => (await db().supportConversation.create({
      data: { userId, status, lastMessageAt: ago(lastMin), messages: { create: senders.map((sender, i) => ({ sender, body: 'x', createdAt: ago(lastMin + senders.length - 1 - i) })) } },
    })).id
    const c = {
      adminLast: await chat(11, ['user', 'admin']),
      systemLast: await chat(60, ['user', 'admin', 'system']),
      userWaiting: await chat(600, ['admin', 'system', 'user']), // a pending question must never be closed
      tooRecent: await chat(9, ['user', 'admin']), // also proves the cutoff is compared in UTC
      noMessages: await chat(60, []),
    }
    await runSupportIdleClose()
    const status = async (id: string) => (await db().supportConversation.findUniqueOrThrow({ where: { id } })).status
    expect(await status(c.adminLast)).toBe('closed')
    expect(await status(c.systemLast)).toBe('closed')
    expect(await status(c.userWaiting)).toBe('open')
    expect(await status(c.tooRecent)).toBe('open')
    expect(await status(c.noMessages)).toBe('open')
  })

  it('support: the cutoff does not depend on the database session time zone', async () => {
    const [row] = await db().$queryRaw<Array<{ same: boolean }>>`SELECT (${'2026-12-21T10:00:00.000Z'}::timestamp = timestamp '2026-12-21 10:00:00') AS same`
    expect(row!.same).toBe(true)
  })

  it('portfolio: skips accounts that hold nothing and still records everyone who might', async () => {
    const period = async (userId: string) => (await db().portfolioTrackingPeriod.create({ data: { userId, version: 1, reason: 'new_portfolio', startedAt: ago(5000), timezone: 'Asia/Karachi', reconciliation: {} } })).id
    const point = (userId: string, periodId: string, heldCount: number, min = 400) => db().portfolioSnapshot.create({ data: { userId, periodId, takenAt: ago(min), bucket: ago(min), heldCount, pricedCount: 0, trigger: 'schedule' } })
    const asset = async (userId: string) => (await db().portfolioAsset.create({ data: { userId, name: 'T' } })).id
    const buy = (userId: string, assetId: string, extra = {}) => db().portfolioEvent.create({ data: { userId, assetId, type: 'BUY', occurredAt: ago(300), quantity: '1', consideration: '10', fee: '0', quote: 'PKR', ...extra } })

    // Accounts with nothing: 1 earlier point holding nothing, no entries.
    const empty: string[] = []
    for (let i = 0; i < 30; i++) { const u = await mkUser(`e${i}`); await point(u, await period(u), 0); empty.push(u) }

    const first = await mkUser('first'); await period(first) // no point yet: gets its first
    const holder = await mkUser('holder'); await point(holder, await period(holder), 0); await buy(holder, await asset(holder))
    const sold = await mkUser('sold'); await point(sold, await period(sold), 1) // last point held something: needs the closing one
    const baseline = await mkUser('baseline')
    const bp = await period(baseline); await point(baseline, bp, 0)
    await db().portfolioOpeningHolding.create({ data: { periodId: bp, userId: baseline, assetId: await asset(baseline), quantity: '3', lots: [{ eventId: 'x', acquiredAt: ago(9000).toISOString(), qty: '3', basisPkr: '30', basisUsdt: null, zeroCost: false }] } })
    const voided = await mkUser('voided'); await point(voided, await period(voided), 0); await buy(voided, await asset(voided), { voidedAt: new Date() })

    const count = (userId: string) => db().portfolioSnapshot.count({ where: { userId } })
    h.queries = 0
    const r = await runPortfolioSnapshots()
    const used = h.queries
    expect(r.failed).toBe(0)
    for (const u of [holder, sold, baseline]) expect(await count(u)).toBe(2)
    expect(await count(first)).toBe(1)
    for (const u of [...empty, voided]) expect(await count(u)).toBe(1)
    expect(r.users).toBeLessThan(30)
    expect(used).toBeLessThan(30 * 8) // the empty accounts alone used to cost more than this
    console.log(`portfolio run: ${r.users} users visited, ${used} queries`)
  })
})
