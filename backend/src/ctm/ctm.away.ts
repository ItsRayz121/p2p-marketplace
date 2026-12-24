import type { Prisma } from '@prisma/client'

/** A seller not seen for this long is "away": the listing stays live but ranks last and sets no price. */
export const AWAY_AFTER_MS = 7 * 24 * 60 * 60 * 1000

export const awaySince = (now: Date) => new Date(now.getTime() - AWAY_AFTER_MS)

/** Listings whose maker was seen recently. Every public price and availability figure uses this. */
export function presentMaker(now: Date): Pick<Prisma.CtmListingWhereInput, 'merchantProfile'> {
  return { merchantProfile: { is: { user: { is: { lastSeenAt: { gt: awaySince(now) } } } } } }
}
