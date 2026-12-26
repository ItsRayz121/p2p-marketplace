import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ find: vi.fn(), update: vi.fn(), count: vi.fn() }))
vi.mock('../../lib/prisma', () => ({ db: { ad: { findUnique: m.find, update: m.update }, paymentMethod: { count: m.count } } }))
vi.mock('../channel.service', () => ({ autoShareToOwnerChannels: vi.fn() }))
vi.mock('../../lib/notify', () => ({ notify: vi.fn() }))
vi.mock('../../lib/redis', () => ({ redis: {} }))
import { updateAd } from '../ad.service'

beforeEach(() => {
  vi.clearAllMocks()
  m.find.mockResolvedValue({ id: 'a', userId: 'me', status: 'active', minOrder: 1, maxOrder: 5, coin: 'USDT', priceType: 'fixed' })
  m.update.mockResolvedValue({ id: 'a' })
})

describe('payment methods on an ad', () => {
  it("refuses another member's account, whose number the maker would then be shown", async () => {
    m.count.mockResolvedValue(1)
    await expect(updateAd('me', 'a', { paymentMethods: ['mine', 'theirs'] })).rejects.toThrow('not yours')
    expect(m.count.mock.calls[0]![0].where).toEqual({ id: { in: ['mine', 'theirs'] }, userId: 'me' })
    expect(m.update).not.toHaveBeenCalled()
  })
  it('saves own accounts', async () => {
    m.count.mockResolvedValue(1)
    await updateAd('me', 'a', { paymentMethods: ['mine'] })
    expect(m.update.mock.calls[0]![0].data.paymentMethods).toEqual(['mine'])
  })
})
