import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = { id: string; title: string; createdAt: Date; isImportant: boolean }
const m = vi.hoisted(() => ({ rows: [] as object[], me: null as object | null }))
vi.mock('../../lib/prisma', () => ({
  db: {
    announcement: {
      findFirst: async (q: { where: { isImportant?: boolean } }) => (m.rows as Row[]).find((r) => !q.where.isImportant || r.isImportant) ?? null,
    },
    user: { findUnique: async () => m.me },
  },
}))
vi.mock('../../lib/telegram.notify', () => ({ sendTelegramAnnouncement: vi.fn() }))

import { clearInboxCache, getOfficialState } from '../announcement.service'

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000)
const post = (id: string, hours: number, isImportant = false) => ({ id, title: id, createdAt: ago(hours), isImportant })
const none = { officialUnread: false, officialImportant: null }

beforeEach(() => { clearInboxCache(); m.rows = []; m.me = { officialInboxSeenAt: ago(5), announcementsEnabled: true, createdAt: ago(9999) } })

describe('RupChain Official state', () => {
  it('shows a normal post as unread only', async () => {
    m.rows = [post('promo', 1)]
    expect(await getOfficialState('u')).toEqual({ officialUnread: true, officialImportant: null })
  })
  it('keeps an important post in Messages behind a newer promo, until it was opened', async () => {
    m.rows = [post('promo', 1), post('urgent', 2, true)]
    expect(await getOfficialState('u')).toEqual({ officialUnread: true, officialImportant: { id: 'urgent', title: 'urgent' } })
    m.me = { officialInboxSeenAt: ago(0), announcementsEnabled: true, createdAt: ago(9999) }
    expect(await getOfficialState('u')).toEqual(none)
  })
  it('shows nothing old, nothing from before the account, and nothing to someone who opted out', async () => {
    m.rows = [post('old', 24 * 40, true)]
    m.me = { officialInboxSeenAt: null, announcementsEnabled: true, createdAt: ago(9999) }
    expect(await getOfficialState('u')).toEqual(none)
    clearInboxCache(); m.rows = [post('urgent', 2, true)]
    m.me = { officialInboxSeenAt: null, announcementsEnabled: true, createdAt: ago(1) }
    expect(await getOfficialState('u')).toEqual(none)
    m.me = { officialInboxSeenAt: null, announcementsEnabled: false, createdAt: ago(9999) }
    expect(await getOfficialState('u')).toEqual(none)
  })
})
