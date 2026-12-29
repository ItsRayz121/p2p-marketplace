import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ hidden: [] as string[], member: false, fail: false, warn: vi.fn() }))

vi.mock('../../lib/prisma', () => ({
  db: {
    channel: {
      findFirst: async () => ({ id: 'c1', visibility: 'public', slug: 'rates', memberCount: 1 }),
      findUnique: async () => ({ id: 'c1' }),
      updateMany: async () => ({ count: 1 }),
    },
    channelMember: { findUnique: async () => (m.member ? { id: 'x' } : null), create: async () => { m.member = true } },
    user: {
      findUnique: async () => { if (m.fail) throw new Error('down'); return { hiddenChannelIds: m.hidden } },
      update: async (a: { data: { hiddenChannelIds: string[] } }) => { m.hidden = a.data.hiddenChannelIds },
    },
  },
}))
vi.mock('../platformFlags.service', () => ({ getNumberConfig: async () => 100, CHANNELS_MAX_MEMBERS_KEY: 'k', CHANNELS_MAX_MEMBERS_DEFAULT: 100 }))
vi.mock('../chatThread.service', () => ({}))
vi.mock('../blog.service', () => ({ slugify: (s: string) => s }))
vi.mock('../../lib/notify', () => ({ notify: vi.fn() }))
vi.mock('../../lib/upload', () => ({ assertCloudinaryUrl: vi.fn() }))
vi.mock('../../lib/logger', () => ({ logger: { warn: m.warn } }))

import { joinChannel } from '../channel.service'

beforeEach(() => { Object.assign(m, { hidden: ['c0', 'c1'], member: false, fail: false }); m.warn.mockClear() })

describe('joinChannel after hiding the channel', () => {
  it('shows the channel again, for a new and an existing member', async () => {
    await joinChannel('me', 'c1')
    expect(m.member).toBe(true)
    expect(m.hidden).toEqual(['c0'])
    m.hidden = ['c1']
    await joinChannel('me', 'c1')
    expect(m.hidden).toEqual([])
  })
  it('still joins when the hidden list cannot be saved', async () => {
    m.fail = true
    await joinChannel('me', 'c1')
    expect(m.member).toBe(true)
    expect(m.warn).toHaveBeenCalled()
  })
})
