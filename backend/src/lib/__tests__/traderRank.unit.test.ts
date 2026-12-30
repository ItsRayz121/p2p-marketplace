import { describe, expect, it } from 'vitest'
import { rankListings, traderStanding, type RankRow } from '../traderRank'

const now = new Date('2026-12-30T12:00:00Z')
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000)
const stats = (over: Partial<NonNullable<RankRow['stats']>> = {}) => ({ completedTrades: 19, cancelledTrades: 1, avgRating: '4.8', trustScore: 70, badge: 'active', ...over })
const row = (id: string, over: Partial<RankRow> = {}): RankRow => ({ id, createdAt: ago(48), boostedUntil: null, lastSeenAt: ago(1), stats: stats(), ...over })
const fresh = (id: string, over: Partial<RankRow> = {}) => row(id, { stats: null, ...over })
const ids = (rows: RankRow[], elite = false) => rankListings(rows, now, elite).map((r) => r.id)

describe('rankListings', () => {
  it('puts good traders first and gives every 4th place to a new one', () => {
    const good = [90, 80, 70, 60, 50].map((t) => row(`g${t}`, { stats: stats({ trustScore: t }) }))
    const list = [fresh('n-old', { createdAt: ago(30) }), fresh('n-new', { createdAt: ago(2) }), ...good.reverse()]
    expect(ids(list)).toEqual(['g90', 'g80', 'g70', 'n-new', 'g60', 'g50', 'n-old'])
  })
  it('leaves no gaps when only one kind of trader is there', () => {
    expect(ids([fresh('a', { createdAt: ago(1) }), fresh('b')])).toEqual(['a', 'b'])
    expect(ids(['a', 'b', 'c', 'd', 'e'].map((i) => row(i)))).toHaveLength(5)
  })
  it('keeps boosts on top, then weak records and away sellers last', () => {
    expect(ids([
      row('away', { lastSeenAt: ago(24 * 8), stats: stats({ trustScore: 99 }) }), row('never', { lastSeenAt: null, stats: null }),
      row('weak', { stats: stats({ completedTrades: 4, cancelledTrades: 6 }) }), fresh('new'), row('good'),
      row('expired', { boostedUntil: ago(1), stats: stats({ trustScore: 10 }) }), fresh('boost', { boostedUntil: ago(-5) }),
    ])).toEqual(['boost', 'good', 'expired', 'new', 'weak', 'away', 'never'])
  })
  it('prefers someone active today, and Elite only while that perk is on', () => {
    expect(ids([row('quiet', { lastSeenAt: ago(72) }), row('today')])).toEqual(['today', 'quiet'])
    const elite = [row('top', { stats: stats({ trustScore: 90 }) }), row('elite', { stats: stats({ badge: 'elite' }) })]
    expect(ids(elite)).toEqual(['top', 'elite'])
    expect(ids(elite, true)).toEqual(['elite', 'top'])
  })
})

describe('traderStanding', () => {
  it('needs five trades before judging a record', () => {
    expect(traderStanding(stats({ completedTrades: 1, cancelledTrades: 3 }))).toBe('new')
    expect(traderStanding(stats({ completedTrades: 4, cancelledTrades: 1, avgRating: '0' }))).toBe('good')
    expect(traderStanding(stats({ avgRating: '2.1' }))).toBe('weak')
  })
})
