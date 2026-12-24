import { getDisputedUserIds } from '../lib/tradingHold'
import { presentMaker } from '../ctm/ctm.away'
import { db } from '../lib/prisma'
import { redis } from '../lib/redis'
import { Errors } from '../lib/errors'
import { Prisma, AdStatus } from '@prisma/client'
import { isPubliclyVisible, type ChainReadinessState } from '../lib/gas/chainMeta'
import { isEliteListingPriorityOn } from './rankPerks.service'
import { getBondConfig, computeBondUsdt } from './makerBond.service'
import { resolvePaymentMethodIdsByLabel } from '../lib/paymentMethods'
import { AVAILABILITY_SELECT, computeAvailability, getPlatformTimezone, isActiveHoursFeatureOn, type Availability } from '../lib/activeHours'
import { buildPriceHistory, priceRangeStart, type PriceRange, type PriceHistoryResult } from '../lib/priceHistory'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RateCoinResult {
  rate: number
  updatedAt: string
  source: string        // e.g. 'coingecko' | 'kraken' | 'bybit' | 'binance' | 'stale-cache' | 'db'
}

export interface AllRatesResult {
  rates: Record<string, number>
  updatedAt: string
  source: string
}

export interface PlatformStats {
  totalUsers: number
  totalTrades: number
  totalVolume: string
  verifiedTraders: number
  todayTrades: number
}

export interface SellerInfo {
  id: string
  username: string
  fullName: string | null
  /** Set when the seller has an open dispute against them or is on a trading hold. */
  disputed?: boolean
  avatarUrl: string | null
  badge: string
  equippedBadge: string | null
  equippedCosmetics: unknown
  lastSeenAt: string | null
  joinedAt: string | null
  isMerchant: boolean
  merchantId: string | null
  merchantName: string | null
  tradeStats: {
    completionRate: string
    totalTrades: number
    completedTrades: number
    avgRating: string
    avgResponseMinutes: number | null
    avgReleaseMinutes: number | null
    totalVolumePKR: string | null
    totalReviews: number | null
  } | null
  hasCollateral: boolean
  /** Creator active-hours state. online=false → ad is shown but can't be taken right now. */
  availability: Availability
}

export interface AdWithSeller {
  id: string
  side: string
  coin: string
  network: string
  priceType: string
  price: string
  floatOffset: string
  availableAmount: string
  minOrder: string
  maxOrder: string
  paymentMethods: string[]
  tradeWindow: number
  terms: string
  status: string
  createdAt: Date
  /** ISO time while a Points boost is active, else null. */
  boostedUntil: string | null
  seller: SellerInfo
  /**
   * True when the maker-bond feature is ON and this ad's maker does not have
   * enough available USDT to post the bond for even their minimum order — so a
   * trade would be rejected. Undefined when the bond feature is off.
   */
  makerBondInsufficient?: boolean
}

export interface PublicConfig {
  siteNotice: string | null
  siteNoticeType: string | null
  geoBlockEnabled: boolean
  referralRewardPkr: number
  homeFaqs: unknown[]
  kycLimitBasicDaily: number
  kycLimitEnhancedDaily: number
  nonCustodialP2p: boolean
  nonCustodialMaxOrderUsdtL1: number
  nonCustodialMaxOrderUsdtL2: number
  makerBondEnabled: boolean
  makerBondRatioPct: number
}

export interface GetAdsParams {
  side?: string
  coin?: string
  network?: string
  paymentMethod?: string
  minAmount?: number
  maxAmount?: number
  page?: number
  limit?: number
  merchantId?: string
  seller?: string
  /** Admin-only override — public callers never pass this, so the public route stays active-only. */
  status?: string
}

export interface PaginatedResult<T> {
  items: T[]
  total: number
  page: number
  limit: number
  totalPages: number
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// ─── Service functions ────────────────────────────────────────────────────────

export async function getRateCoin(coin: string): Promise<RateCoinResult> {
  const redisKey = `rate:${coin.toUpperCase()}`

  // 1. Try Redis
  const cached = await redis.get(redisKey)
  if (cached) {
    try {
      const parsed = JSON.parse(cached) as { rate: number; updatedAt: string; source?: string }
      return {
        rate: parsed.rate,
        updatedAt: parsed.updatedAt,
        source: parsed.source ?? 'live',
      }
    } catch {
      // fall through
    }
  }

  // 2. Fall back to PlatformConfig
  const dbKey = `rate_${coin.toUpperCase()}_PKR`
  const config = await db.platformConfig.findUnique({ where: { key: dbKey } })
  if (!config) {
    throw Errors.NOT_FOUND(`Rate for ${coin}`)
  }

  return {
    rate: parseFloat(config.value),
    updatedAt: config.updatedAt.toISOString(),
    source: 'db',
  }
}

export async function getAllRates(): Promise<AllRatesResult> {
  const keys = await redis.keys('rate:*')

  const rates: Record<string, number> = {}
  let updatedAt = new Date().toISOString()
  let source = 'live'

  if (keys.length > 0) {
    const values = await redis.mget(...keys)
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]
      const val = values[i]
      if (!val || !key) continue
      const coinName = key.replace('rate:', '').toUpperCase()
      if (coinName === 'USD_PKR') continue // internal key
      try {
        const parsed = JSON.parse(val) as { rate: number; updatedAt: string; source?: string }
        rates[coinName] = parsed.rate
        updatedAt = parsed.updatedAt
        if (parsed.source) source = parsed.source
      } catch {
        const numVal = parseFloat(val)
        if (!isNaN(numVal)) rates[coinName] = numVal
      }
    }
  }

  // Fall back to PlatformConfig for any missing known coins
  const KNOWN_COINS = ['USDT', 'USDC', 'BTC', 'ETH', 'BNB', 'SOL', 'TRX', 'AVAX', 'TON']
  const missingCoins = KNOWN_COINS.filter(c => rates[c] === undefined)

  if (missingCoins.length > 0) {
    const configs = await db.platformConfig.findMany({
      where: { key: { in: missingCoins.map(c => `rate_${c}_PKR`) } },
    })
    for (const cfg of configs) {
      const coin = cfg.key.replace('rate_', '').replace('_PKR', '')
      rates[coin] = parseFloat(cfg.value)
      updatedAt = cfg.updatedAt.toISOString()
      if (missingCoins.length === KNOWN_COINS.length) source = 'db'
    }
  }

  return { rates, updatedAt, source }
}

export async function getStats(): Promise<PlatformStats> {
  const cacheKey = 'stats:platform'
  const cached = await redis.get(cacheKey)
  if (cached) {
    try {
      return JSON.parse(cached) as PlatformStats
    } catch {
      // fall through
    }
  }

  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)

  const [users, trades, volume, verifiedTraders, todayTrades] = await Promise.all([
    db.user.count({ where: { isEmailVerified: true } }),
    db.trade.count({ where: { status: { in: ['crypto_released'] } } }),
    db.trade.aggregate({ _sum: { fiatAmount: true }, where: { status: 'crypto_released' } }),
    db.user.count({ where: { kycStatus: 'approved' } }),
    db.trade.count({ where: { status: 'crypto_released', updatedAt: { gte: todayStart } } }),
  ])

  const result: PlatformStats = {
    totalUsers: users,
    totalTrades: trades,
    totalVolume: (volume._sum.fiatAmount ?? new Prisma.Decimal(0)).toString(),
    verifiedTraders,
    todayTrades,
  }

  await redis.set(cacheKey, JSON.stringify(result), 'EX', 300)
  return result
}

export interface RecentTrade {
  id: string
  amount: string
  coin: string
  completedAt: string
  buyerUsername: string
  sellerUsername: string
  buyerFullName: string | null
  sellerFullName: string | null
}

export async function getRecentTrades(): Promise<RecentTrade[]> {
  const cacheKey = 'marketplace:recent-trades'
  const cached = await redis.get(cacheKey)
  if (cached) {
    try {
      return JSON.parse(cached) as RecentTrade[]
    } catch {
      // fall through
    }
  }

  const trades = await db.trade.findMany({
    where: { status: 'crypto_released', coin: 'USDT' },
    orderBy: { updatedAt: 'desc' },
    take: 20,
    select: {
      id: true,
      amount: true,
      coin: true,
      updatedAt: true,
      buyer: { select: { username: true, fullName: true } },
      seller: { select: { username: true, fullName: true } },
    },
  })

  const result: RecentTrade[] = trades.map((t) => ({
    id: t.id,
    amount: t.amount.toString(),
    coin: t.coin,
    completedAt: t.updatedAt.toISOString(),
    buyerUsername: t.buyer.username,
    sellerUsername: t.seller.username,
    buyerFullName: t.buyer.fullName ?? null,
    sellerFullName: t.seller.fullName ?? null,
  }))

  await redis.set(cacheKey, JSON.stringify(result), 'EX', 30)
  return result
}

type OffersMode = 'top' | 'latest' | 'pinned'

/** Most homepage "USDT Marketplace" slots that Points-boosted offers may take. */
const HOME_BOOST_SLOTS = 2

/** Trust-based score used to rank "top recommended" offers. */
function offerScore(ad: AdWithSeller): number {
  const s = ad.seller.tradeStats
  if (!s) return 0
  const completion = parseFloat(s.completionRate) || 0
  const rating = parseFloat(s.avgRating) || 0
  return (s.completedTrades * 2) + (completion * 100) + (rating * 10)
}

export async function getTopAds(): Promise<{
  buys: AdWithSeller[]
  sells: AdWithSeller[]
  usdt: AdWithSeller[]
  mode: OffersMode
}> {
  const cacheKey = 'top-ads:v2'
  const cached = await redis.get(cacheKey)
  if (cached) {
    try {
      return JSON.parse(cached) as { buys: AdWithSeller[]; sells: AdWithSeller[]; usdt: AdWithSeller[]; mode: OffersMode }
    } catch {
      // fall through
    }
  }

  // Admin-controlled ranking for the homepage "USDT Marketplace" section.
  const cfgRows = await db.platformConfig.findMany({
    where: { key: { in: ['home_offers_mode', 'home_pinned_ad_ids'] } },
    select: { key: true, value: true },
  })
  const cfg = Object.fromEntries(cfgRows.map((r) => [r.key, r.value]))
  const rawMode = (cfg['home_offers_mode'] ?? 'top').trim().toLowerCase()
  const mode: OffersMode = (['top', 'latest', 'pinned'].includes(rawMode) ? rawMode : 'top') as OffersMode
  const pinnedIds = (cfg['home_pinned_ad_ids'] ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean)

  const sellerInclude = {
    select: {
      id: true,
      username: true,
      fullName: true,
      avatarUrl: true,
      createdAt: true,
      lastSeenAt: true,
      ...AVAILABILITY_SELECT,
      tradeStats: {
        select: {
          badge: true,
          equippedBadge: true, equippedCosmetics: true,
          completionRate: true,
          totalTrades: true,
          completedTrades: true,
          avgRating: true,
          avgResponseMinutes: true,
          avgReleaseMinutes: true,
          totalVolumePKR: true,
          totalReviews: true,
        },
      },
      collateralLocks: {
        where: { status: 'locked' as const },
        select: { id: true },
        take: 1,
      },
      merchant: {
        select: { id: true, businessName: true, status: true },
      },
    },
  }

  const [platformTz, activeHoursOn] = await Promise.all([getPlatformTimezone(), isActiveHoursFeatureOn()])
  const [buyAds, sellAds, poolAds, boostedAds] = await Promise.all([
    db.ad.findMany({
      where: { status: 'active', side: 'buy', coin: 'USDT' },
      orderBy: { price: 'desc' },
      take: 6,
      include: { user: sellerInclude },
    }),
    db.ad.findMany({
      where: { status: 'active', side: 'sell', coin: 'USDT' },
      orderBy: { price: 'asc' },
      take: 6,
      include: { user: sellerInclude },
    }),
    // Pool of recent active USDT offers (both sides) used to build the unified
    // "USDT Marketplace" section per the admin-selected ranking mode.
    db.ad.findMany({
      where: { status: 'active', coin: 'USDT' },
      orderBy: { createdAt: 'desc' },
      take: 40,
      include: { user: sellerInclude },
    }),
    // Points-boosted USDT ads (any age), longest remaining boost first.
    db.ad.findMany({
      where: { status: 'active', coin: 'USDT', boostedUntil: { gt: new Date() } },
      orderBy: { boostedUntil: 'desc' },
      take: HOME_BOOST_SLOTS,
      include: { user: sellerInclude },
    }),
  ])

  function mapAd(ad: typeof buyAds[0]): AdWithSeller {
    const stats = ad.user.tradeStats
    const merchant = ad.user.merchant
    return {
      id: ad.id,
      side: ad.side,
      coin: ad.coin,
      network: ad.network,
      priceType: ad.priceType,
      price: ad.price.toString(),
      floatOffset: ad.floatOffset.toString(),
      availableAmount: ad.availableAmount.toString(),
      minOrder: ad.minOrder.toString(),
      maxOrder: ad.maxOrder.toString(),
      paymentMethods: ad.paymentMethods,
      tradeWindow: ad.tradeWindow,
      terms: ad.terms,
      status: ad.status,
      createdAt: ad.createdAt,
      boostedUntil: ad.boostedUntil && ad.boostedUntil > new Date() ? ad.boostedUntil.toISOString() : null,
      seller: {
        id: ad.user.id,
        username: ad.user.username,
        fullName: (ad.user as { fullName?: string | null }).fullName ?? null,
        avatarUrl: (ad.user as { avatarUrl?: string | null }).avatarUrl ?? null,
        badge: stats?.badge ?? 'new',
        equippedBadge: stats?.equippedBadge ?? null,
        equippedCosmetics: stats?.equippedCosmetics ?? null,
        lastSeenAt: ad.user.lastSeenAt?.toISOString() ?? null,
        joinedAt: (ad.user as { createdAt?: Date | null }).createdAt?.toISOString() ?? null,
        isMerchant: !!merchant && merchant.status === 'approved',
        merchantId: merchant?.status === 'approved' ? (merchant.id ?? null) : null,
        merchantName: merchant?.status === 'approved' ? (merchant.businessName ?? null) : null,
        tradeStats: stats
          ? {
              completionRate: stats.completionRate.toString(),
              totalTrades: stats.totalTrades,
              completedTrades: stats.completedTrades,
              avgRating: stats.avgRating.toString(),
              avgResponseMinutes: stats.avgResponseMinutes ?? null,
              avgReleaseMinutes: stats.avgReleaseMinutes ?? null,
              totalVolumePKR: stats.totalVolumePKR?.toString() ?? null,
              totalReviews: stats.totalReviews ?? null,
            }
          : null,
        hasCollateral: ad.user.collateralLocks.length > 0,
        availability: computeAvailability(ad.user, platformTz, activeHoursOn),
      },
    }
  }

  // Build the unified USDT list per the admin-selected ranking mode.
  const pool = poolAds.map(mapAd) // already newest-first from the query
  const boosted = boostedAds.map(mapAd)
  const HOME_LIMIT = 4
  // Admin-pinned offers keep first place; boosted offers take the next slots (at most
  // HOME_BOOST_SLOTS so the section stays mostly trust-ranked), then the ranked rest.
  const withBoost = (head: AdWithSeller[], rest: AdWithSeller[]): AdWithSeller[] => {
    const seen = new Set(head.map((a) => a.id))
    const lift = boosted.filter((a) => !seen.has(a.id))
    const liftIds = new Set(lift.map((a) => a.id))
    return [...head, ...lift, ...rest.filter((a) => !seen.has(a.id) && !liftIds.has(a.id))].slice(0, HOME_LIMIT)
  }
  let usdt: AdWithSeller[]
  if (mode === 'latest') {
    usdt = withBoost([], pool)
  } else if (mode === 'pinned' && pinnedIds.length > 0) {
    const byId = new Map(pool.map((a) => [a.id, a]))
    const pinned = pinnedIds.map((id) => byId.get(id)).filter((a): a is AdWithSeller => Boolean(a))
    // Fill remaining slots with top-ranked offers not already pinned.
    const pinnedSet = new Set(pinned.map((a) => a.id))
    const filler = [...pool].filter((a) => !pinnedSet.has(a.id)).sort((a, b) => offerScore(b) - offerScore(a))
    usdt = withBoost(pinned, filler)
  } else {
    // 'top' (default): rank by trust score.
    usdt = withBoost([], [...pool].sort((a, b) => offerScore(b) - offerScore(a)))
  }

  const result = {
    buys: buyAds.map(mapAd),
    sells: sellAds.map(mapAd),
    usdt,
    mode,
  }

  await redis.set(cacheKey, JSON.stringify(result), 'EX', 120)
  return result
}

export async function getPublicConfig(): Promise<PublicConfig> {
  const cacheKey = 'public-config'
  const cached = await redis.get(cacheKey)
  if (cached) {
    try {
      return JSON.parse(cached) as PublicConfig
    } catch {
      // fall through
    }
  }

  const configKeys = [
    'site_notice',
    'site_notice_type',
    'geo_block_enabled',
    'referral_reward_pkr',
    'home_faqs',
    'kyc_limit_basic_daily',
    'kyc_limit_enhanced_daily',
    'noncustodial_p2p_enabled',
    'noncustodial_max_order_usdt_l1',
    'noncustodial_max_order_usdt_l2',
    'maker_bond_enabled',
    'maker_bond_ratio_pct',
  ]

  const rows = await db.platformConfig.findMany({
    where: { key: { in: configKeys } },
  })

  const map: Record<string, string> = {}
  for (const row of rows) {
    map[row.key] = row.value
  }

  let homeFaqs: unknown[] = []
  try {
    homeFaqs = JSON.parse(map['home_faqs'] ?? '[]') as unknown[]
  } catch {
    homeFaqs = []
  }

  const result: PublicConfig = {
    siteNotice: map['site_notice'] ?? null,
    siteNoticeType: map['site_notice_type'] ?? null,
    geoBlockEnabled: map['geo_block_enabled'] === 'true',
    referralRewardPkr: parseFloat(map['referral_reward_pkr'] ?? '0'),
    homeFaqs,
    kycLimitBasicDaily: parseFloat(map['kyc_limit_basic_daily'] ?? '50000'),
    kycLimitEnhancedDaily: parseFloat(map['kyc_limit_enhanced_daily'] ?? '200000'),
    nonCustodialP2p: map['noncustodial_p2p_enabled'] === 'true',
    nonCustodialMaxOrderUsdtL1: parseFloat(map['noncustodial_max_order_usdt_l1'] ?? '50'),
    nonCustodialMaxOrderUsdtL2: parseFloat(map['noncustodial_max_order_usdt_l2'] ?? '500'),
    makerBondEnabled: map['maker_bond_enabled'] === 'true',
    makerBondRatioPct: parseFloat(map['maker_bond_ratio_pct'] ?? '10'),
  }

  await redis.set(cacheKey, JSON.stringify(result), 'EX', 60)
  return result
}

export interface AdsResult {
  ads: AdWithSeller[]
  total: number
  page: number
  limit: number
  totalPages: number
}

export async function getAds(params: GetAdsParams): Promise<AdsResult> {
  const page = params.page ?? 1
  const limit = Math.min(params.limit ?? 20, 50)
  const skip = (page - 1) * limit

  const ALLOWED_NETWORKS = ['BEP20', 'Aptos']

  // Resolve payment method label filter to matching IDs. The dropdown sends a
  // human label ("JazzCash", "HBL"), not the lowercase enum — casting it raw to
  // `type` throws a Prisma enum error, so map it via the shared resolver.
  let paymentMethodIdFilter: string[] | undefined
  if (params.paymentMethod) {
    paymentMethodIdFilter = await resolvePaymentMethodIdsByLabel(params.paymentMethod)
  }

  // Seller/merchant search: match by username, legal name, or merchant business
  // name (case-insensitive) so users can find a trusted counterparty by name.
  const userAnd: Prisma.UserWhereInput[] = []
  if (params.merchantId) userAnd.push({ merchant: { id: params.merchantId } })
  if (params.seller?.trim()) {
    const q = params.seller.trim()
    userAnd.push({
      OR: [
        { username: { contains: q, mode: 'insensitive' } },
        { fullName: { contains: q, mode: 'insensitive' } },
        { merchant: { businessName: { contains: q, mode: 'insensitive' } } },
      ],
    })
  }

  // Admin-only param — validate against the real enum instead of trusting the
  // raw query string, so a bad/typo'd value 400s cleanly instead of throwing
  // an unhandled Prisma validation error.
  const VALID_AD_STATUSES = new Set<string>(Object.values(AdStatus))
  if (params.status && params.status !== 'all' && !VALID_AD_STATUSES.has(params.status)) {
    throw Errors.VALIDATION_ERROR(`Invalid status filter: ${params.status}`)
  }

  const where: Prisma.AdWhereInput = {
    coin: 'USDT',
    // Admin-only: 'all' means no status filter at all; otherwise default to
    // active (public callers never pass `status`, so their behavior is unchanged).
    ...(params.status === 'all' ? {} : { status: (params.status as AdStatus | undefined) ?? 'active' }),
    ...(params.side ? { side: params.side as 'buy' | 'sell' } : {}),
    ...(params.network && ALLOWED_NETWORKS.includes(params.network) ? { network: params.network } : {}),
    ...(paymentMethodIdFilter
      ? paymentMethodIdFilter.length > 0
        ? { paymentMethods: { hasSome: paymentMethodIdFilter } }
        : { id: 'no-match' }
      : {}),
    ...(params.minAmount !== undefined ? { minOrder: { lte: new Prisma.Decimal(params.minAmount) } } : {}),
    ...(params.maxAmount !== undefined ? { maxOrder: { gte: new Prisma.Decimal(params.maxAmount) } } : {}),
    ...(userAnd.length ? { user: { AND: userAnd } } : {}),
  }

  const sellerInclude = {
    select: {
      id: true,
      username: true,
      fullName: true,
      avatarUrl: true,
      createdAt: true,
      lastSeenAt: true,
      ...AVAILABILITY_SELECT,
      tradeStats: {
        select: {
          badge: true,
          equippedBadge: true, equippedCosmetics: true,
          completionRate: true,
          totalTrades: true,
          completedTrades: true,
          avgRating: true,
          avgResponseMinutes: true,
          avgReleaseMinutes: true,
          totalVolumePKR: true,
          totalReviews: true,
        },
      },
      collateralLocks: {
        where: { status: 'locked' as const },
        select: { id: true },
        take: 1,
      },
      merchant: {
        select: { id: true, businessName: true, status: true },
      },
    },
  }

  const [platformTz, activeHoursOn] = await Promise.all([getPlatformTimezone(), isActiveHoursFeatureOn()])
  // Boosted ads (boostedUntil in the future) are listed first, newest first, then the
  // rest by recency. Done as two queries so an expired boost needs no cleanup job:
  // it simply stops matching the boosted set.
  const now = new Date()
  const boostedWhere: Prisma.AdWhereInput = { AND: [where, { boostedUntil: { gt: now } }] }
  const restWhere: Prisma.AdWhereInput = { AND: [where, { OR: [{ boostedUntil: null }, { boostedUntil: { lte: now } }] }] }
  // Order: Points-boosted ads, then (when rank priority is on) ads from Elite-rank sellers, then the rest.
  const elitePriority = await isEliteListingPriorityOn()
  const eliteUser: Prisma.AdWhereInput = { user: { tradeStats: { badge: 'elite' } } }
  const segments: Prisma.AdWhereInput[] = elitePriority
    ? [boostedWhere, { AND: [restWhere, eliteUser] }, { AND: [restWhere, { NOT: eliteUser }] }]
    : [boostedWhere, restWhere]
  const counts = await Promise.all(segments.map((w) => db.ad.count({ where: w })))
  const total = counts.reduce((a, b) => a + b, 0)
  type AdRow = Awaited<ReturnType<typeof db.ad.findMany<{ include: { user: typeof sellerInclude } }>>>[number]
  const rawItems: AdRow[] = []
  let segStart = 0
  for (let i = 0; i < segments.length && rawItems.length < limit; i++) {
    const segCount = counts[i]!
    const segSkip = Math.max(0, skip - segStart)
    segStart += segCount
    if (segSkip >= segCount) continue
    const rows = await db.ad.findMany({
      where: segments[i]!,
      skip: segSkip,
      take: limit - rawItems.length,
      orderBy: { createdAt: 'desc' },
      include: { user: sellerInclude },
    })
    rawItems.push(...rows)
  }

  // Resolve payment method IDs to their type strings for display
  const allPmIds = [...new Set(rawItems.flatMap((ad) => ad.paymentMethods))]
  const pmTypeMap = new Map<string, string>()
  if (allPmIds.length > 0) {
    const pms = await db.paymentMethod.findMany({
      where: { id: { in: allPmIds } },
      select: { id: true, type: true },
    })
    for (const pm of pms) pmTypeMap.set(pm.id, pm.type)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items: AdWithSeller[] = (rawItems as any[]).map((ad) => {
    const stats = ad.user.tradeStats
    const merchant = ad.user.merchant
    const resolvedMethods = [...new Set(
      (ad.paymentMethods as string[]).map((id) => pmTypeMap.get(id) ?? id)
    )]
    return {
      id: ad.id,
      side: ad.side,
      coin: ad.coin,
      network: ad.network,
      priceType: ad.priceType,
      price: ad.price.toString(),
      floatOffset: ad.floatOffset.toString(),
      availableAmount: ad.availableAmount.toString(),
      minOrder: ad.minOrder.toString(),
      maxOrder: ad.maxOrder.toString(),
      paymentMethods: resolvedMethods,
      tradeWindow: ad.tradeWindow,
      terms: ad.terms,
      status: ad.status,
      createdAt: ad.createdAt,
      boostedUntil: ad.boostedUntil && ad.boostedUntil > now ? ad.boostedUntil.toISOString() : null,
      seller: {
        id: ad.user.id,
        username: ad.user.username,
        fullName: (ad.user as { fullName?: string | null }).fullName ?? null,
        avatarUrl: (ad.user as { avatarUrl?: string | null }).avatarUrl ?? null,
        badge: stats?.badge ?? 'new',
        equippedBadge: stats?.equippedBadge ?? null,
        equippedCosmetics: stats?.equippedCosmetics ?? null,
        lastSeenAt: ad.user.lastSeenAt?.toISOString() ?? null,
        joinedAt: (ad.user as { createdAt?: Date | null }).createdAt?.toISOString() ?? null,
        isMerchant: !!merchant && merchant.status === 'approved',
        merchantId: merchant?.status === 'approved' ? (merchant.id ?? null) : null,
        merchantName: merchant?.status === 'approved' ? (merchant.businessName ?? null) : null,
        tradeStats: stats
          ? {
              completionRate: stats.completionRate.toString(),
              totalTrades: stats.totalTrades,
              completedTrades: stats.completedTrades,
              avgRating: stats.avgRating.toString(),
              avgResponseMinutes: stats.avgResponseMinutes ?? null,
              avgReleaseMinutes: stats.avgReleaseMinutes ?? null,
              totalVolumePKR: stats.totalVolumePKR?.toString() ?? null,
              totalReviews: stats.totalReviews ?? null,
            }
          : null,
        hasCollateral: ad.user.collateralLocks.length > 0,
        availability: computeAvailability(ad.user, platformTz, activeHoursOn),
      },
    }
  })

  // Maker-bond availability annotation (flag-gated). When the bond is ON, mark
  // ads whose maker can't cover the bond for even their min order, so the UI can
  // show "maker unavailable" instead of letting the buyer hit a trade-time
  // rejection. One batched balance query for the whole page (no N+1).
  const disputedSellers = await getDisputedUserIds(items.map((i) => i.seller.id))
  for (const it of items) if (disputedSellers.has(it.seller.id)) it.seller.disputed = true

  const bondCfg = await getBondConfig()
  if (bondCfg.enabled && items.length > 0) {
    const makerIds = [...new Set(items.map((it) => it.seller.id))]
    const balRows = await db.$queryRaw<Array<{ userId: string; avail: string }>>`
      SELECT "userId", COALESCE(SUM(balance - "lockedBalance"), 0)::text AS avail
      FROM "Wallet"
      WHERE "userId" IN (${Prisma.join(makerIds)}) AND coin = 'USDT'
      GROUP BY "userId"
    `
    const availByMaker = new Map<string, Prisma.Decimal>()
    for (const r of balRows) availByMaker.set(r.userId, new Prisma.Decimal(r.avail))
    for (const it of items) {
      const avail = availByMaker.get(it.seller.id) ?? new Prisma.Decimal(0)
      const bondForMin = computeBondUsdt(it.minOrder, bondCfg)
      it.makerBondInsufficient = avail.lt(bondForMin)
    }
  }

  return {
    ads: items,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  }
}

// ─── Market Rates Summary (internal listing-based) ──────────────────────────────
//
// Powers the homepage "RupChain Market Calculator". Every rate is derived from
// RupChain's own active listings — NO external price API is consulted:
//   • USDT      — average PKR price across active USDT marketplace ads
//   • CTM       — average pricePerUnit (PKR) across active listings, per token
//   • Gas fees  — platform selling price of each public chain's native gas token
//
// USD→PKR conversions use the internal USDT marketplace average (falling back to
// the cached rate:USD_PKR only when no active USDT listings exist).

export interface MarketRateUsdt {
  buyRatePkr: number | null
  sellRatePkr: number | null
  buyListingCount: number
  sellListingCount: number
}

export interface MarketRateToken {
  symbol: string
  name: string
  slug: string
  buyRateUsdt: number | null
  sellRateUsdt: number | null
  buyPricePkr: number | null
  sellPricePkr: number | null
  buyListingCount: number
  sellListingCount: number
}

export interface MarketRatesSummary {
  usdt: MarketRateUsdt
  communityTokens: MarketRateToken[]
  gasFees: MarketRateToken[]
  updatedAt: string
}

const STABLE_SYMBOLS = new Set(['USDT', 'USDC', 'BUSD', 'DAI', 'TUSD', 'USDP'])

// Reads a native token's live USD price from Redis (same source the gas page
// uses). Stablecoins are pegged 1:1. Returns 0 when no usable price is cached —
// callers treat 0 as "no rate available" and never show a fabricated price.
async function readUsdPrice(symbol: string): Promise<number> {
  const sym = symbol.toUpperCase()
  if (STABLE_SYMBOLS.has(sym)) return 1
  const raw = await redis.get(`rate:${sym}`)
  if (!raw) return 0
  try {
    const parsed = JSON.parse(raw) as { usdPrice?: number }
    return parsed.usdPrice && parsed.usdPrice > 0 ? parsed.usdPrice : 0
  } catch {
    return 0
  }
}

export interface UsdtMarketInsight {
  avg: number | null
  buyAvg: number | null
  sellAvg: number | null
  sampleSize: number
  lowData: boolean
  dataSource: 'active_listings' | 'none'
}

/**
 * USDT marketplace price snapshot derived from OUR OWN active listings (latest N
 * by recency). Mirrors the CTM market-insight box ("from listings") and serves
 * two purposes: (1) the reference for the price-margin guardrail, and (2) the
 * create-ad insight box. The new listing being created is NOT yet persisted, so
 * the average reflects current peers.
 */
export async function getUsdtMarketInsight(): Promise<UsdtMarketInsight> {
  const SAMPLE = 30
  const listings = await db.ad.findMany({
    where: { status: 'active', coin: 'USDT' },
    orderBy: { updatedAt: 'desc' },
    take: SAMPLE,
    select: { price: true, side: true },
  })
  if (listings.length === 0) {
    return { avg: null, buyAvg: null, sellAvg: null, sampleSize: 0, lowData: true, dataSource: 'none' }
  }
  const round2 = (n: number) => parseFloat(n.toFixed(2))
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const all = listings.map((l) => Number(l.price))
  const buy = listings.filter((l) => l.side === 'buy').map((l) => Number(l.price))
  const sell = listings.filter((l) => l.side === 'sell').map((l) => Number(l.price))
  return {
    avg: round2(mean(all)),
    buyAvg: buy.length ? round2(mean(buy)) : null,
    sellAvg: sell.length ? round2(mean(sell)) : null,
    sampleSize: listings.length,
    lowData: listings.length < 3,
    dataSource: 'active_listings',
  }
}

export interface UsdtReferenceRate {
  rate: number | null
  source: 'recent_trades' | 'active_listings' | 'fx_spot' | 'none'
  sampleSize: number
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

export interface UsdtSideRates {
  buyRatePkr: number | null
  sellRatePkr: number | null
  buySample: number
  sellSample: number
}

// USDT→PKR rate split by ad side, for anywhere that converts PKR into a USDT
// estimate in a specific direction (a token being bought vs. sold, gas being
// bought, etc). Buy and sell carry a real spread, so a single blended number
// is wrong for either direction. Median of the latest 20 active ads per side
// keeps one stale/mispriced listing from skewing the number (same reasoning
// as getUsdtReferenceRate below); a side with no active listings falls back
// to the other side, then to the FX spot rate.
export async function getUsdtSideRates(): Promise<UsdtSideRates> {
  const SAMPLE = 20
  const [buyListings, sellListings] = await Promise.all([
    db.ad.findMany({
      where: { status: 'active', coin: 'USDT', side: 'buy' },
      orderBy: { updatedAt: 'desc' },
      take: SAMPLE,
      select: { price: true },
    }),
    db.ad.findMany({
      where: { status: 'active', coin: 'USDT', side: 'sell' },
      orderBy: { updatedAt: 'desc' },
      take: SAMPLE,
      select: { price: true },
    }),
  ])
  const round2 = (n: number) => parseFloat(n.toFixed(2))
  const buyPrices = buyListings.map((l) => Number(l.price)).filter((n) => n > 0)
  const sellPrices = sellListings.map((l) => Number(l.price)).filter((n) => n > 0)

  let fxSpot: number | null = null
  const readFxSpot = async () => {
    if (fxSpot !== null) return fxSpot
    const raw = (await redis.get('rate:USDT')) ?? (await redis.get('rate:USD_PKR'))
    if (raw) {
      try {
        const p = JSON.parse(raw) as { rate?: number }
        fxSpot = typeof p.rate === 'number' ? p.rate : parseFloat(raw)
      } catch {
        fxSpot = parseFloat(raw)
      }
      if (!(fxSpot! > 0)) fxSpot = null
    }
    return fxSpot
  }

  const buyMedian = buyPrices.length ? round2(median(buyPrices)) : null
  const sellMedian = sellPrices.length ? round2(median(sellPrices)) : null

  const buyRatePkr = buyMedian ?? sellMedian ?? (await readFxSpot())
  const sellRatePkr = sellMedian ?? buyMedian ?? (await readFxSpot())

  return {
    buyRatePkr,
    sellRatePkr,
    buySample: buyPrices.length,
    sellSample: sellPrices.length,
  }
}

// Marketplace-facing USDT→PKR reference rate. Unlike getRateCoin (which is the
// external FX spot rate, ~USDT≈USD≈PKR), this reflects what people actually pay
// on THIS platform: median of recent completed USDT trades, falling back to the
// median of active USDT listings, then to the FX spot rate. Median (not mean)
// keeps one off-price outlier from skewing the headline number.
export async function getUsdtReferenceRate(): Promise<UsdtReferenceRate> {
  const cacheKey = 'marketplace:usdt-reference-rate'
  const cached = await redis.get(cacheKey)
  if (cached) {
    try { return JSON.parse(cached) as UsdtReferenceRate } catch { /* fall through */ }
  }

  const round2 = (n: number) => parseFloat(n.toFixed(2))
  let result: UsdtReferenceRate

  // 1. Median of the latest 20 completed USDT trades (actual transacted price)
  const trades = await db.trade.findMany({
    where: { status: 'crypto_released', coin: 'USDT' },
    orderBy: { updatedAt: 'desc' },
    take: 20,
    select: { price: true },
  })
  const tradePrices = trades.map((t) => Number(t.price)).filter((n) => n > 0)

  if (tradePrices.length >= 3) {
    result = { rate: round2(median(tradePrices)), source: 'recent_trades', sampleSize: tradePrices.length }
  } else {
    // 2. Median of the latest 20 active USDT listings
    const listings = await db.ad.findMany({
      where: { status: 'active', coin: 'USDT' },
      orderBy: { updatedAt: 'desc' },
      take: 20,
      select: { price: true },
    })
    const listPrices = listings.map((l) => Number(l.price)).filter((n) => n > 0)
    if (listPrices.length > 0) {
      result = { rate: round2(median(listPrices)), source: 'active_listings', sampleSize: listPrices.length }
    } else {
      // 3. FX spot fallback (rate:USDT is JSON; rate:USD_PKR is a plain number)
      const raw = (await redis.get('rate:USDT')) ?? (await redis.get('rate:USD_PKR'))
      let spot: number | null = null
      if (raw) {
        try {
          const p = JSON.parse(raw) as { rate?: number }
          spot = typeof p.rate === 'number' ? p.rate : parseFloat(raw)
        } catch {
          spot = parseFloat(raw)
        }
        if (!(spot > 0)) spot = null
      }
      result = { rate: spot !== null ? round2(spot) : null, source: spot !== null ? 'fx_spot' : 'none', sampleSize: 0 }
    }
  }

  await redis.set(cacheKey, JSON.stringify(result), 'EX', 30)
  return result
}

// ─── USDT price history (for the marketplace chart) ──────────────────────────
// Source of truth = completed USDT trades on THIS platform (their transacted
// PKR-per-USDT price, timestamped at crypto_released). Same OHLC bucketing as
// the CTM token chart (lib/priceHistory).
export interface UsdtPriceHistory extends PriceHistoryResult {
  /** Price unit is PKR per 1 USDT. */
  currency: 'PKR'
}

export async function getUsdtPriceHistory(range: PriceRange): Promise<UsdtPriceHistory> {
  const now = new Date()

  let earliest: Date | null = null
  if (range === 'all') {
    const first = await db.trade.findFirst({
      where: { status: 'crypto_released', coin: 'USDT', releasedAt: { not: null } },
      select: { releasedAt: true },
      orderBy: { releasedAt: 'asc' },
    })
    earliest = first?.releasedAt ?? null
  }
  const from = priceRangeStart(range, now, earliest)

  const rows = await db.trade.findMany({
    where: { status: 'crypto_released', coin: 'USDT', releasedAt: { gte: from, lte: now } },
    select: { price: true, releasedAt: true },
    orderBy: { releasedAt: 'asc' },
  })
  const trades = rows.map((r) => ({ price: Number(r.price), at: r.releasedAt as Date }))

  const history = buildPriceHistory(trades, range, from, now)
  return { ...history, currency: 'PKR' }
}

export async function getMarketRatesSummary(): Promise<MarketRatesSummary> {
  const cacheKey = 'market-rates-summary'
  const cached = await redis.get(cacheKey)
  if (cached) {
    try {
      return JSON.parse(cached) as MarketRatesSummary
    } catch {
      // fall through
    }
  }

  const now = new Date()

  // Only the latest 20 active/updated listings feed each average, so the rate
  // reflects current market conditions rather than stale historical listings.
  const RATE_SAMPLE_SIZE = 20

  // ── 1. USDT marketplace — buy/sell median PKR rate (see getUsdtSideRates) ──
  const usdtRates = await getUsdtSideRates()
  const { buyRatePkr: usdtBuyRatePkr, sellRatePkr: usdtSellRatePkr } = usdtRates

  // ── 2. Community tokens — buy/sell median price across the latest 20 active listings per token ──
  // First find which tokens currently have active listings, then average each
  // token's most-recently-updated 20 listings (not its entire history).
  const ctmTokenIds = await db.ctmListing.groupBy({
    by: ['tokenId'],
    where: {
      status: 'active',
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], ...presentMaker(now),
    },
  })

  const tokenIds = ctmTokenIds.map((g) => g.tokenId)
  const tokens = tokenIds.length
    ? await db.ctmToken.findMany({
        where: { id: { in: tokenIds } },
        select: { id: true, symbol: true, name: true, slug: true },
      })
    : []
  const tokenMap = new Map(tokens.map((t) => [t.id, t]))

  const communityTokens: MarketRateToken[] = (
    await Promise.all(
      tokenIds.map(async (tokenId): Promise<MarketRateToken | null> => {
        const meta = tokenMap.get(tokenId)
        if (!meta) return null
        const listings = await db.ctmListing.findMany({
          where: {
            tokenId,
            status: 'active',
            OR: [{ expiresAt: null }, { expiresAt: { gt: now } }], ...presentMaker(now),
          },
          orderBy: { updatedAt: 'desc' },
          take: RATE_SAMPLE_SIZE,
          select: { pricePerUnit: true, side: true },
        })
        // Listing side is the maker's action ('sell' = maker sells the token,
        // i.e. what the "Buy Tokens" tab shows a taker; 'buy' = maker buys the
        // token, the "Sell Tokens" tab). Buy/sell carry a real price spread, so
        // each is priced against its OWN matching-direction USDT rate below
        // rather than one blended PKR/USDT figure.
        const buyListings = listings.filter((l) => l.side === 'buy')
        const sellListings = listings.filter((l) => l.side === 'sell')
        const avg = (xs: typeof listings) => xs.length
          ? xs.reduce((sum, l) => sum + Number(l.pricePerUnit), 0) / xs.length
          : null
        const buyPricePkr = avg(buyListings)
        const sellPricePkr = avg(sellListings)
        return {
          symbol: meta.symbol,
          name: meta.name,
          slug: meta.slug,
          buyPricePkr,
          sellPricePkr,
          buyRateUsdt: buyPricePkr !== null && usdtBuyRatePkr ? buyPricePkr / usdtBuyRatePkr : null,
          sellRateUsdt: sellPricePkr !== null && usdtSellRatePkr ? sellPricePkr / usdtSellRatePkr : null,
          buyListingCount: buyListings.length,
          sellListingCount: sellListings.length,
        }
      }),
    )
  )
    .filter((x): x is MarketRateToken => x !== null)
    .sort((a, b) => (b.buyListingCount + b.sellListingCount) - (a.buyListingCount + a.sellListingCount))

  // ── 3. Gas fees — platform price of each public chain's native gas token ──
  // Gas is a platform-run service (not a P2P listing market), so the "rate" is
  // the live native-token price the platform sells at — exactly what the /gas
  // page quotes. PKR is derived via the internal USD→PKR factor above.
  const gasChains = await db.gasChainConfig.findMany({
    where: { isActive: true },
    orderBy: { displayOrder: 'asc' },
    include: {
      tokens: {
        where: { isActive: true, tokenType: 'native' },
        orderBy: { displayOrder: 'asc' },
        take: 1,
      },
    },
  })

  const gasFees: MarketRateToken[] = []
  for (const chain of gasChains) {
    const state = (chain.readinessState ?? 'inactive') as ChainReadinessState
    if (!isPubliclyVisible(state)) continue
    const native = chain.tokens[0]
    if (!native) continue
    const usd = await readUsdPrice(native.priceSymbol)
    if (usd <= 0) continue // never show a fabricated price
    // Buying gas is a PKR→USDT-equivalent acquisition — same direction as a
    // token "Buy" listing, so it's priced off the sell-side USDT rate (the
    // rate a buyer pays for USDT on this platform).
    gasFees.push({
      symbol: chain.symbol,
      name: `${chain.name} Gas`,
      slug: chain.slug,
      buyPricePkr: usdtSellRatePkr ? usd * usdtSellRatePkr : null,
      sellPricePkr: null,
      buyRateUsdt: usd,
      sellRateUsdt: null,
      buyListingCount: 1,
      sellListingCount: 0,
    })
  }

  const result: MarketRatesSummary = {
    usdt: {
      buyRatePkr: usdtBuyRatePkr,
      sellRatePkr: usdtSellRatePkr,
      buyListingCount: usdtRates.buySample,
      sellListingCount: usdtRates.sellSample,
    },
    communityTokens,
    gasFees,
    updatedAt: now.toISOString(),
  }

  await redis.set(cacheKey, JSON.stringify(result), 'EX', 60)
  return result
}
