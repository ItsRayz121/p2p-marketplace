import { AWAY_AFTER_MS } from '../ctm/ctm.away'

/**
 * Default order of both markets (USDT ads and token listings), when the viewer picked no sort:
 *   1. Points-boosted listings, newest first.
 *   2. Good, active traders by trust score, with every 4th place kept for a new trader.
 *   3. Experienced traders with a weak record.
 *   4. Sellers away for a week or more.
 * New traders keep a visible share of the list; without it they could never earn their first trades.
 */
export interface RankRow {
  id: string
  createdAt: Date
  boostedUntil: Date | null
  lastSeenAt: Date | null
  stats: { completedTrades: number; cancelledTrades: number; avgRating: unknown; trustScore: number; badge: string } | null
}

/** Completed plus cancelled trades before a record says anything about a trader. */
const NEW_UNTIL_TRADES = 5
const GOOD_COMPLETION = 0.8
const GOOD_RATING = 3
/** One place in this many goes to a new trader. */
const NEW_TRADER_EVERY = 4
const ACTIVE_TODAY_BONUS = 10
const DAY_MS = 86_400_000

type Standing = 'good' | 'new' | 'weak'

export function traderStanding(stats: RankRow['stats']): Standing {
  // Not TradeStats.completionRate: that also counts open trades and unpaid gas orders as not completed.
  const settled = stats ? stats.completedTrades + stats.cancelledTrades : 0
  if (!stats || settled < NEW_UNTIL_TRADES) return 'new'
  const rating = Number(stats.avgRating) // 0 = nobody has rated them yet
  return stats.completedTrades / settled >= GOOD_COMPLETION && (rating === 0 || rating >= GOOD_RATING) ? 'good' : 'weak'
}

export function rankListings<T extends RankRow>(rows: T[], now: Date, elitePriority = false): T[] {
  const newest = (a: T, b: T) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? -1 : 1)
  const seenWithin = (r: T, ms: number) => r.lastSeenAt !== null && now.getTime() - r.lastSeenAt.getTime() < ms
  const elite = (r: T) => Number(elitePriority && r.stats?.badge === 'elite')
  const score = (r: T) => (r.stats?.trustScore ?? 0) + (seenWithin(r, DAY_MS) ? ACTIVE_TODAY_BONUS : 0)
  const best = (a: T, b: T) =>
    elite(b) - elite(a) || score(b) - score(a) || (b.stats?.completedTrades ?? 0) - (a.stats?.completedTrades ?? 0) || newest(a, b)

  const boosted: T[] = [], good: T[] = [], fresh: T[] = [], weak: T[] = [], away: T[] = []
  for (const r of rows) {
    if (r.boostedUntil && r.boostedUntil > now) boosted.push(r)
    else if (!seenWithin(r, AWAY_AFTER_MS)) away.push(r)
    else ({ good, new: fresh, weak })[traderStanding(r.stats)].push(r)
  }
  good.sort(best)
  fresh.sort(newest)

  const mixed: T[] = []
  let g = 0, f = 0
  while (g < good.length || f < fresh.length) {
    const newTurn = mixed.length % NEW_TRADER_EVERY === NEW_TRADER_EVERY - 1
    if (f < fresh.length && (newTurn || g >= good.length)) mixed.push(fresh[f++]!)
    else mixed.push(good[g++]!)
  }
  return [...boosted.sort(newest), ...mixed, ...weak.sort(best), ...away.sort(best)]
}

/** The TradeStats fields rankListings needs. */
export const RANK_STATS_SELECT = {
  completedTrades: true, cancelledTrades: true, avgRating: true, trustScore: true, badge: true,
} as const
