import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ task: vi.fn(), users: vi.fn(), groupBy: vi.fn(), createMany: vi.fn() }))
vi.mock('../../lib/prisma', () => ({ db: { platformTask: { findFirst: m.task }, user: { findMany: m.users }, notification: { groupBy: m.groupBy, createMany: m.createMany } } }))
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn() } }))
import { runPhotoReminders } from '../../jobs/photoReminder.job'

const now = new Date('2026-12-26T12:00:00Z')
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000)
const sent = (userId: string, n: number, last: number) => ({ userId, _count: { _all: n }, _max: { createdAt: daysAgo(last) } })
beforeEach(() => { vi.clearAllMocks(); m.task.mockResolvedValue({ id: 't' }) })

describe('runPhotoReminders', () => {
  it('reminds at most three times, at least three days apart', async () => {
    m.users.mockResolvedValue(['never', 'recent', 'due', 'done'].map((id) => ({ id })))
    m.groupBy.mockResolvedValue([sent('recent', 1, 1), sent('due', 2, 4), sent('done', 3, 30)])
    expect(await runPhotoReminders(now)).toBe(2)
    expect(m.createMany.mock.calls[0]![0].data.map((d: { userId: string }) => d.userId)).toEqual(['never', 'due'])
  })
  it('sends nothing once the task is ended', async () => {
    m.task.mockResolvedValue(null)
    expect(await runPhotoReminders(now)).toBe(0)
    expect(m.users).not.toHaveBeenCalled()
  })
  it('only looks at active people without a photo', async () => {
    m.users.mockResolvedValue([])
    expect(await runPhotoReminders(now)).toBe(0)
    expect(m.users.mock.calls[0]![0].where).toMatchObject({ OR: [{ avatarUrl: null }, { avatarUrl: '' }], isBanned: false, lastSeenAt: { gte: daysAgo(2) } })
    expect(m.createMany).not.toHaveBeenCalled()
  })
})
