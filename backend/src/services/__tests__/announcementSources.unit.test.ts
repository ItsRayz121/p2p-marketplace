import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ tasks: vi.fn(), promos: [] as object[] }))
vi.mock('../../lib/prisma', () => ({
  db: {
    platformTask: { findMany: m.tasks },
    gasGiveawayCampaign: { findMany: async () => [] },
    gasPromoCode: { findMany: async () => m.promos },
    blogPost: { findMany: async () => [] },
    gasTokenConfig: { findMany: async () => [] },
  },
}))

import { getAnnouncementSources } from '../announcement.service'

const task = (o: object) => ({ id: 't', title: 'T', description: null, rewardPoints: null, rewardUsdt: null, endsAt: null, maxClaims: null, claimedCount: 0, budgetUsdt: null, spentUsdt: 0, ...o })
const promo = (id: string, spent = 0) => ({ id, code: id, expiresAt: null, marginSpentUsdt: spent, marginBudgetUsdt: 50 })
const keys = async (wanted?: string) => (await getAnnouncementSources(wanted)).map((s) => s.key)

beforeEach(() => { m.tasks.mockReset().mockResolvedValue([]); m.promos = [] })

describe('things ready to announce', () => {
  it('leaves out archived and used-up tasks', async () => {
    m.tasks.mockResolvedValue([task({ id: 'ok' }), task({ id: 'full', maxClaims: 5, claimedCount: 5 }), task({ id: 'spent', budgetUsdt: 10, rewardUsdt: 2, spentUsdt: 9 })])
    expect(await keys()).toEqual(['task:ok'])
    expect(m.tasks.mock.calls[0]![0].where).toMatchObject({ archivedAt: null })
  })
  it('leaves out a code with no budget, and keeps an older one that was asked for', async () => {
    m.promos = [promo('SPENT', 50), ...Array.from({ length: 25 }, (_, i) => promo(`C${i}`))]
    expect(await keys()).toHaveLength(20)
    expect(await keys('promo:C24')).toContain('promo:C24')
    expect(await keys('promo:SPENT')).not.toContain('promo:SPENT')
  })
})
