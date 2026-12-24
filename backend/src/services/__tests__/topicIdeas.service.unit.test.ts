import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const h = vi.hoisted(() => ({ store: new Map<string, string>(), posts: vi.fn() }))
vi.mock('../../lib/prisma', () => ({ db: { ctmToken: { findMany: vi.fn(async () => [{ name: 'Sidra Chain', symbol: 'SDA' }]) }, blogPost: { findMany: h.posts } } }))
vi.mock('../../lib/redis', () => ({ redis: {
  get: vi.fn(async (k: string) => h.store.get(k) ?? null),
  set: vi.fn(async (k: string, v: string, ...rest: unknown[]) => { if (rest.includes('NX') && h.store.has(k)) return null; h.store.set(k, v); return 'OK' }),
} }))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

import { aboutToken, covers, getTopicIdeas } from '../topicIdeas.service'

const answer = (list: string[]) => new Response(JSON.stringify(['q', list]))
beforeEach(() => { h.store.clear(); h.posts.mockResolvedValue([]) })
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
