import { describe, it, expect, vi, beforeEach } from 'vitest'

const m = vi.hoisted(() => ({ findMany: vi.fn(), queryRaw: vi.fn(), updateMany: vi.fn(), disputed: vi.fn(), threadCount: vi.fn(), episodeCount: vi.fn() }))

vi.mock('../../lib/prisma', () => ({
  db: {
    chatThread: { findMany: m.findMany, count: m.threadCount },
    tradeEpisode: { count: m.episodeCount },
    chatThreadMessage: { updateMany: m.updateMany },
    $queryRaw: m.queryRaw,
  },
}))
vi.mock('../../lib/tradingHold', () => ({ getDisputedUserIds: m.disputed }))
vi.mock('../../lib/redis', () => ({ redis: {} }))
vi.mock('../../lib/notify', () => ({ notify: vi.fn() }))
vi.mock('../platformFlags.service', () => ({ FLAGS: {}, isFlagEnabled: vi.fn() }))

import { getInbox, getInboxSummary } from '../chatThread.service'

const user = (id: string) => ({ id, username: id, fullName: null, avatarUrl: null, lastSeenAt: null, tradeStats: null })
const thread = (id: string, a: string, b: string) => ({
  id, userAId: a, userBId: b, lastMessageAt: new Date(), unreadByA: 0, unreadByB: 0,
  userA: user(a), userB: user(b), episodes: [],
})

beforeEach(() => {
  for (const f of Object.values(m)) f.mockReset()
  m.updateMany.mockResolvedValue({ count: 0 })
  m.disputed.mockResolvedValue(new Set())
})

describe('getInbox', () => {
  it('never asks Prisma for nested messages (Prisma 5 would load every message of every thread)', async () => {
    m.findMany.mockResolvedValue([thread('t1', 'me', 'x')])
    m.queryRaw.mockResolvedValue([])
    await getInbox('me')
    expect(m.findMany.mock.calls[0]![0].select.messages).toBeUndefined()
  })

  it('fetches only the newest message per thread, in one query, and maps the preview and ticks', async () => {
    m.findMany.mockResolvedValue([thread('t1', 'me', 'x'), thread('t2', 'me', 'y'), thread('t3', 'me', 'z')])
    m.queryRaw.mockResolvedValue([
      { threadId: 't1', senderId: 'me', body: 'hello', isSystem: false, deliveredAt: new Date(), readAt: null, createdAt: new Date(), sharedAdMarket: null, sharedGasChainSlug: null, deletedAt: null, attachmentUrl: null },
      { threadId: 't2', senderId: 'y', body: '', isSystem: false, deliveredAt: null, readAt: null, createdAt: new Date(), sharedAdMarket: null, sharedGasChainSlug: null, deletedAt: null, attachmentUrl: 'https://x/video/upload/a.webm' },
    ])
    const out = await getInbox('me')
    expect(m.queryRaw).toHaveBeenCalledTimes(1)
    const sql = (m.queryRaw.mock.calls[0]![0] as readonly string[]).join('?')
    expect(sql).toMatch(/DISTINCT ON \("threadId"\)/)
    expect(sql).toMatch(/ORDER BY "threadId", "createdAt" DESC/)
    expect(out.map((t) => [t.threadId, t.lastMessagePreview, t.lastMessageStatus])).toEqual([
      ['t1', 'hello', 'delivered'],
      ['t2', '🎤 Voice message', null],
      ['t3', null, null],
    ])
  })

  it('skips the message query when the user has no threads', async () => {
    m.findMany.mockResolvedValue([])
    expect(await getInbox('me')).toEqual([])
    expect(m.queryRaw).not.toHaveBeenCalled()
  })
})

describe('getInboxSummary', () => {
  it('counts in the database instead of loading threads and episodes', async () => {
    m.threadCount.mockResolvedValue(2)
    m.episodeCount.mockResolvedValue(5)
    expect(await getInboxSummary('me')).toEqual({ unreadThreads: 2, activeTrades: 5 })
    expect(m.findMany).not.toHaveBeenCalled()
    const unreadWhere = m.threadCount.mock.calls[0]![0].where
    expect(unreadWhere.OR).toEqual([{ userAId: 'me', unreadByA: true }, { userBId: 'me', unreadByB: true }])
    expect(unreadWhere.NOT).toEqual({ userAId: 'me', userBId: 'me' })
    const epWhere = m.episodeCount.mock.calls[0]![0].where
    expect(epWhere.outcome).toBe('active')
    expect(epWhere.thread.NOT).toEqual({ userAId: 'me', userBId: 'me' })
  })
})
