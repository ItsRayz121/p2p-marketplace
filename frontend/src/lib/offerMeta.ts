/**
 * Pure display helpers for offer cards (home "Top Offers").
 *
 * Rules:
 *  - Never invent a value: anything missing or non-finite returns null and the
 *    caller omits the line.
 *  - Numbers always use the en-US locale. The cards are server-rendered and then
 *    hydrated; a default-locale format (e.g. en-PK/en-IN lakh grouping) can differ
 *    between server and browser and cause a hydration mismatch.
 *  - Units follow the backend: USDT ad `minOrder`/`maxOrder`/`availableAmount` are
 *    in the ad's coin (USDT); community-token listings give PKR limits
 *    (`minOrderPkr`/`maxOrderPkr`) and token amounts.
 */

type Num = string | number | null | undefined

export function toFiniteNumber(v: Num): number | null {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

export function fmtAmount(v: Num, maxFractionDigits = 2): string | null {
  const n = toFiniteNumber(v)
  if (n === null) return null
  return n.toLocaleString('en-US', { maximumFractionDigits: maxFractionDigits })
}

export function fmtPkr(v: Num): string | null {
  const s = fmtAmount(v, 2)
  return s === null ? null : `PKR ${s}`
}

/** Limit range for a USDT-style ad, in the ad's coin. Null if either bound is unusable. */
export function coinLimitText(min: Num, max: Num, coin: string): string | null {
  const lo = fmtAmount(min)
  const hi = fmtAmount(max)
  if (lo === null || hi === null) return null
  return `${lo} – ${hi} ${coin}`
}

/**
 * Limit range for a community-token listing, in PKR. The backend stores a null PKR
 * bound when there is no cap, so a missing bound reads as "0" / "no max" rather than
 * hiding the whole line. Returns null only when both bounds are absent.
 */
export function pkrLimitText(minPkr: Num, maxPkr: Num): string | null {
  const lo = toFiniteNumber(minPkr)
  const hi = toFiniteNumber(maxPkr)
  if (lo === null && hi === null) return null
  const loText = lo === null ? '0' : fmtAmount(lo)
  const hiText = hi === null ? 'no max' : fmtAmount(hi)
  return `PKR ${loText} – ${hiText}`
}

/** True only for a finite amount above zero. */
export function hasStock(v: Num): boolean {
  const n = toFiniteNumber(v)
  return n !== null && n > 0
}

export interface TrustSummary {
  /** Completion rate as a whole percent, or null when there is no history. */
  completionPct: number | null
  rating: number | null
  completedTrades: number
  isNew: boolean
  /** Full sentence for assistive tech. */
  spoken: string
}

/**
 * Trust line for a trader. A trader with no trades has no completion rate to show
 * (the API may send "0"), so they are labelled "New trader" instead of a red "0%".
 */
export function trustSummary(
  stats: { completionRate?: Num; completedTrades?: Num; totalTrades?: Num; avgRating?: Num } | null | undefined,
): TrustSummary {
  const completed = Math.max(0, toFiniteNumber(stats?.completedTrades) ?? 0)
  const total = Math.max(0, toFiniteNumber(stats?.totalTrades) ?? 0)
  const isNew = completed === 0 && total === 0
  const rate = toFiniteNumber(stats?.completionRate)
  const completionPct = isNew || rate === null ? null : Math.min(100, Math.max(0, rate * 100))
  const r = toFiniteNumber(stats?.avgRating)
  const rating = r !== null && r > 0 ? r : null

  const parts: string[] = []
  if (isNew) parts.push('New trader, no completed trades yet')
  else {
    if (completionPct !== null) parts.push(`${Math.round(completionPct)} percent completion rate`)
    if (rating !== null) parts.push(`rated ${rating.toFixed(1)} out of 5`)
    parts.push(`${completed} completed ${completed === 1 ? 'trade' : 'trades'}`)
  }
  return { completionPct, rating, completedTrades: completed, isNew, spoken: parts.join(', ') }
}

export type OfferState = 'open' | 'offline' | 'bond' | 'soldout'

/** Why an offer cannot be taken right now, in the same precedence the marketplace list uses. */
export function offerState(ad: {
  availableAmount: Num
  makerBondInsufficient?: boolean
  seller?: { availability?: { online: boolean } | null } | null
}): OfferState {
  if (ad.seller?.availability && !ad.seller.availability.online) return 'offline'
  if (ad.makerBondInsufficient) return 'bond'
  if (hasStock(ad.availableAmount)) return 'open'
  return 'soldout'
}
