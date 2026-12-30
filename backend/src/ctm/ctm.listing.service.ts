import { assertNotOnTradingHold, getDisputedUserIds } from '../lib/tradingHold'
import { assertMakerEligible, decideInitialStatus } from '../lib/makerGate'
import { db } from '../lib/prisma'
import { awaySince, presentMaker } from './ctm.away'
import { RANK_STATS_SELECT, rankListings } from '../lib/traderRank'
import { isEliteListingPriorityOn } from '../services/rankPerks.service'
import { pageTrades, parseTradeLimit } from '../lib/activityTradeLimit'
import { AppError } from '../lib/errors'
import { maskMethods, publicCtmListing } from '../lib/privateListing'
import { assertTokenAddressFormat } from './ctm.address'
import { effectiveCapForTier } from './ctm.tier'
import { Prisma } from '@prisma/client'
import type { CtmSettlementType, CtmListingStatus, CtmTradeStatus } from '@prisma/client'
import { FLAGS, isFlagEnabled, getNumberConfig } from '../services/platformFlags.service'
import { getBondConfig, computeBondUsdt } from '../services/makerBond.service'
import { notify } from '../lib/notify'
import { autoShareToOwnerChannels } from '../services/channel.service'
import { resolvePaymentMethodIdsByLabel } from '../lib/paymentMethods'
import { checkPriceMargin, marginRejectionMessage } from '../lib/priceGuardrail'
import { getTokenMarketInsight } from './ctm.token.service'
import { isCtmUsdtPaymentEnabled, CTM_USDT_METHOD_VALUES } from './ctm.usdtPayment'

type Tx = Prisma.TransactionClient

export interface CreateListingInput {
  tokenId: string
  side: 'buy' | 'sell'
  settlementType: CtmSettlementType
  pricePerUnit: number
  totalAmount: number
  minOrderTokens: number
  maxOrderTokens: number
  settlementMethod?: string
  tokenDeliveryType?: 'blockchain' | 'email' | 'username'
  settlementNote?: string
  paymentMethods: string[]
  tradeWindowMins?: number
  terms?: string
  requiresProof?: boolean
  proofInstructions?: string
  expiresAt?: Date
  // USDT-as-payment (flag+ready gated). Ignored unless isCtmUsdtPaymentEnabled().
  paymentCurrency?: 'PKR' | 'USDT'
  usdtPaymentMethods?: string[]
  usdtSettlementDestinations?: { method: string; address: string; label?: string }[]
}

const PM_LABELS: Record<string, string> = {
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
  sadapay: 'SadaPay',
  nayapay: 'NayaPay',
  bank_transfer: 'Bank Transfer',
}

async function resolvePaymentMethods(ids: string[]) {
  if (ids.length === 0) return []
  const methods = await db.paymentMethod.findMany({
    where: { id: { in: ids } },
    select: { id: true, type: true, accountName: true, bankName: true, mobileNumber: true, ibanNumber: true, accountNumber: true },
  })
  return ids.map((id) => {
    const m = methods.find((x) => x.id === id)
    if (!m) return { id, type: 'unknown', label: 'Unknown' }
    const label = m.type === 'bank_transfer' ? (m.bankName ?? 'Bank Transfer') : (PM_LABELS[m.type] ?? m.type)
    // `ref` = the account's number/IBAN so the taker sees WHICH account they'll
    // pay to / accept from — not just the method name.
    const ref = m.mobileNumber ?? m.accountNumber ?? m.ibanNumber ?? undefined
    return { id, type: m.type as string, label, ...(ref ? { ref } : {}), accountName: m.accountName }
  })
}

export interface ListingsFilter {
  tokenId?: string
  side?: string
  paymentMethod?: string
  page?: number
  limit?: number
  merchantProfileId?: string
  status?: CtmListingStatus
  adminView?: boolean
  tier?: string
  sortBy?: string
  sortDir?: 'asc' | 'desc'
  seller?: string
  /** PKR range, public browse only: listings whose own order limits overlap it. */
  minAmount?: number
  maxAmount?: number
  /** "My Listings" only — defaults to false (hide archived); true shows only archived. */
  archived?: boolean
}

export async function createListing(userId: string, data: CreateListingInput) {
  await assertNotOnTradingHold(userId, 'post')
  await assertMakerEligible(userId)
  const initialStatus = await decideInitialStatus(userId, null)
  let merchantProfile = await db.ctmMerchantProfile.findUnique({
    where: { userId },
    include: { merchant: { select: { status: true } } },
  })
  // Self-service CTM makers: any KYC-approved user may create listings without the
  // legacy Merchant-approval funnel (100 USDT collateral + admin sign-off). If no
  // profile exists yet, auto-provision an active one on first listing. The per-tier
  // and Level 1/Level 2 caps below still bound how much a maker can list.
  if (!merchantProfile) {
    const kyc = await db.user.findUnique({ where: { id: userId }, select: { kycStatus: true } })
    if (kyc?.kycStatus !== 'approved') {
      throw new AppError('KYC_REQUIRED', 'Complete KYC verification to create CTM listings', 403)
    }
    merchantProfile = await db.ctmMerchantProfile.create({
      data: { userId, settlementInstructions: {}, isActive: true },
      include: { merchant: { select: { status: true } } },
    })
  }
  if (!merchantProfile.isActive) throw new AppError('FORBIDDEN', 'Your CTM merchant profile is suspended', 403)

  const user = await db.user.findUnique({ where: { id: userId }, select: { kycLevel: true } })

  // Non-custodial trust model: Level 2 (enhanced) makers list freely; Level 1
  // (basic) makers may keep `l1Max` (default 1) active listings PER TOKEN PER SIDE
  // — i.e. one BUY and one SELL for each listed token — so a genuine user can make
  // two-sided markets without a scammer running a storefront. Flag OFF preserves
  // the original behavior.
  if (await isFlagEnabled(FLAGS.NONCUSTODIAL_P2P)) {
    if (user?.kycLevel !== 'enhanced') {
      const l1Max = Math.floor(await getNumberConfig('noncustodial_l1_max_ads_ctm', 1))
      const activeCount = await db.ctmListing.count({
        where: { merchantProfileId: merchantProfile.id, tokenId: data.tokenId, side: data.side, status: { in: ['active', 'paused', 'pending_review'] } },
      })
      if (activeCount >= l1Max) {
        throw new AppError(
          'KYC_LEVEL2_REQUIRED',
          `Level 1 users can have ${l1Max} active ${data.side === 'buy' ? 'BUY' : 'SELL'} listing${l1Max === 1 ? '' : 's'} per token (one buy + one sell). Upgrade to Level 2 (enhanced) KYC to list more.`,
          403,
        )
      }
    }
  }

  const token = await db.ctmToken.findUnique({ where: { id: data.tokenId } })
  if (!token) throw new AppError('NOT_FOUND', 'Token not found', 404)
  if (token.status !== 'approved') throw new AppError('FORBIDDEN', 'Token is not approved for listing', 403)
  if (!token.isListingEnabled) throw new AppError('FORBIDDEN', 'Listings are disabled for this token', 403)

  // BUY listings carry the lister's own token receiving address (`settlementMethod`).
  // Validate its format up-front so an invalid address (e.g. a phone number) can't be
  // saved — previously this was only caught later when a seller tried to take the trade.
  if (data.side === 'buy') {
    assertTokenAddressFormat(token, data.settlementMethod, data.tokenDeliveryType)
  }

  if (data.minOrderTokens <= 0) throw new AppError('VALIDATION_ERROR', 'Minimum tokens per order must be greater than 0', 400)
  if (data.maxOrderTokens < data.minOrderTokens) throw new AppError('VALIDATION_ERROR', 'Maximum tokens per order must be greater than or equal to minimum', 400)
  if (data.maxOrderTokens > data.totalAmount) throw new AppError('VALIDATION_ERROR', 'Maximum tokens per order cannot exceed total listing amount', 400)

  const maxPkrPerTrade = effectiveCapForTier(merchantProfile.tier, user?.kycLevel)
  const maxOrderPkrComputed = data.maxOrderTokens * data.pricePerUnit
  if (maxOrderPkrComputed > maxPkrPerTrade) {
    throw new AppError('FORBIDDEN', `Your merchant tier (${merchantProfile.tier}) allows max PKR ${maxPkrPerTrade} per trade (max tokens × price = ${maxOrderPkrComputed.toFixed(2)})`, 403)
  }

  if (token.maxListingAmount && new Prisma.Decimal(data.totalAmount).gt(token.maxListingAmount)) {
    throw new AppError('VALIDATION_ERROR', `Total amount exceeds token max listing amount of ${token.maxListingAmount}`, 400)
  }

  // Price-margin guardrail: keep the per-token price within ±ctm_price_margin_pct
  // of THIS token's marketplace average, so a token can't be listed at a deceptive
  // off-market price (e.g. 20 PKR when it trades at 10). Disabled when the token
  // has no market reference yet (the first listings set the price) or margin = 0.
  {
    const marginPct = await getNumberConfig('ctm_price_margin_pct', 5)
    const insight = await getTokenMarketInsight(data.tokenId)
    const check = checkPriceMargin(data.pricePerUnit, insight.avg12h, marginPct)
    if (!check.ok && check.min != null && check.max != null) {
      throw new AppError('PRICE_OUT_OF_RANGE', marginRejectionMessage({ unitLabel: token.symbol, marginPct, min: check.min, max: check.max }), 400)
    }
  }

  // Validate payment method IDs — all must belong to this seller
  const savedMethods = await db.paymentMethod.findMany({
    where: { id: { in: data.paymentMethods }, userId },
    select: { id: true },
  })
  if (savedMethods.length !== data.paymentMethods.length) {
    throw new AppError('VALIDATION_ERROR', 'One or more payment methods not found or not yours', 400)
  }

  // Payment rails — a listing may offer PKR account(s) and/or USDT method(s) at
  // once; the taker picks one at trade time. USDT is only accepted when the
  // feature flag is ON (otherwise those columns stay at their defaults).
  const usdtEnabled = await isCtmUsdtPaymentEnabled()
  const usdtMethodsSel = usdtEnabled
    ? [...new Set(data.usdtPaymentMethods ?? [])].filter((m) => CTM_USDT_METHOD_VALUES.includes(m as never))
    : []
  const hasUsdt = usdtMethodsSel.length > 0
  const hasPkr = data.paymentMethods.length > 0
  if (data.side === 'sell' && !hasUsdt && !hasPkr) {
    throw new AppError('VALIDATION_ERROR', 'Select at least one payment method', 400)
  }
  let usdtFields: Record<string, unknown> = {}
  if (hasUsdt) {
    // A SELL listing (maker receives USDT) needs a receive destination per method.
    const dests = (data.usdtSettlementDestinations ?? []).filter((d) => d.address?.trim())
    if (data.side === 'sell' && dests.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'Add at least one USDT receiving address', 400)
    }
    usdtFields = {
      // paymentCurrency is a hint for legacy/pure-USDT display: 'USDT' only when the
      // listing has NO PKR rail. Hybrid + PKR-only listings keep the 'PKR' default.
      ...(hasPkr ? {} : { paymentCurrency: 'USDT' }),
      usdtPaymentMethods: usdtMethodsSel,
      ...(dests.length > 0 ? { usdtSettlementDestinations: dests } : {}),
    }
  }

  const listing = await db.ctmListing.create({
    data: {
      merchantProfileId: merchantProfile.id,
      tokenId: data.tokenId,
      status: initialStatus,
      side: data.side as never,
      settlementType: data.settlementType,
      priceType: 'fixed',
      pricePerUnit: new Prisma.Decimal(data.pricePerUnit),
      totalAmount: new Prisma.Decimal(data.totalAmount),
      availableAmount: new Prisma.Decimal(data.totalAmount),
      minOrderTokens: new Prisma.Decimal(data.minOrderTokens),
      maxOrderTokens: new Prisma.Decimal(data.maxOrderTokens),
      settlementMethod: data.settlementMethod ?? '',
      ...(data.tokenDeliveryType ? { tokenDeliveryType: data.tokenDeliveryType } : {}),
      settlementNote: data.settlementNote ?? '',
      paymentMethods: data.paymentMethods,
      tradeWindowMins: data.tradeWindowMins ?? 45,
      terms: data.terms ?? '',
      requiresProof: data.requiresProof ?? true,
      proofInstructions: data.proofInstructions ?? null,
      ...(data.expiresAt ? { expiresAt: data.expiresAt } : {}),
      ...usdtFields,
    },
  })

  // Confirmation notification (bell + push, no Telegram) so the maker sees their
  // token listing went live — previously creating a listing produced no notification.
  const sideLabel = data.side === 'sell' ? 'Sell' : 'Buy'
  notify(
    userId,
    'listing_created',
    'Listing created ✓',
    initialStatus === 'pending_review'
      ? `Your ${sideLabel} ${token.symbol} listing was submitted and will go live once an admin approves it.`
      : `Your ${sideLabel} ${token.symbol} listing is now live in Community Tokens.`,
    { listingId: listing.id, side: data.side, tokenSymbol: token.symbol },
    undefined,
    '/ctm/my-listings',
  )

  // Pending listings stay private until an admin approves them (see adReview.service).
  if (initialStatus === 'active') void autoShareToOwnerChannels(userId, { market: 'ctm', id: listing.id })

  return listing
}

export async function getListings(filters: ListingsFilter = {}) {
  const { tokenId, side, paymentMethod, page = 1, limit = 20, merchantProfileId, status, adminView = false, tier, sortBy, sortDir = 'desc', seller, archived, minAmount, maxAmount } = filters
  const skip = (page - 1) * limit

  const where: Record<string, unknown> = adminView ? {} : { status: 'active' }
  if (tokenId) where.tokenId = tokenId
  if (side) where.side = side
  if (merchantProfileId) where.merchantProfileId = merchantProfileId
  if (status) where.status = status
  // "My Listings" (merchantProfileId set): hide archived by default; pass
  // archived=true to see only archived ones. Admin's all-listings view is
  // unaffected unless it also scopes to a merchantProfileId.
  if (merchantProfileId) where.archived = archived ?? false
  if (paymentMethod) {
    // The dropdown sends a human label ("JazzCash"), but paymentMethods holds
    // PaymentMethod IDs (cuids) — match the label to its IDs before filtering.
    const pmIds = await resolvePaymentMethodIdsByLabel(paymentMethod)
    where.paymentMethods = pmIds.length > 0 ? { hasSome: pmIds } : { has: '__no-match__' }
  }
  if (!adminView && (minAmount !== undefined || maxAmount !== undefined)) {
    // Limits are stored in tokens, so their PKR value needs the price. Prisma cannot multiply columns in a filter.
    const rows = await db.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "CtmListing"
      WHERE status = 'active'
        ${minAmount !== undefined ? Prisma.sql`AND "maxOrderTokens" * "pricePerUnit" >= ${new Prisma.Decimal(minAmount)}` : Prisma.empty}
        ${maxAmount !== undefined ? Prisma.sql`AND "minOrderTokens" * "pricePerUnit" <= ${new Prisma.Decimal(maxAmount)}` : Prisma.empty}
    `
    where.id = { in: rows.map((r) => r.id) }
  }
  // Combine tier + seller-name search on the merchant profile relation.
  const merchantProfileIs: Record<string, unknown> = {}
  if (tier) merchantProfileIs.tier = tier as never
  if (seller?.trim()) {
    const q = seller.trim()
    merchantProfileIs.user = {
      is: {
        OR: [
          { username: { contains: q, mode: 'insensitive' } },
          { fullName: { contains: q, mode: 'insensitive' } },
        ],
      },
    }
  }
  if (Object.keys(merchantProfileIs).length) where.merchantProfile = { is: merchantProfileIs }

  const ALLOWED_SORT_FIELDS: Record<string, object> = {
    createdAt: { createdAt: sortDir },
    pricePerUnit: { pricePerUnit: sortDir },
    ctmAvgRating: { merchantProfile: { ctmAvgRating: sortDir } },
    completedCtmTrades: { merchantProfile: { completedCtmTrades: sortDir } },
  }
  const orderBy = ALLOWED_SORT_FIELDS[sortBy ?? 'createdAt'] ?? { createdAt: 'desc' }

  const include = {
    token: { select: { id: true, slug: true, name: true, symbol: true, logoUrl: true, riskTier: true, communityVerified: true, status: true } },
    merchantProfile: {
      select: {
        id: true,
        tier: true,
        totalCtmTrades: true,
        completedCtmTrades: true,
        ctmAvgRating: true,
        merchant: { select: { id: true, status: true, businessName: true } },
        user: {
          select: {
            id: true,
            username: true,
            fullName: true,
            avatarUrl: true,
            createdAt: true,
            lastSeenAt: true,
            tradeStats: { select: { badge: true, equippedBadge: true, equippedCosmetics: true, completionRate: true } },
          },
        },
      },
    },
  } satisfies Prisma.CtmListingInclude

  // Public browse with no chosen sort uses the trader ranking (see traderRank.ts).
  const useRanking = !adminView && !merchantProfileId && !sortBy
  // "Newest" lists Points-boosted listings first, then the
  // rest, then listings whose seller has been away for a while. Listings are never paused
  // for inactivity, so a token never looks empty; away sellers just rank last.
  // Segments, so an expired boost needs no cleanup: it just stops matching.
  // Explicit sorts (price, rating…), "My Listings" and the admin view keep their own order.
  const useBoost = !adminView && !merchantProfileId && sortBy === 'createdAt'
  let listings: Awaited<ReturnType<typeof db.ctmListing.findMany<{ include: typeof include }>>> = []
  let total: number
  if (useRanking) {
    const [candidates, elitePriority] = await Promise.all([
      db.ctmListing.findMany({
        where,
        select: { id: true, createdAt: true, boostedUntil: true, merchantProfile: { select: { user: { select: { lastSeenAt: true, tradeStats: { select: RANK_STATS_SELECT } } } } } },
      }),
      isEliteListingPriorityOn(),
    ])
    total = candidates.length
    const pageIds = rankListings(
      candidates.map(({ merchantProfile: { user }, ...l }) => ({ ...l, lastSeenAt: user.lastSeenAt, stats: user.tradeStats })), new Date(), elitePriority,
    ).slice(skip, skip + limit).map((r) => r.id)
    const rows = pageIds.length === 0 ? [] : await db.ctmListing.findMany({ where: { AND: [where, { id: { in: pageIds } }] } as Prisma.CtmListingWhereInput, include })
    const byId = new Map(rows.map((row) => [row.id, row]))
    listings = pageIds.flatMap((id) => byId.get(id) ?? [])
  } else if (useBoost) {
    const now = new Date()
    const boosted = { AND: [where, { boostedUntil: { gt: now } }] } as Prisma.CtmListingWhereInput
    const notBoosted = { OR: [{ boostedUntil: null }, { boostedUntil: { lte: now } }] }
    const segments = [
      boosted,
      { AND: [where, notBoosted, presentMaker(now)] } as Prisma.CtmListingWhereInput,
      { AND: [where, notBoosted, { merchantProfile: { is: { user: { is: { OR: [{ lastSeenAt: null }, { lastSeenAt: { lte: awaySince(now) } }] } } } } }] } as Prisma.CtmListingWhereInput,
    ]
    const counts = await Promise.all(segments.map((w) => db.ctmListing.count({ where: w })))
    total = counts.reduce((a, b) => a + b, 0)
    let segStart = 0
    for (let i = 0; i < segments.length && listings.length < limit; i++) {
      const segCount = counts[i]!
      const segSkip = Math.max(0, skip - segStart)
      segStart += segCount
      if (segSkip >= segCount) continue
      const rows = await db.ctmListing.findMany({
        where: segments[i]!, skip: segSkip, take: limit - listings.length, orderBy, include,
      })
      listings.push(...rows)
    }
  } else {
    const [rows, count] = await Promise.all([
      db.ctmListing.findMany({ where, skip, take: limit, orderBy, include }),
      db.ctmListing.count({ where }),
    ])
    listings = rows
    total = count
  }

  // Resolve all payment method IDs across all listings in one query
  const allIds = [...new Set(listings.flatMap((l) => l.paymentMethods))]
  const allMethods = await db.paymentMethod.findMany({
    where: { id: { in: allIds } },
    select: { id: true, type: true, accountName: true, bankName: true },
  })
  const nowTs = Date.now()
  // adminView is set only by the admin list and by a maker's own "My Listings".
  const resolvedListings: Array<Record<string, unknown>> = listings.map((l) => ({
    ...(adminView ? l : publicCtmListing(l)),
    boostedUntil: l.boostedUntil && l.boostedUntil.getTime() > nowTs ? l.boostedUntil.toISOString() : null,
    resolvedPaymentMethods: l.paymentMethods.map((id) => {
      const m = allMethods.find((x) => x.id === id)
      if (!m) return { id, type: 'unknown', label: 'Unknown' }
      const label = m.type === 'bank_transfer' ? (m.bankName ?? 'Bank Transfer') : (PM_LABELS[m.type] ?? m.type)
      return { id, type: m.type as string, label }
    }),
  }))

  const disputedMakers = await getDisputedUserIds(listings.map((l) => l.merchantProfile.user.id))
  listings.forEach((l, i) => { if (disputedMakers.has(l.merchantProfile.user.id)) resolvedListings[i]!.disputed = true })

  // Maker-bond availability annotation (flag-gated). Marks listings whose maker
  // (listing creator) can't cover the USDT bond for even their min order, so the
  // UI can show "maker unavailable". Needs the USDT/PKR rate to convert the PKR
  // order to USDT-equivalent; if the rate is missing we skip (fail-open), matching
  // the bond-lock behavior. One batched balance query for the page (no N+1).
  const bondCfg = await getBondConfig()
  if (bondCfg.enabled && resolvedListings.length > 0) {
    const usdtPkr = await getNumberConfig('rate_USDT_PKR', 0)
    if (usdtPkr > 0) {
      const makerIds = [...new Set(listings.map((l) => l.merchantProfile.user.id))]
      const balRows = await db.$queryRaw<Array<{ userId: string; avail: string }>>`
        SELECT "userId", COALESCE(SUM(balance - "lockedBalance"), 0)::text AS avail
        FROM "Wallet"
        WHERE "userId" IN (${Prisma.join(makerIds)}) AND coin = 'USDT'
        GROUP BY "userId"
      `
      const availByMaker = new Map<string, Prisma.Decimal>()
      for (const r of balRows) availByMaker.set(r.userId, new Prisma.Decimal(r.avail))
      for (let i = 0; i < resolvedListings.length; i++) {
        const l = listings[i]!
        const minOrderPkr = l.minOrderTokens.mul(l.pricePerUnit)
        const minOrderUsdt = minOrderPkr.toNumber() / usdtPkr
        const bondForMin = computeBondUsdt(minOrderUsdt, bondCfg)
        const avail = availByMaker.get(l.merchantProfile.user.id) ?? new Prisma.Decimal(0)
        resolvedListings[i]!.makerBondInsufficient = avail.lt(bondForMin)
      }
    }
  }

  return { listings: resolvedListings, total, page, limit, totalPages: Math.ceil(total / limit) }
}

export async function getListingById(id: string, viewerId?: string) {
  const listing = await db.ctmListing.findUnique({
    where: { id },
    include: {
      token: true,
      merchantProfile: {
        include: {
          user: { select: { id: true, username: true, fullName: true, avatarUrl: true, lastSeenAt: true } },
        },
      },
    },
  })
  if (!listing) throw new AppError('NOT_FOUND', 'Listing not found', 404)
  const resolvedPaymentMethods = await resolvePaymentMethods(listing.paymentMethods)
  // Not shown publicly as a badge — only surfaced as a neutral notice at trade start.
  const underReview = (await getDisputedUserIds([listing.merchantProfile.user.id])).has(listing.merchantProfile.user.id)
  if (viewerId === listing.merchantProfile.user.id) return { ...listing, resolvedPaymentMethods, underReview }
  const { settlementInstructions: _i, suspendReason: _r, approvedBy: _a, ...merchantProfile } = listing.merchantProfile
  return { ...publicCtmListing(listing), merchantProfile, resolvedPaymentMethods: maskMethods(resolvedPaymentMethods), underReview }
}

export async function updateListing(userId: string, listingId: string, data: {
  pricePerUnit?: number
  minOrderTokens?: number
  maxOrderTokens?: number
  totalAmount?: number
  terms?: string
  paymentMethods?: string[]
  settlementNote?: string
  tradeWindowMins?: number
  // USDT-as-payment rails (flag gated — ignored unless isCtmUsdtPaymentEnabled()).
  usdtPaymentMethods?: string[]
  usdtSettlementDestinations?: { method: string; address: string; label?: string }[]
}) {
  const listing = await db.ctmListing.findUnique({
    where: { id: listingId },
    include: {
      merchantProfile: { select: { userId: true, tier: true } },
      token: { select: { maxListingAmount: true, symbol: true } },
    },
  })
  if (!listing) throw new AppError('NOT_FOUND', 'Listing not found', 404)
  if (listing.merchantProfile.userId !== userId) throw new AppError('FORBIDDEN', 'Not your listing', 403)

  const effectivePrice = data.pricePerUnit ?? Number(listing.pricePerUnit)
  const effectiveMin = data.minOrderTokens ?? Number(listing.minOrderTokens)
  const effectiveMax = data.maxOrderTokens ?? Number(listing.maxOrderTokens)
  const effectiveTotal = data.totalAmount ?? Number(listing.totalAmount)

  if (data.maxOrderTokens !== undefined) {
    const editor = await db.user.findUnique({ where: { id: userId }, select: { kycLevel: true } })
    const maxPkrPerTrade = effectiveCapForTier(listing.merchantProfile.tier, editor?.kycLevel)
    if (data.maxOrderTokens * effectivePrice > maxPkrPerTrade) {
      throw new AppError('FORBIDDEN', `Your merchant tier allows max PKR ${maxPkrPerTrade} per trade`, 403)
    }
  }
  if (effectiveMax < effectiveMin) {
    throw new AppError('VALIDATION_ERROR', 'Maximum tokens must be greater than or equal to minimum', 400)
  }
  if (effectiveMax > effectiveTotal) {
    throw new AppError('VALIDATION_ERROR', 'Maximum tokens per order cannot exceed the total listing amount', 400)
  }

  // Total amount can be resized, but never below what's already committed to active
  // trades (lockedAmount). availableAmount is recomputed as total − locked.
  if (data.totalAmount !== undefined) {
    const locked = Number(listing.lockedAmount)
    if (data.totalAmount < locked) {
      throw new AppError('VALIDATION_ERROR', `Total amount can't be below ${locked} — that much is committed to active trades`, 400)
    }
    if (listing.token.maxListingAmount && new Prisma.Decimal(data.totalAmount).gt(listing.token.maxListingAmount)) {
      throw new AppError('VALIDATION_ERROR', `Total amount exceeds token max listing amount of ${listing.token.maxListingAmount}`, 400)
    }
  }

  // Price can be changed at any time, including with trades active on this listing —
  // each CtmTrade snapshots pricePerUnit at creation (ctm.trade.service.ts), so an
  // in-progress trade's terms are unaffected by the maker updating their live quote.
  // Re-apply the margin guardrail on every price edit (mirrors createListing) so a
  // maker can't drift the price off-market through a string of small edits.
  if (data.pricePerUnit !== undefined) {
    const marginPct = await getNumberConfig('ctm_price_margin_pct', 5)
    const insight = await getTokenMarketInsight(listing.tokenId)
    const check = checkPriceMargin(data.pricePerUnit, insight.avg12h, marginPct)
    if (!check.ok && check.min != null && check.max != null) {
      throw new AppError('PRICE_OUT_OF_RANGE', marginRejectionMessage({ unitLabel: listing.token.symbol, marginPct, min: check.min, max: check.max }), 400)
    }
  }

  // Validate any newly-selected PKR payment methods belong to this maker.
  if (data.paymentMethods !== undefined && data.paymentMethods.length > 0) {
    const owned = await db.paymentMethod.findMany({
      where: { id: { in: data.paymentMethods }, userId },
      select: { id: true },
    })
    if (owned.length !== data.paymentMethods.length) {
      throw new AppError('VALIDATION_ERROR', 'One or more payment methods not found or not yours', 400)
    }
  }

  // Payment rails — recompute when either PKR accounts or USDT methods change. USDT
  // is only honored while the feature flag is ON; otherwise those columns are left
  // untouched (inert). A SELL listing must always keep at least one rail.
  const usdtEnabled = await isCtmUsdtPaymentEnabled()
  const finalPkr = data.paymentMethods ?? listing.paymentMethods
  let usdtFields: Record<string, unknown> = {}
  const usdtChanged = usdtEnabled && (data.usdtPaymentMethods !== undefined || data.usdtSettlementDestinations !== undefined)
  if (usdtChanged) {
    const methods = [...new Set(data.usdtPaymentMethods ?? listing.usdtPaymentMethods)]
      .filter((m) => CTM_USDT_METHOD_VALUES.includes(m as never))
    const existingDests = (listing.usdtSettlementDestinations as unknown as { method: string; address: string; label?: string }[] | null) ?? []
    const dests = (data.usdtSettlementDestinations ?? existingDests)
      .filter((d) => d.address?.trim())
      .filter((d) => methods.includes(d.method))
    if (listing.side === 'sell' && methods.length > 0 && dests.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'Add at least one USDT receiving address', 400)
    }
    usdtFields = {
      usdtPaymentMethods: methods,
      usdtSettlementDestinations: dests,
    }
  }
  // Keep paymentCurrency consistent whenever a rail changed: USDT only when there is
  // no PKR rail left; hybrid/PKR listings stay 'PKR'.
  if (data.paymentMethods !== undefined || usdtChanged) {
    const finalUsdt = usdtChanged
      ? (usdtFields.usdtPaymentMethods as string[])
      : listing.usdtPaymentMethods.filter((m) => CTM_USDT_METHOD_VALUES.includes(m as never))
    if (listing.side === 'sell' && finalPkr.length === 0 && finalUsdt.length === 0) {
      throw new AppError('VALIDATION_ERROR', 'Select at least one payment method (PKR account or USDT method)', 400)
    }
    usdtFields.paymentCurrency = finalPkr.length > 0 ? 'PKR' : (finalUsdt.length > 0 ? 'USDT' : 'PKR')
  }

  const updated = await db.ctmListing.update({
    where: { id: listingId },
    data: {
      ...(data.pricePerUnit !== undefined ? { pricePerUnit: new Prisma.Decimal(data.pricePerUnit) } : {}),
      ...(data.minOrderTokens !== undefined ? { minOrderTokens: new Prisma.Decimal(data.minOrderTokens) } : {}),
      ...(data.maxOrderTokens !== undefined ? { maxOrderTokens: new Prisma.Decimal(data.maxOrderTokens) } : {}),
      ...(data.totalAmount !== undefined
        ? {
            totalAmount: new Prisma.Decimal(data.totalAmount),
            availableAmount: new Prisma.Decimal(data.totalAmount).sub(listing.lockedAmount),
          }
        : {}),
      ...(data.terms !== undefined ? { terms: data.terms } : {}),
      ...(data.paymentMethods !== undefined ? { paymentMethods: data.paymentMethods } : {}),
      ...(data.settlementNote !== undefined ? { settlementNote: data.settlementNote } : {}),
      ...(data.tradeWindowMins !== undefined ? { tradeWindowMins: data.tradeWindowMins } : {}),
      ...usdtFields,
    },
  })

  if (data.pricePerUnit !== undefined && !listing.pricePerUnit.equals(data.pricePerUnit) && listing.status === 'active') {
    void autoShareToOwnerChannels(userId, { market: 'ctm', id: listingId }, 'Price updated ⚡', listing.pricePerUnit.toString())
  }

  return updated
}

export async function pauseListing(userId: string, listingId: string) {
  const listing = await db.ctmListing.findUnique({
    where: { id: listingId },
    include: { merchantProfile: { select: { userId: true } } },
  })
  if (!listing) throw new AppError('NOT_FOUND', 'Listing not found', 404)
  if (listing.merchantProfile.userId !== userId) throw new AppError('FORBIDDEN', 'Not your listing', 403)
  if (listing.status !== 'active') throw new AppError('CONFLICT', 'Listing is not active', 409)
  return db.ctmListing.update({ where: { id: listingId }, data: { status: 'paused' } })
}

export async function activateListing(userId: string, listingId: string) {
  const listing = await db.ctmListing.findUnique({
    where: { id: listingId },
    include: { merchantProfile: { select: { userId: true } } },
  })
  if (!listing) throw new AppError('NOT_FOUND', 'Listing not found', 404)
  if (listing.merchantProfile.userId !== userId) throw new AppError('FORBIDDEN', 'Not your listing', 403)
  if (listing.status !== 'paused') throw new AppError('CONFLICT', 'Listing is not paused', 409)
  await assertNotOnTradingHold(userId, 'post')
  return db.ctmListing.update({ where: { id: listingId }, data: { status: 'active' } })
}

export async function deleteListing(userId: string, listingId: string) {
  const listing = await db.ctmListing.findUnique({
    where: { id: listingId },
    include: { merchantProfile: { select: { userId: true } } },
  })
  if (!listing) throw new AppError('NOT_FOUND', 'Listing not found', 404)
  if (listing.merchantProfile.userId !== userId) throw new AppError('FORBIDDEN', 'Not your listing', 403)

  const activeTrades = await db.ctmTrade.count({
    where: { listingId, status: { in: ['awaiting_payment', 'payment_uploaded', 'payment_confirmed', 'seller_transferring', 'proof_submitted', 'buyer_confirming'] } },
  })
  if (activeTrades > 0) throw new AppError('CONFLICT', 'Cannot delete listing with active trades', 409)

  return db.ctmListing.update({ where: { id: listingId }, data: { status: 'cancelled' } })
}

const ARCHIVABLE_LISTING_STATUSES: CtmListingStatus[] = ['cancelled', 'completed', 'expired']

// Archiving just hides a terminal (cancelled/completed/expired) listing from the
// default "My Listings" view — it never touches trade history or the listing itself.
export async function archiveListing(userId: string, listingId: string) {
  const listing = await db.ctmListing.findUnique({
    where: { id: listingId },
    include: { merchantProfile: { select: { userId: true } } },
  })
  if (!listing) throw new AppError('NOT_FOUND', 'Listing not found', 404)
  if (listing.merchantProfile.userId !== userId) throw new AppError('FORBIDDEN', 'Not your listing', 403)
  if (!ARCHIVABLE_LISTING_STATUSES.includes(listing.status)) {
    throw new AppError('CONFLICT', 'Only a cancelled, completed, or expired listing can be archived', 409)
  }
  if (listing.archived) return listing

  return db.ctmListing.update({ where: { id: listingId }, data: { archived: true, archivedAt: new Date() } })
}

export async function unarchiveListing(userId: string, listingId: string) {
  const listing = await db.ctmListing.findUnique({
    where: { id: listingId },
    include: { merchantProfile: { select: { userId: true } } },
  })
  if (!listing) throw new AppError('NOT_FOUND', 'Listing not found', 404)
  if (listing.merchantProfile.userId !== userId) throw new AppError('FORBIDDEN', 'Not your listing', 403)
  if (!listing.archived) return listing

  return db.ctmListing.update({ where: { id: listingId }, data: { archived: false, archivedAt: null } })
}

export async function incrementLockedAmount(listingId: string, amount: Prisma.Decimal, tx: Tx) {
  await tx.ctmListing.update({
    where: { id: listingId },
    data: {
      availableAmount: { decrement: amount },
      lockedAmount: { increment: amount },
    },
  })
}

export async function decrementLockedAmount(listingId: string, amount: Prisma.Decimal, tx: Tx) {
  await tx.ctmListing.update({
    where: { id: listingId },
    data: {
      availableAmount: { increment: amount },
      lockedAmount: { decrement: amount },
    },
  })
}

const ACTIVE_TRADE_STATUSES: CtmTradeStatus[] = [
  'awaiting_payment', 'payment_uploaded', 'payment_confirmed',
  'seller_transferring', 'proof_submitted', 'buyer_confirming',
]

export async function getListingActivity(listingId: string, requestingUserId?: string, tradeLimit = parseTradeLimit(undefined)) {
  const listing = await db.ctmListing.findUnique({
    where: { id: listingId },
    include: { merchantProfile: { select: { userId: true } } },
  })
  if (!listing) throw new AppError('NOT_FOUND', 'Listing not found', 404)

  const isOwner = !!requestingUserId && requestingUserId === listing.merchantProfile.userId

  const [bidAgg, activeTradeCount, completedTradeCount, lastTrade] = await Promise.all([
    db.ctmListingBid.aggregate({
      where: { listingId, status: 'pending' },
      _count: { id: true },
      _min:   { pricePerUnit: true },
      _max:   { pricePerUnit: true },
    }),
    db.ctmTrade.count({ where: { listingId, status: { in: ACTIVE_TRADE_STATUSES } } }),
    db.ctmTrade.count({ where: { listingId, status: 'completed' } }),
    db.ctmTrade.findFirst({
      where: { listingId, status: 'completed' },
      orderBy: { completedAt: 'desc' },
      select: { pricePerUnit: true, completedAt: true },
    }),
  ])

  const base = {
    bids: {
      pendingCount: bidAgg._count.id ?? 0,
      minPrice:     bidAgg._min.pricePerUnit?.toString() ?? null,
      maxPrice:     bidAgg._max.pricePerUnit?.toString() ?? null,
    },
    trades: {
      activeCount:    activeTradeCount,
      completedCount: completedTradeCount,
      lastTradePrice: lastTrade?.pricePerUnit?.toString() ?? null,
      lastTradeAt:    lastTrade?.completedAt ?? null,
    },
  }

  if (!isOwner) {
    let myBid = null
    if (requestingUserId) {
      myBid = await db.ctmListingBid.findFirst({
        where: { listingId, bidderId: requestingUserId, status: { in: ['pending', 'accepted_pending_buyer', 'accepted'] } },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true, status: true, expiresAt: true, pricePerUnit: true, tokenAmount: true, fiatAmount: true,
          trade: { select: { tradeRef: true, status: true } },
        },
      })
      // An accepted bid only "owns" the listing while its trade is still in flight.
      // Once that trade is completed or cancelled, the bid is effectively closed —
      // stop returning it as the active bid so the stale "trade is open" banner clears
      // and the Buy/Bid CTA reappears, letting the buyer trade on this listing again.
      if (myBid?.status === 'accepted' && myBid.trade && ['completed', 'cancelled'].includes(myBid.trade.status)) {
        myBid = null
      }
    }

    // Public, read-only activity feed (privacy-filtered trust signal), mirroring the
    // USDT marketplace:
    //  - Bids: only ACCEPTED bids — never broadcast pending/rejected/cancelled
    //    (that would shame merchants who ignore bids and expose bidders' failed attempts).
    //    No private bid message.
    //  - Trades: only completed + disputed outcomes; never reveal the dispute winner.
    const [publicBids, publicTrades] = await Promise.all([
      db.ctmListingBid.findMany({
        where: { listingId, status: 'accepted' },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: {
          id: true, pricePerUnit: true, tokenAmount: true, fiatAmount: true,
          status: true, createdAt: true,
          bidder: { select: { username: true } },
        },
      }),
      db.ctmTrade.findMany({
        where: { listingId, status: { in: ['completed', 'disputed'] } },
        orderBy: { createdAt: 'desc' },
        take: tradeLimit + 1,
        select: {
          tradeRef: true, status: true, tokenAmount: true, pricePerUnit: true, fiatAmount: true,
          createdAt: true,
          buyer:  { select: { username: true } },
          seller: { select: { username: true } },
        },
      }),
    ])

    const page = pageTrades(publicTrades, tradeLimit)
    return {
      ...base,
      myBid: myBid ?? null,
      bids:   { ...base.bids,   publicItems: publicBids },
      trades: { ...base.trades, publicItems: page.rows, hasMore: page.hasMore },
    }
  }

  const [bidItems, tradeItems] = await Promise.all([
    db.ctmListingBid.findMany({
      // Keep accepted bids visible (not just pending) so the owner can see a bid was
      // accepted and follow it through to its trade, mirroring the USDT marketplace.
      where: { listingId, status: { in: ['pending', 'accepted_pending_buyer', 'accepted'] } },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        id: true, pricePerUnit: true, tokenAmount: true, fiatAmount: true,
        message: true, status: true, expiresAt: true, createdAt: true,
        bidder: { select: { id: true, username: true } },
        trade:  { select: { tradeRef: true, status: true } },
      },
    }),
    db.ctmTrade.findMany({
      where: { listingId },
      orderBy: { createdAt: 'desc' },
      take: tradeLimit + 1,
      select: {
        tradeRef: true, status: true, tokenAmount: true,
        pricePerUnit: true, fiatAmount: true,
        createdAt: true, completedAt: true,
        buyer:  { select: { username: true } },
        seller: { select: { username: true } },
      },
    }),
  ])

  const page = pageTrades(tradeItems, tradeLimit)
  return {
    ...base,
    bids:   { ...base.bids,   items: bidItems },
    trades: { ...base.trades, items: page.rows, hasMore: page.hasMore },
  }
}
