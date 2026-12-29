import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const m = vi.hoisted(() => ({ trades: [] as Row[], ctm: [] as Row[], blocks: [] as Row[], channels: [] as Row[], hidden: [] as string[], queries: [] as Row[] }))

vi.mock('../../lib/prisma', () => ({
  db: {
    trade: { findMany: async (a: Row) => m.trades.filter((t) => t.status === a.where.status) },
    ctmTrade: { findMany: async (a: Row) => m.ctm.filter((t) => t.status === a.where.status) },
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
    user: { findUnique: async () => ({ hiddenChannelIds: m.hidden }) },
  },
}))
vi.mock('../platformFlags.service', () => ({}))
vi.mock('../chatThread.service', () => ({}))
vi.mock('../blog.service', () => ({ slugify: (s: string) => s }))
vi.mock('../../lib/notify', () => ({ notify: vi.fn() }))
vi.mock('../../lib/upload', () => ({ assertCloudinaryUrl: vi.fn() }))
vi.mock('../../lib/logger', () => ({ logger: {} }))

import { searchChannelDirectory, suggestedChannels } from '../channel.service'

const channel = (ownerId: string, over: Row = {}) => ({ id: `c-${ownerId}`, ownerId, name: `${ownerId} rates`, slug: ownerId, visibility: 'public', members: [], messages: [], ...over })
const ids = async () => (await suggestedChannels('me')).map((c) => c.id)

beforeEach(() => { Object.assign(m, { trades: [], ctm: [], blocks: [], hidden: [], queries: [], channels: [channel('ali'), channel('sara'), channel('boss'), channel('stranger')] }) })

describe('suggestedChannels', () => {
  it('offers only trade partners, from both markets and either side', async () => {
    m.trades = [{ buyerId: 'me', sellerId: 'ali', status: 'crypto_released' }]
    m.ctm = [{ buyerId: 'sara', sellerId: 'me', status: 'completed' }]
    expect(await ids()).toEqual(['c-ali', 'c-sara'])
  })
  it('offers nobody until a trade is completed, and never falls back to someone else', async () => {
    m.trades = [{ buyerId: 'me', sellerId: 'ali', status: 'payment_pending' }]
    m.ctm = [{ buyerId: 'me', sellerId: 'sara', status: 'expired' }]
    expect(await ids()).toEqual([])
  })
  it('never offers a blocked, private or already joined channel', async () => {
    m.trades = ['ali', 'sara'].map((sellerId) => ({ buyerId: 'me', sellerId, status: 'crypto_released' }))
    m.blocks = [{ blockerId: 'me', blockedId: 'ali' }]
    m.channels = [channel('ali'), channel('sara', { members: [{ id: 'x' }] }), channel('boss')]
    expect(await ids()).toEqual([])
    m.channels = [channel('ali'), channel('sara', { visibility: 'private' })]
    expect(await ids()).toEqual([])
  })
  it('never offers a channel the user hid', async () => {
    m.trades = ['ali', 'sara'].map((sellerId) => ({ buyerId: 'me', sellerId, status: 'crypto_released' }))
    m.hidden = ['c-ali']
    expect(await ids()).toEqual(['c-sara'])
  })
  it('sends no posts and no membership rows for a channel the user has not joined', async () => {
    m.trades = [{ buyerId: 'me', sellerId: 'boss', status: 'crypto_released' }]
    const [c] = await suggestedChannels('me')
    expect(m.queries[0]!.select).not.toHaveProperty('messages')
    expect(c).not.toHaveProperty('members')
  })
  it('leaves out banned and suspended owners', async () => {
    m.trades = [{ buyerId: 'me', sellerId: 'ali', status: 'crypto_released' }]
    await suggestedChannels('me')
    expect(m.queries).toHaveLength(1)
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
