// THE platform USDT → PKR rate. One number for everything that converts between USDT and PKR:
// gas prices and PKR charges, CTM USDT amounts, order caps, bonds, portfolio, admin totals.
//
// It is what USDT trades for on RupChain: the average of the buy-side and sell-side medians of
// the live USDT listings. The bank USD/PKR rate (jobs/usdPkrRate.ts) runs several rupees lower,
// so it is only a sanity check here and the last fallback.
//
// Because this rate sets what people pay, one odd listing must not be able to move it:
//   • each trader counts once per side, however many ads they post;
//   • prices far from the bank rate are ignored (typos, joke prices);
//   • prices more than 5% from the reference trader's own listings are ignored. Without a live
//     reference listing, the median of all listings takes that role.
//
// The rate updater publishes it every 5 minutes; everything else reads the published value, so
// all pages show the same number.

import { db } from '../lib/prisma'
import { redis } from '../lib/redis'
import { logger } from '../lib/logger'
import { getStringConfig } from './platformFlags.service'

/** Bank USD/PKR, written only by jobs/usdPkrRate.ts. */
export const FX_USD_PKR_KEY = 'fx:USD_PKR'
/** What `rate:USD_PKR` / `rate:USDT` were last set to, with its source. */
const PUBLISHED_KEY = 'platform:usdt-pkr'
/** Last rate that came from real listings, used while nobody has a USDT ad open. */
const LAST_LISTED_KEY = 'platform:usdt-pkr:last-listed'

const PUBLISHED_SECONDS = 3600
const LAST_LISTED_SECONDS = 7 * 24 * 3600

/** cwfazal, whose USDT listings are the reference. Override with this platformConfig key. */
const REFERENCE_USER_KEY = 'usdt_rate_reference_user_id'
const DEFAULT_REFERENCE_USER = 'cmp3lbmqf000ap3qro6xhdkc2'

const REFERENCE_BAND = 0.05
const FX_BAND = { below: 0.1, above: 0.25 }
const ABSOLUTE = { min: 100, max: 1000 }
const SAMPLE = 100

export interface UsdtAd { userId: string; side: 'buy' | 'sell'; price: number }

export interface ListedUsdtRate {
  /** Average of the two sides, or the only side that has listings. */
  rate: number
  buyRate: number | null
  sellRate: number | null
  buySample: number
  sellSample: number
}

export interface PlatformUsdtRate {
  rate: number
  source: 'active_listings' | 'last_known' | 'fx_spot'
  sampleSize: number
}

/** The platform owner's own trader account. */
export const getReferenceUserId = () => getStringConfig(REFERENCE_USER_KEY, DEFAULT_REFERENCE_USER)

const round2 = (n: number) => parseFloat(n.toFixed(2))

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

/** Pure rate rule. `ads` must be newest first. null = no usable listing. */
export function rateFromAds(ads: UsdtAd[], referenceUserId: string, fx: number | null): ListedUsdtRate | null {
  const min = fx ? fx * (1 - FX_BAND.below) : ABSOLUTE.min
  const max = fx ? fx * (1 + FX_BAND.above) : ABSOLUTE.max
  const seen = new Set<string>()
  const votes = ads.filter((a) => {
    if (!(a.price >= min && a.price <= max)) return false
    const voter = `${a.userId}:${a.side}`
    if (seen.has(voter)) return false
    seen.add(voter)
    return true
  })
  if (votes.length === 0) return null

  const reference = votes.filter((a) => a.userId === referenceUserId)
  const anchor = median((reference.length ? reference : votes).map((a) => a.price))
  const near = votes.filter((a) => Math.abs(a.price - anchor) <= anchor * REFERENCE_BAND)
  // Two lone ads far apart leave nothing near their midpoint; keep both rather than have no rate.
  const kept = near.length ? near : votes

  const buy = kept.filter((a) => a.side === 'buy').map((a) => a.price)
  const sell = kept.filter((a) => a.side === 'sell').map((a) => a.price)
  const buyRate = buy.length ? median(buy) : null
  const sellRate = sell.length ? median(sell) : null
  return {
    rate: round2(buyRate !== null && sellRate !== null ? (buyRate + sellRate) / 2 : (buyRate ?? sellRate)!),
    buyRate: buyRate !== null ? round2(buyRate) : null,
    sellRate: sellRate !== null ? round2(sellRate) : null,
    buySample: buy.length,
    sellSample: sell.length,
  }
}

const positive = (raw: string | null): number | null => {
  const n = raw === null ? NaN : parseFloat(raw)
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Rate from the USDT listings live right now. null = none usable. */
export async function getListedUsdtRate(): Promise<ListedUsdtRate | null> {
  const [ads, referenceUserId, fxRaw] = await Promise.all([
    db.ad.findMany({
      where: { status: 'active', coin: 'USDT', availableAmount: { gt: 0 } },
      orderBy: { updatedAt: 'desc' },
      take: SAMPLE,
      select: { userId: true, side: true, price: true },
    }),
    getReferenceUserId(),
    redis.get(FX_USD_PKR_KEY),
  ])
  return rateFromAds(ads.map((a) => ({ userId: a.userId, side: a.side, price: Number(a.price) })), referenceUserId, positive(fxRaw))
}

/** Listings → last listed rate (up to 7 days) → bank rate. */
async function resolvePlatformUsdtRate(fx: number | null): Promise<PlatformUsdtRate | null> {
  try {
    const listed = await getListedUsdtRate()
    if (listed) {
      await redis.set(LAST_LISTED_KEY, String(listed.rate), 'EX', LAST_LISTED_SECONDS)
      return { rate: listed.rate, source: 'active_listings', sampleSize: listed.buySample + listed.sellSample }
    }
  } catch (err) {
    logger.error({ err }, 'Could not read USDT listings for the platform rate')
  }
  const last = positive(await redis.get(LAST_LISTED_KEY))
  if (last) return { rate: last, source: 'last_known', sampleSize: 0 }
  return fx ? { rate: round2(fx), source: 'fx_spot', sampleSize: 0 } : null
}

/** Rate updater only: work out the rate and publish it for every reader. */
export async function publishPlatformUsdtRate(fx: number): Promise<PlatformUsdtRate> {
  const result = (await resolvePlatformUsdtRate(fx))!
  await redis.set(PUBLISHED_KEY, JSON.stringify(result), 'EX', PUBLISHED_SECONDS)
  return result
}

/** The published rate; worked out on the spot when the updater has not run in the last hour. */
export async function getPlatformUsdtRate(): Promise<PlatformUsdtRate | null> {
  const raw = await redis.get(PUBLISHED_KEY)
  if (raw) {
    try { return JSON.parse(raw) as PlatformUsdtRate } catch { /* work it out below */ }
  }
  return resolvePlatformUsdtRate(positive(await redis.get(FX_USD_PKR_KEY)))
}

/** Just the number, for conversions. 0 = unavailable. */
export async function getUsdtPkr(): Promise<number> {
  return (await getPlatformUsdtRate())?.rate ?? 0
}
