import { db } from '../lib/prisma'
import { AppError } from '../lib/errors'
import { notify } from '../lib/notify'
import { recordAuditLog } from '../lib/audit'
import { createAdminNotif } from './adminNotification.service'
import { autoShareToOwnerChannels } from './channel.service'
import { getMakerStatus, normalizeWhatsapp, MAKER_CONTACT_KEY } from '../lib/makerGate'
import { getNumberConfig, getStringConfig } from './platformFlags.service'

/** Maker applications + the new-ad review queue (stage 2). */

// ─── Maker (user side) ───────────────────────────────────────────────────────

export async function saveWhatsappNumber(userId: string, raw: string) {
  const normalized = normalizeWhatsapp(raw)
  if (!normalized) throw new AppError('VALIDATION_ERROR', 'Enter a valid WhatsApp number with country code, e.g. +923001234567', 400)
  await db.user.update({ where: { id: userId }, data: { whatsappNumber: normalized } })
  return getMakerStatus(userId)
}

export async function applyForMaker(userId: string) {
  const s = await getMakerStatus(userId)
  if (s.makerStatus === 'approved') throw new AppError('CONFLICT', 'You are already an approved maker', 409)
  if (s.makerStatus === 'pending') throw new AppError('CONFLICT', 'Your application is already under review', 409)
  if (!s.canApply) {
    const missing = s.requirements.filter((r) => r.key !== 'approval' && !r.met).map((r) => r.label)
    throw new AppError('REQUIREMENTS_NOT_MET', `Finish these first: ${missing.join('; ')}`, 400)
  }
  const user = await db.user.update({
    where: { id: userId },
    data: { makerStatus: 'pending', makerAppliedAt: new Date(), makerReviewNote: null },
    select: { username: true },
  })
  void createAdminNotif({
    category: 'SYSTEM',
    title: 'New maker application',
    body: `@${user.username} applied to become a maker. Review and contact them before approving.`,
    href: '/admin/makers',
  })
  return getMakerStatus(userId)
}

/**
 * Level 2 KYC is the maker review: when an admin approves a Level 2 submission the
 * user becomes an approved maker too, so there is no separate application to wait
 * for. Restricted accounts are left alone. Returns whether the user was approved.
 */
export async function approveMakerFromKyc(adminId: string, userId: string): Promise<boolean> {
  const u = await db.user.findUnique({
    where: { id: userId },
    select: { makerStatus: true, tradingHold: true, isBanned: true, isSuspended: true },
  })
  if (!u || u.makerStatus === 'approved' || u.tradingHold || u.isBanned || u.isSuspended) return false
  await db.user.update({
    where: { id: userId },
    data: { makerStatus: 'approved', makerApprovedAt: new Date(), makerApprovedBy: adminId, makerReviewNote: null },
  })
  await recordAuditLog(adminId, 'MAKER_APPROVED', 'User', userId, { via: 'level2_kyc' })
  notify(
    userId,
    'maker_review',
    'You are now an approved maker',
    'Your Level 2 verification was approved. You can post ads and CTM listings. Your first few ads are reviewed before they go live.',
    { approved: true },
    undefined,
    '/maker',
  )
  return true
}

// ─── Maker applications (admin) ──────────────────────────────────────────────

export async function listMakerApplications(status: 'pending' | 'approved' | 'rejected') {
  const users = await db.user.findMany({
    where: { makerStatus: status },
    orderBy: status === 'pending' ? { makerAppliedAt: 'asc' } : { makerApprovedAt: 'desc' },
    take: 100,
    select: {
      id: true, username: true, fullName: true, avatarUrl: true, email: true, kycLevel: true, kycStatus: true, createdAt: true,
      telegramUsername: true, whatsappNumber: true, makerAppliedAt: true, makerApprovedAt: true, makerReviewNote: true,
      isTrusted: true, tradingHold: true,
      tradeStats: { select: { totalTrades: true, completedTrades: true, completionRate: true } },
    },
  })
  return users.map((u) => ({
    ...u,
    tradeStats: u.tradeStats ? { ...u.tradeStats, completionRate: u.tradeStats.completionRate.toString() } : null,
  }))
}

export async function decideMaker(adminId: string, userId: string, approve: boolean, note: string | undefined) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, tradingHold: true, isBanned: true, isSuspended: true },
  })
  if (!user) throw new AppError('NOT_FOUND', 'User not found', 404)
  if (approve && (user.tradingHold || user.isBanned || user.isSuspended)) {
    throw new AppError('CONFLICT', 'This account is restricted — lift the restriction before approving it as a maker', 409)
  }
  if (!approve && !note?.trim()) throw new AppError('VALIDATION_ERROR', 'A reason is required when rejecting', 400)

  await db.user.update({
    where: { id: userId },
    data: approve
      ? { makerStatus: 'approved', makerApprovedAt: new Date(), makerApprovedBy: adminId, makerReviewNote: null }
      : { makerStatus: 'rejected', makerReviewNote: note!.trim().slice(0, 500) },
  })
  await recordAuditLog(adminId, approve ? 'MAKER_APPROVED' : 'MAKER_REJECTED', 'User', userId, { note: note ?? null })
  notify(
    userId,
    'maker_review',
    approve ? 'You are now an approved maker' : 'Maker application not approved',
    approve
      ? 'You can post ads and CTM listings. Your first few ads are reviewed before they go live.'
      : `Your application was not approved. ${note!.trim()} You can fix this and apply again.`,
    { approved: approve },
    undefined,
    '/maker',
  )
}

// ─── Ad review queue (admin) ─────────────────────────────────────────────────

const MAKER_SELECT = {
  id: true,
  username: true,
  avatarUrl: true,
  kycLevel: true,
  tradeStats: { select: { totalTrades: true, completedTrades: true } },
} as const

const PAY_LABELS: Record<string, string> = { jazzcash: 'JazzCash', easypaisa: 'Easypaisa', raast: 'Raast', sadapay: 'SadaPay', nayapay: 'NayaPay', upaisa: 'UPaisa', bank_transfer: 'Bank transfer' }

/** Ads store payment methods as record ids; reviewers need the names. Values that are not ids stay as they are. */
async function paymentMethodNames(lists: string[][]): Promise<(ids: string[]) => string[]> {
  const ids = [...new Set(lists.flat())]
  const recs = ids.length ? await db.paymentMethod.findMany({ where: { id: { in: ids } }, select: { id: true, type: true, bankName: true } }) : []
  const names = new Map(recs.map((r) => [r.id, r.type === 'bank_transfer' ? (r.bankName ?? 'Bank transfer') : (PAY_LABELS[r.type] ?? r.type)]))
  // A cuid with no record is a method the maker has since removed.
  return (list) => [...new Set(list.map((id) => names.get(id) ?? PAY_LABELS[id] ?? (/^c[a-z0-9]{24}$/.test(id) ? 'Removed method' : id)))]
}

export async function listPendingAds() {
  const [ads, listings] = await Promise.all([
    db.ad.findMany({
      where: { status: 'pending_review' },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: {
        id: true, side: true, coin: true, network: true, price: true, minOrder: true, maxOrder: true, totalAmount: true,
        paymentMethods: true, terms: true, tradeWindow: true, createdAt: true,
        user: { select: MAKER_SELECT },
      },
    }),
    db.ctmListing.findMany({
      where: { status: 'pending_review' },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: {
        id: true, side: true, pricePerUnit: true, minOrderTokens: true, maxOrderTokens: true, totalAmount: true,
        paymentMethods: true, terms: true, createdAt: true,
        token: { select: { symbol: true, name: true, network: true } },
        merchantProfile: { select: { user: { select: MAKER_SELECT } } },
      },
    }),
  ])
  const payNames = await paymentMethodNames([...ads, ...listings].map((x) => x.paymentMethods))
  return {
    ads: ads.map((a) => ({
      kind: 'usdt' as const,
      id: a.id,
      side: a.side,
      title: `${a.side === 'sell' ? 'Sell' : 'Buy'} ${a.coin}${a.network ? ` (${a.network})` : ''}`,
      price: a.price.toString(),
      minOrder: a.minOrder.toString(),
      maxOrder: a.maxOrder.toString(),
      totalAmount: a.totalAmount.toString(),
      paymentMethods: payNames(a.paymentMethods),
      terms: a.terms,
      tradeWindowMins: a.tradeWindow,
      createdAt: a.createdAt,
      maker: a.user,
    })),
    listings: listings.map((l) => ({
      kind: 'ctm' as const,
      id: l.id,
      side: l.side,
      title: `${l.side === 'sell' ? 'Sell' : 'Buy'} ${l.token.symbol} (${l.token.name})`,
      price: l.pricePerUnit.toString(),
      minOrder: l.minOrderTokens.toString(),
      maxOrder: l.maxOrderTokens.toString(),
      totalAmount: l.totalAmount.toString(),
      paymentMethods: payNames(l.paymentMethods),
      terms: l.terms,
      tradeWindowMins: null as number | null,
      createdAt: l.createdAt,
      maker: l.merchantProfile.user,
    })),
  }
}

async function assertOwnerNotRestricted(ownerId: string, what: string): Promise<void> {
  const owner = await db.user.findUnique({ where: { id: ownerId }, select: { tradingHold: true, isBanned: true, isSuspended: true, restrictedFeatures: true } })
  if (owner?.tradingHold || owner?.isBanned || owner?.isSuspended || owner?.restrictedFeatures?.includes('post_ads')) {
    throw new AppError('CONFLICT', `The maker is restricted — cannot approve this ${what}`, 409)
  }
}

export async function reviewPendingAd(adminId: string, kind: 'usdt' | 'ctm', id: string, approve: boolean, note: string | undefined) {
  if (!approve && !note?.trim()) throw new AppError('VALIDATION_ERROR', 'A reason is required when rejecting', 400)
  const reviewNote = approve ? null : note!.trim().slice(0, 500)
  const stamp = { reviewNote, reviewedBy: adminId, reviewedAt: new Date() }

  let ownerId: string
  let label: string
  let snapshot: Record<string, unknown>
  if (kind === 'usdt') {
    const ad = await db.ad.findUnique({
      where: { id },
      select: { userId: true, status: true, side: true, coin: true, network: true, price: true, minOrder: true, maxOrder: true, totalAmount: true, paymentMethods: true, terms: true },
    })
    if (!ad) throw new AppError('NOT_FOUND', 'Ad not found', 404)
    if (ad.status !== 'pending_review') throw new AppError('CONFLICT', 'This ad is not waiting for review', 409)
    // A hold applied while the ad waited must win over approval.
    if (approve) await assertOwnerNotRestricted(ad.userId, 'ad')
    await db.ad.update({ where: { id }, data: { status: approve ? 'active' : 'rejected', ...stamp } })
    ownerId = ad.userId
    label = `${ad.side === 'sell' ? 'Sell' : 'Buy'} ${ad.coin}`
    snapshot = {
      title: `${label}${ad.network ? ` (${ad.network})` : ''}`, price: ad.price.toString(), minOrder: ad.minOrder.toString(), maxOrder: ad.maxOrder.toString(),
      totalAmount: ad.totalAmount.toString(), paymentMethods: ad.paymentMethods, terms: ad.terms,
    }
    if (approve) void autoShareToOwnerChannels(ownerId, { market: 'usdt', id })
  } else {
    const l = await db.ctmListing.findUnique({
      where: { id },
      select: {
        status: true, side: true, pricePerUnit: true, minOrderTokens: true, maxOrderTokens: true, totalAmount: true, paymentMethods: true, terms: true,
        token: { select: { symbol: true, name: true } }, merchantProfile: { select: { userId: true } },
      },
    })
    if (!l) throw new AppError('NOT_FOUND', 'Listing not found', 404)
    if (l.status !== 'pending_review') throw new AppError('CONFLICT', 'This listing is not waiting for review', 409)
    ownerId = l.merchantProfile.userId
    if (approve) await assertOwnerNotRestricted(ownerId, 'listing')
    await db.ctmListing.update({ where: { id }, data: { status: approve ? 'active' : 'cancelled', ...stamp } })
    label = `${l.side === 'sell' ? 'Sell' : 'Buy'} ${l.token.symbol}`
    snapshot = {
      title: `${label} (${l.token.name})`, price: l.pricePerUnit.toString(), minOrder: l.minOrderTokens.toString(), maxOrder: l.maxOrderTokens.toString(),
      totalAmount: l.totalAmount.toString(), paymentMethods: l.paymentMethods, terms: l.terms,
    }
    if (approve) void autoShareToOwnerChannels(ownerId, { market: 'ctm', id })
  }

  await recordAuditLog(adminId, approve ? 'AD_REVIEW_APPROVED' : 'AD_REVIEW_REJECTED', kind === 'usdt' ? 'Ad' : 'CtmListing', id, { note: reviewNote, kind, ownerId, ...snapshot })
  notify(
    ownerId,
    'ad_review',
    approve ? 'Your listing is live' : 'Your listing was not approved',
    approve ? `Your ${label} listing was approved and is now live.` : `Your ${label} listing was not approved. Reason: ${reviewNote}`,
    { kind, id, approved: approve },
    undefined,
    kind === 'usdt' ? '/my-ads' : '/ctm/my-listings',
  )
}

// ─── Ad review history (admin) ───────────────────────────────────────────────
// Every decision is an append-only audit row, so the history survives the ad being
// edited, paused, deleted or reviewed again. Older rows only carry the note, so their
// title and figures are filled in from the ad as it is now.

export type AdReviewDecision = 'approved' | 'rejected'

export interface AdReviewHistoryItem {
  id: string
  kind: 'usdt' | 'ctm'
  targetId: string
  decision: AdReviewDecision
  reason: string | null
  decidedAt: Date
  reviewer: { id: string; username: string | null } | null
  maker: { id: string; username: string | null; avatarUrl?: string | null } | null
  title: string
  price: string | null
  minOrder: string | null
  maxOrder: string | null
  totalAmount: string | null
  paymentMethods: string[]
  terms: string | null
  currentStatus: string | null
}

const REVIEW_ACTIONS: Record<AdReviewDecision, string> = { approved: 'AD_REVIEW_APPROVED', rejected: 'AD_REVIEW_REJECTED' }

export async function listAdReviewHistory(opts: { decision?: AdReviewDecision | 'all' | undefined; page?: number | undefined; limit?: number | undefined }) {
  const page = Math.max(1, Math.floor(opts.page ?? 1))
  const limit = Math.min(100, Math.max(1, Math.floor(opts.limit ?? 25)))
  const actions = opts.decision && opts.decision !== 'all' ? [REVIEW_ACTIONS[opts.decision]] : Object.values(REVIEW_ACTIONS)
  const where = { action: { in: actions } }
  const [total, rows, counts] = await Promise.all([
    db.auditLog.count({ where }),
    db.auditLog.findMany({
      where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit,
      select: { id: true, action: true, targetType: true, targetId: true, metadata: true, createdAt: true, actor: { select: { id: true, username: true } } },
    }),
    db.auditLog.groupBy({ by: ['action'], where: { action: { in: Object.values(REVIEW_ACTIONS) } }, _count: { _all: true } }),
  ])

  const adIds = rows.filter((r) => r.targetType === 'Ad' && r.targetId).map((r) => r.targetId!)
  const listingIds = rows.filter((r) => r.targetType === 'CtmListing' && r.targetId).map((r) => r.targetId!)
  const [ads, listings] = await Promise.all([
    adIds.length ? db.ad.findMany({
      where: { id: { in: adIds } },
      select: { id: true, side: true, coin: true, network: true, price: true, minOrder: true, maxOrder: true, totalAmount: true, paymentMethods: true, terms: true, status: true, user: { select: { id: true, username: true, avatarUrl: true } } },
    }) : [],
    listingIds.length ? db.ctmListing.findMany({
      where: { id: { in: listingIds } },
      select: {
        id: true, side: true, pricePerUnit: true, minOrderTokens: true, maxOrderTokens: true, totalAmount: true, paymentMethods: true, terms: true, status: true,
        token: { select: { symbol: true, name: true } }, merchantProfile: { select: { user: { select: { id: true, username: true, avatarUrl: true } } } },
      },
    }) : [],
  ])
  const adById = new Map(ads.map((a) => [a.id, a]))
  const listingById = new Map(listings.map((l) => [l.id, l]))
  const makerIds = new Set<string>()
  for (const r of rows) {
    const m = (r.metadata ?? {}) as Record<string, unknown>
    if (typeof m.ownerId === 'string') makerIds.add(m.ownerId)
  }
  const makers = makerIds.size ? await db.user.findMany({ where: { id: { in: [...makerIds] } }, select: { id: true, username: true, avatarUrl: true } }) : []
  const makerById = new Map(makers.map((u) => [u.id, u]))
  const str = (v: unknown) => (typeof v === 'string' ? v : null)

  const savedMethods = (m: unknown): string[] | null => {
    const list = ((m ?? {}) as Record<string, unknown>).paymentMethods
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : null
  }
  const payNames = await paymentMethodNames([...rows.map((r) => savedMethods(r.metadata) ?? []), ...ads.map((x) => x.paymentMethods), ...listings.map((x) => x.paymentMethods)])

  const items: AdReviewHistoryItem[] = rows.map((r) => {
    const m = (r.metadata ?? {}) as Record<string, unknown>
    const kind: 'usdt' | 'ctm' = r.targetType === 'CtmListing' ? 'ctm' : 'usdt'
    const decision: AdReviewDecision = r.action === REVIEW_ACTIONS.approved ? 'approved' : 'rejected'
    const ad = kind === 'usdt' ? adById.get(r.targetId ?? '') : undefined
    const l = kind === 'ctm' ? listingById.get(r.targetId ?? '') : undefined
    const live = ad
      ? {
          title: `${ad.side === 'sell' ? 'Sell' : 'Buy'} ${ad.coin}${ad.network ? ` (${ad.network})` : ''}`, price: ad.price.toString(),
          minOrder: ad.minOrder.toString(), maxOrder: ad.maxOrder.toString(), totalAmount: ad.totalAmount.toString(),
          paymentMethods: ad.paymentMethods, terms: ad.terms, status: ad.status as string, maker: ad.user,
        }
      : l
        ? {
            title: `${l.side === 'sell' ? 'Sell' : 'Buy'} ${l.token.symbol} (${l.token.name})`, price: l.pricePerUnit.toString(),
            minOrder: l.minOrderTokens.toString(), maxOrder: l.maxOrderTokens.toString(), totalAmount: l.totalAmount.toString(),
            paymentMethods: l.paymentMethods, terms: l.terms, status: l.status as string, maker: l.merchantProfile.user,
          }
        : null
    const ownerId = str(m.ownerId)
    return {
      id: r.id,
      kind,
      targetId: r.targetId ?? '',
      decision,
      reason: decision === 'rejected' ? str(m.note) : null,
      decidedAt: r.createdAt,
      reviewer: r.actor ? { id: r.actor.id, username: r.actor.username } : null,
      maker: (ownerId ? makerById.get(ownerId) : undefined) ?? live?.maker ?? null,
      // Prefer what the reviewer saw at the time; fall back to the ad as it is now.
      title: str(m.title) ?? live?.title ?? (kind === 'ctm' ? 'CTM listing (deleted)' : 'USDT ad (deleted)'),
      price: str(m.price) ?? live?.price ?? null,
      minOrder: str(m.minOrder) ?? live?.minOrder ?? null,
      maxOrder: str(m.maxOrder) ?? live?.maxOrder ?? null,
      totalAmount: str(m.totalAmount) ?? live?.totalAmount ?? null,
      paymentMethods: payNames(savedMethods(r.metadata) ?? live?.paymentMethods ?? []),
      terms: str(m.terms) ?? live?.terms ?? null,
      currentStatus: live?.status ?? null,
    }
  })

  const countOf = (a: string) => counts.find((c) => c.action === a)?._count._all ?? 0
  return {
    items,
    totals: { approved: countOf(REVIEW_ACTIONS.approved), rejected: countOf(REVIEW_ACTIONS.rejected) },
    pagination: { total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) },
  }
}

// ─── Review rules (admin) ────────────────────────────────────────────────────

export interface MakerReviewSettings {
  /** Telegram handle or link applicants are told to contact (e.g. @RupChainSupport). */
  contactTelegram: string
  /** A maker's first N ads/listings wait for approval. 0 = never review by count. */
  reviewFirstN: number
  /** Also review any USDT ad whose max order exceeds this many USDT. 0 = off. */
  reviewAboveUsdt: number
}

export async function getMakerReviewSettings(): Promise<MakerReviewSettings> {
  const [reviewFirstN, reviewAboveUsdt] = await Promise.all([
    getNumberConfig('maker_review_first_n', 3),
    getNumberConfig('maker_review_above_usdt', 0),
  ])
  return { reviewFirstN, reviewAboveUsdt, contactTelegram: await getStringConfig(MAKER_CONTACT_KEY, '') }
}

export async function saveMakerReviewSettings(adminId: string, input: MakerReviewSettings): Promise<MakerReviewSettings> {
  const rows: Array<[string, number]> = [
    ['maker_review_first_n', Math.round(input.reviewFirstN)],
    ['maker_review_above_usdt', input.reviewAboveUsdt],
  ]
  await db.platformConfig.upsert({
    where: { key: MAKER_CONTACT_KEY },
    create: { key: MAKER_CONTACT_KEY, value: input.contactTelegram.trim() },
    update: { value: input.contactTelegram.trim() },
  })
  for (const [key, value] of rows) {
    await db.platformConfig.upsert({
      where: { key },
      create: { key, value: String(value) },
      update: { value: String(value) },
    })
  }
  await recordAuditLog(adminId, 'MAKER_REVIEW_SETTINGS_UPDATED', 'PlatformConfig', 'maker_review', { ...input })
  return getMakerReviewSettings()
}
