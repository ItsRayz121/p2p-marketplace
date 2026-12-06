import { db } from './prisma'
import { AppError } from './errors'

/**
 * Trading hold: the scam / dispute control that sits between "Under review"
 * (informational) and Suspend/Ban (full lockout).
 *
 * A user on hold can still log in, chat and answer their dispute, but cannot post
 * ads/listings or open/accept trades. Existing trades keep running so open
 * obligations can still be settled (see disputeResume.ts for the dispute rules).
 */

export type HoldAction = 'post' | 'trade'

const MESSAGES: Record<HoldAction, string> = {
  post: 'Your account is on a trading hold, so you cannot post ads or listings right now.',
  trade: 'Your account is on a trading hold, so you cannot start or accept trades right now.',
}

/**
 * Features an admin can switch off for one account, without a full trading hold.
 * post_ads covers USDT ads, CTM listings and CTM buy requests; trade covers
 * opening, accepting and bidding on trades; withdraw covers wallet withdrawals.
 */
export const RESTRICTABLE_FEATURES = ['post_ads', 'trade', 'withdraw'] as const
export type RestrictableFeature = (typeof RESTRICTABLE_FEATURES)[number]

export const FEATURE_LABEL: Record<RestrictableFeature, string> = {
  post_ads: 'posting ads and listings',
  trade: 'starting or accepting trades',
  withdraw: 'withdrawing funds',
}

const ACTION_FEATURE: Record<HoldAction, RestrictableFeature> = { post: 'post_ads', trade: 'trade' }

function restrictedError(feature: RestrictableFeature, reason: string | null | undefined): AppError {
  const why = reason ? ` Reason: ${reason}` : ''
  return new AppError('FEATURE_RESTRICTED', `Your account is limited from ${FEATURE_LABEL[feature]}.${why} Contact support if you think this is a mistake.`, 403)
}

/** Throws FEATURE_RESTRICTED when an admin has switched this feature off for the user. */
export async function assertFeatureAllowed(userId: string, feature: RestrictableFeature): Promise<void> {
  const u = await db.user.findUnique({ where: { id: userId }, select: { restrictedFeatures: true, restrictionReason: true } })
  if (u?.restrictedFeatures?.includes(feature)) throw restrictedError(feature, u.restrictionReason)
}

/** Throws TRADING_HOLD when the user is on hold, or FEATURE_RESTRICTED when the feature is switched off. */
export async function assertNotOnTradingHold(userId: string, action: HoldAction): Promise<void> {
  const u = await db.user.findUnique({
    where: { id: userId },
    select: { tradingHold: true, tradingHoldReason: true, restrictedFeatures: true, restrictionReason: true },
  })
  if (!u) return
  if (u.tradingHold) {
    const reason = u.tradingHoldReason ? ` Reason: ${u.tradingHoldReason}` : ''
    throw new AppError(
      'TRADING_HOLD',
      `${MESSAGES[action]}${reason} Resolve the open dispute or contact support to have it lifted.`,
      403,
    )
  }
  const feature = ACTION_FEATURE[action]
  if (u.restrictedFeatures?.includes(feature)) throw restrictedError(feature, u.restrictionReason)
}

/**
 * Same check, but against the counterparty — the message names no one. Pass
 * asPoster when the counterparty is the one who posted the ad or request being
 * answered: a post_ads limit then makes them unavailable too.
 */
export async function assertCounterpartyNotOnHold(counterpartyId: string, opts: { asPoster?: boolean } = {}): Promise<void> {
  const u = await db.user.findUnique({ where: { id: counterpartyId }, select: { tradingHold: true, restrictedFeatures: true } })
  const limited = u?.restrictedFeatures?.includes('trade') || (opts.asPoster && u?.restrictedFeatures?.includes('post_ads'))
  if (u?.tradingHold || limited) {
    throw new AppError('COUNTERPARTY_ON_HOLD', 'This trader is currently unavailable for new trades.', 409)
  }
}

/**
 * Open disputes AGAINST each user (they are the respondent — the party that did
 * not open it). Powers the public "Disputed" badge and the scammer list.
 * Both the USDT and CTM dispute tables count.
 */
export async function countOpenDisputesAgainst(userIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  const ids = Array.from(new Set(userIds.filter(Boolean)))
  if (ids.length === 0) return out
  const bump = (id: string) => out.set(id, (out.get(id) ?? 0) + 1)
  const wanted = new Set(ids)

  const [usdt, ctm] = await Promise.all([
    db.dispute.findMany({
      where: { status: { not: 'resolved' }, trade: { OR: [{ buyerId: { in: ids } }, { sellerId: { in: ids } }] } },
      select: { openedById: true, trade: { select: { buyerId: true, sellerId: true } } },
    }),
    db.ctmDispute.findMany({
      where: { status: { not: 'resolved' }, trade: { OR: [{ buyerId: { in: ids } }, { sellerId: { in: ids } }] } },
      select: { openedById: true, trade: { select: { buyerId: true, sellerId: true } } },
    }),
  ])
  for (const d of [...usdt, ...ctm]) {
    const respondent = d.openedById === d.trade.buyerId ? d.trade.sellerId : d.trade.buyerId
    if (wanted.has(respondent)) bump(respondent)
  }
  return out
}

/** Pause every live ad / CTM listing the user owns. Returns how many were paused. */
export async function pauseUserListings(userId: string): Promise<{ ads: number; listings: number }> {
  const [ads, listings] = await Promise.all([
    db.ad.updateMany({ where: { userId, status: 'active' }, data: { status: 'paused' } }),
    db.ctmListing.updateMany({
      where: { merchantProfile: { userId }, status: 'active' },
      data: { status: 'paused' },
    }),
  ])
  return { ads: ads.count, listings: listings.count }
}

/**
 * Which of these users should show the public "Disputed" badge: anyone on a
 * trading hold, or with at least one open dispute against them. The badge only
 * says a dispute is open — never "scam" — so a false claim can't brand someone.
 */
export async function getDisputedUserIds(userIds: string[]): Promise<Set<string>> {
  const ids = Array.from(new Set(userIds.filter(Boolean)))
  const out = new Set<string>()
  if (ids.length === 0) return out
  const [held, counts] = await Promise.all([
    db.user.findMany({ where: { id: { in: ids }, tradingHold: true }, select: { id: true } }),
    countOpenDisputesAgainst(ids),
  ])
  for (const h of held) out.add(h.id)
  for (const [id, n] of counts) if (n > 0) out.add(id)
  return out
}
