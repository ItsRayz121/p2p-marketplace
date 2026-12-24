import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ store: new Map<string, string>(), seen: new Set<string>(), posts: vi.fn(), notif: vi.fn(), news: vi.fn(), site: vi.fn() }))
vi.mock('../adminNotification.service', () => ({ createAdminNotif: h.notif }))
vi.mock('../topicNews.service', () => ({ getNews: h.news }))
vi.mock('../../lib/searchConsole', () => ({ getSiteSearches: h.site }))
vi.mock('../../lib/prisma', () => ({ db: { ctmToken: { findMany: vi.fn(async () => [{ name: 'Sidra Chain', symbol: 'SDA' }]) }, blogPost: { findMany: h.posts } } }))
vi.mock('../../lib/redis', () => ({ redis: {
  get: vi.fn(async (k: string) => h.store.get(k) ?? null),
  set: vi.fn(async (k: string, v: string, ...rest: unknown[]) => { if (rest.includes('NX') && h.store.has(k)) return null; h.store.set(k, v); return 'OK' }),
  smembers: vi.fn(async () => [...h.seen]), sadd: vi.fn(async (_k: string, ...v: string[]) => v.forEach((x) => h.seen.add(x))), expire: vi.fn(),
} }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

import { aboutToken, covers, digestDay, getTopicIdeas, runTopicDigest } from '../topicIdeas.service'

const answer = (list: string[]) => new Response(JSON.stringify(['q', list]))
beforeEach(() => { h.store.clear(); h.seen.clear(); h.notif.mockReset(); h.posts.mockResolvedValue([]); h.news.mockResolvedValue([]); h.site.mockResolvedValue({ status: 'not_connected' }) })
afterEach(() => vi.unstubAllGlobals())

describe('covers', () => {
  it('needs every meaningful word', () => {
    expect(covers('how to sell usdt', ['How to Sell USDT Safely', null])).toBe(true)
    expect(covers('sell usdt in dubai', ['How to Sell USDT Safely', null])).toBe(false)
    expect(covers('how to', ['How to Sell USDT'])).toBe(false)
  })
})

it('does not credit words spread over different fields', () => expect(covers('sell usdt', ['How to Sell RUBI', 'usdt price'])).toBe(false))
it('keeps token searches and drops everyday words', () => {
  expect(aboutToken('ink price for epson printer', 'Ink')).toBe(false)
  expect(aboutToken('ink coin price', 'Ink')).toBe(true)
  expect(aboutToken('sidra chain price today', 'Sidra Chain')).toBe(true)
})

describe('getTopicIdeas', () => {
  it('merges countries, drops cheating searches, marks covered ones and saves the list', async () => {
    const f = vi.fn(async () => answer(['Sell USDT Safely', 'flash usdt sender bot', 'usdt rate now']))
    vi.stubGlobal('fetch', f)
    h.posts.mockResolvedValue([{ id: 'p', title: 'How to Sell USDT Safely', slug: 's', metaTitle: null, focusKeyword: null }])
    const { ideas } = await getTopicIdeas()
    expect(ideas.map((i) => i.query).sort()).toEqual(['sell usdt safely', 'usdt rate now'])
    expect(ideas[0]!.countries).toHaveLength(5)
    expect(ideas.find((i) => i.query === 'sell usdt safely')!.coveredBy?.id).toBe('p')
    expect(ideas.find((i) => i.query === 'usdt rate now')!.coveredBy).toBeNull()
    const calls = f.mock.calls.length
    await getTopicIdeas()
    expect(f.mock.calls.length).toBe(calls)
  })
  it('does not save a list when Google mostly fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down') }))
    await expect(getTopicIdeas()).rejects.toMatchObject({ statusCode: 503 })
    expect(h.store.has('blog:topic-ideas')).toBe(false)
  })
})

describe('digest', () => {
  const MON = new Date('2026-12-28T05:00:00Z') // Monday 10:00 in Pakistan
  it('runs on Monday and Thursday from 9:00 Pakistan time', () => {
    expect(digestDay(MON)).toBe('2026-12-28')
    expect(digestDay(new Date('2026-12-28T03:59:00Z'))).toBeNull()
    expect(digestDay(new Date('2026-12-29T05:00:00Z'))).toBeNull()
    expect(digestDay(new Date('2026-12-31T04:00:00Z'))).toBe('2026-12-31')
    expect(digestDay(new Date('2026-12-30T20:00:00Z'))).toBeNull() // Thursday 1:00 there
  })
  it('sends one message a day and names only searches not seen before', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer(['usdt rate now', 'usdt new rule'])))
    h.seen.add('usdt rate now')
    await runTopicDigest(MON); await runTopicDigest(MON)
    expect(h.notif).toHaveBeenCalledOnce()
    expect(h.notif.mock.calls[0]![0]).toMatchObject({ title: 'Blog topics: 1 new search, 0 headlines', telegram: true })
    expect(h.notif.mock.calls[0]![0].body).toContain('- usdt new rule')
    expect(h.notif.mock.calls[0]![0].body).not.toContain('usdt rate now')
  })
  it('stays silent when Google is down, and on other days', async () => {
    const f = vi.fn(async () => { throw new Error('down') }); vi.stubGlobal('fetch', f)
    await runTopicDigest(new Date('2026-12-29T05:00:00Z')); expect(f).not.toHaveBeenCalled()
    await runTopicDigest(MON); expect(h.notif).not.toHaveBeenCalled()
  })
})
