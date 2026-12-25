import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const m = vi.hoisted(() => ({ trades: [] as Row[], ctm: [] as Row[], blocks: [] as Row[], channels: [] as Row[], queries: [] as Row[] }))

vi.mock('../../lib/prisma', () => ({
  db: {
    trade: { findMany: async (a: Row) => m.trades.filter((t) => t.status !== a.where.status.not) },
    ctmTrade: { findMany: async (a: Row) => m.ctm.filter((t) => !a.where.status.notIn.includes(t.status)) },
    blockedUser: { findMany: async () => m.blocks },
    channel: {
      findMany: async (a: Row) => {
        m.queries.push(a)
        const w = a.where
        return m.channels.filter((c) => c.visibility === w.visibility && (w.ownerId
          ? w.ownerId.in.includes(c.ownerId)
          : w.OR.some((o: Row) => (o.name ? c.name.toLowerCase() === o.name.equals.toLowerCase() : c.slug === o.slug))))
      },
    },
    channelMember: { findMany: async () => [] },
  },
}))
vi.mock('../platformRate.service', () => ({ getReferenceUserId: async () => 'boss' }))
vi.mock('../platformFlags.service', () => ({}))
vi.mock('../chatThread.service', () => ({}))
vi.mock('../blog.service', () => ({ slugify: (s: string) => s }))
vi.mock('../../lib/notify', () => ({ notify: vi.fn() }))
vi.mock('../../lib/upload', () => ({ assertCloudinaryUrl: vi.fn() }))
vi.mock('../../lib/logger', () => ({ logger: {} }))

import { searchChannelDirectory, suggestedChannels } from '../channel.service'

const channel = (ownerId: string, over: Row = {}) => ({ id: `c-${ownerId}`, ownerId, name: `${ownerId} rates`, slug: ownerId, visibility: 'public', members: [], messages: [], ...over })
const ids = async () => (await suggestedChannels('me')).map((c) => c.id)

beforeEach(() => { Object.assign(m, { trades: [], ctm: [], blocks: [], queries: [], channels: [channel('ali'), channel('sara'), channel('boss'), channel('stranger')] }) })

describe('suggestedChannels', () => {
  it('offers only trade partners, from both markets and either side', async () => {
    m.trades = [{ buyerId: 'me', sellerId: 'ali', status: 'payment_pending' }]
    m.ctm = [{ buyerId: 'sara', sellerId: 'me', status: 'completed' }]
    expect(await ids()).toEqual(['c-ali', 'c-sara'])
  })
  it('gives no exposure to dropped trades and falls back to the owner', async () => {
    m.trades = [{ buyerId: 'me', sellerId: 'ali', status: 'cancelled' }]
    m.ctm = [{ buyerId: 'me', sellerId: 'sara', status: 'expired' }]
    expect(await ids()).toEqual(['c-boss'])
  })
  it('never offers a blocked, private or already joined channel', async () => {
    m.trades = ['ali', 'sara'].map((sellerId) => ({ buyerId: 'me', sellerId, status: 'crypto_released' }))
    m.blocks = [{ blockerId: 'me', blockedId: 'ali' }]
    m.channels = [channel('ali'), channel('sara', { members: [{ id: 'x' }] }), channel('boss')]
    expect(await ids()).toEqual([])
    m.channels = [channel('ali'), channel('sara', { visibility: 'private' })]
    expect(await ids()).toEqual([])
  })
  it('does not offer the owner their own channel', async () => {
    expect(await suggestedChannels('boss')).toEqual([])
  })
  it('returns short post previews without the membership rows', async () => {
    m.channels = [channel('boss', { messages: [{ id: 'p', body: 'x'.repeat(500), createdAt: new Date() }] })]
    const [c] = await suggestedChannels('me')
    expect(c!.recentPosts[0]!.body).toHaveLength(160)
    expect(c).not.toHaveProperty('members')
  })
  it('leaves out banned and suspended owners', async () => {
    await suggestedChannels('me')
    expect(m.queries.every((q) => q.where.owner.isBanned === false && q.where.owner.isSuspended === false)).toBe(true)
  })
})

describe('searchChannelDirectory', () => {
  it('lists nothing without a name and ignores partial names', async () => {
    expect(await searchChannelDirectory('me', '')).toEqual([])
    expect(await searchChannelDirectory('me', 'rates')).toEqual([])
  })
  it('finds the exact name in any letter case', async () => {
    expect((await searchChannelDirectory('me', ' ALI Rates ')).map((c) => c.id)).toEqual(['c-ali'])
  })
})
