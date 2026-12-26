import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { authenticate, optionalAuth } from '../middleware/auth.middleware'
import { maskMethods, publicAd } from '../lib/privateListing'
import {
  createAd,
  getUserAds,
  updateAd,
  toggleAdStatus,
  deleteAd,
  archiveAd,
  unarchiveAd,
} from '../services/ad.service'
import { AppError } from '../lib/errors'
import { boostAd, getBoostPlans, isBoostEnabled } from '../services/adBoost.service'
import { db } from '../lib/prisma'
import { getUserAvailability } from '../lib/activeHours'
import { getDisputedUserIds } from '../lib/tradingHold'

const PM_LABELS: Record<string, string> = {
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
  sadapay: 'SadaPay',
  nayapay: 'NayaPay',
  bank_transfer: 'Bank Transfer',
}

type ResolvedPaymentMethod = { id: string; type: string; label: string; ref?: string }

/**
 * Resolve stored payment-method IDs into human labels for one or more ads in a
 * single batched DB query. Ads persist payment methods as PaymentMethod IDs;
 * the UI must show "JazzCash"/"HBL" etc. (with icons), never the raw cuid.
 */
async function resolvePaymentMethodsFor(
  adsList: { userId: string; paymentMethods: string[] }[],
): Promise<Map<string, ResolvedPaymentMethod>> {
  const allIds = [...new Set(adsList.flatMap((a) => a.paymentMethods ?? []))]
  if (allIds.length === 0) return new Map()
  const recs = await db.paymentMethod.findMany({
    // The maker's own accounts only: the maker is shown the full number.
    where: { id: { in: allIds }, userId: { in: [...new Set(adsList.map((a) => a.userId))] } },
    select: { id: true, type: true, bankName: true, hidden: true, isActive: true, mobileNumber: true, ibanNumber: true, accountNumber: true },
  })
  const map = new Map<string, ResolvedPaymentMethod>()
  for (const id of allIds) {
    const rec = recs.find((r) => r.id === id)
    // Hidden / removed methods (and any id with no matching record) are dropped
    // from the resolved set so they no longer surface on the seller's live
    // listings (the "hide across all listings" rule).
    if (!rec || rec.hidden || !rec.isActive) continue
    const label = rec.type === 'bank_transfer'
      ? (rec.bankName ?? 'Bank Transfer')
      : (PM_LABELS[rec.type] ?? rec.type)
    // `ref` = the account's number/IBAN so trade wizards can show WHICH account
    // a method points at (e.g. "Easypaisa · 0309…"), not just the method name.
    const ref = rec.mobileNumber ?? rec.accountNumber ?? rec.ibanNumber ?? undefined
    map.set(id, { id, type: rec.type, label, ...(ref ? { ref } : {}) })
  }
  return map
}

const ALLOWED_NETWORKS = ['BEP20', 'Aptos'] as const

const createAdSchema = z.object({
  side: z.enum(['buy', 'sell']),
  coin: z.literal('USDT'),
  network: z.enum(ALLOWED_NETWORKS),
  networks: z.array(z.enum(ALLOWED_NETWORKS)).min(1).optional(),
  priceType: z.enum(['fixed', 'float']),
  price: z.number().positive(),
  floatOffset: z.number().optional(),
  totalAmount: z.number().min(0).optional(),
  minOrder: z.number().positive(),
  maxOrder: z.number().positive(),
  paymentMethods: z.array(z.string()),
  tokenDeliveryTypes: z.array(z.string().max(30)).optional(),
  settlementMethod: z.string().max(500).optional(),
  settlementDestinations: z.array(z.object({
    method: z.string().max(30),
    network: z.string().max(30).nullable().optional(),
    address: z.string().max(500),
  })).max(12).optional(),
  tradeWindow: z.number().int().min(5).max(720).optional(),
  terms: z.string().max(2000).optional(),
})

const updateAdSchema = z.object({
  price: z.number().positive().optional(),
  floatOffset: z.number().optional(),
  minOrder: z.number().positive().optional(),
  maxOrder: z.number().positive().optional(),
  availableAmount: z.number().positive().optional(),
  paymentMethods: z.array(z.string()).min(1).optional(),
  tradeWindow: z.number().int().min(5).max(720).optional(),
  terms: z.string().max(2000).optional(),
})

const toggleStatusSchema = z.object({
  status: z.enum(['active', 'paused']),
})

const boostSchema = z.object({ plan: z.string().regex(/^[a-z0-9_]{2,20}$/) })

export async function adRoutes(app: FastifyInstance) {
  // GET /api/ads/boost-plans — available listing-boost options and their Points cost.
  app.get('/ads/boost-plans', { preHandler: [authenticate] }, async (_req, reply) => {
    return reply.send({ success: true, data: await getBoostPlans() })
  })

  // GET /api/ads/boost-status — whether boosting is currently switched on.
  app.get('/ads/boost-status', { preHandler: [authenticate] }, async (_req, reply) => {
    return reply.send({ success: true, data: { enabled: await isBoostEnabled() } })
  })

  // POST /api/ads/:id/boost — spend Points to list your own active ad above the rest.
  app.post('/ads/:id/boost', { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const parsed = boostSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Choose a boost option.', 400)
    return reply.send({ success: true, data: await boostAd(req.user!.id, id, parsed.data.plan) })
  })

  // POST /api/ads — create ad
  app.post('/ads', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const parsed = createAdSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid input', 400)
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ad = await createAd(userId, parsed.data as any)
    return reply.code(201).send({ success: true, data: ad })
  })

  // GET /api/ads/:id — single ad by ID (listing detail — public with optional auth)
  app.get('/ads/:id', { preHandler: [optionalAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    // The edit form needs the owner's full data. With an expired login this must be a 401 (the app
    // then renews it and retries), never a visitor's copy whose blank addresses could be saved back.
    if ((req.query as { edit?: string }).edit && !req.user) throw new AppError('UNAUTHORIZED', 'Authentication required', 401)
    const ad = await db.ad.findUnique({
      where: { id },
      include: { user: { select: { id: true, username: true, fullName: true, avatarUrl: true, tradeStats: { select: { totalTrades: true, completedTrades: true, completionRate: true, badge: true, equippedBadge: true, equippedCosmetics: true } } } } },
    })
    if (!ad) throw new AppError('NOT_FOUND', 'Ad not found', 404)
    if (ad.coin !== 'USDT') {
      throw new AppError('NOT_FOUND', 'Ad not found', 404)
    }

    // Resolve payment method labels by looking up DB records (stored as IDs)
    const pmMap = await resolvePaymentMethodsFor([ad])
    const resolvedPaymentMethods = ad.paymentMethods.map(
      (pmId) => pmMap.get(pmId) ?? { id: pmId, type: 'unknown', label: pmId },
    )

    const availability = await getUserAvailability(ad.userId)
    // Not shown publicly as a badge — only surfaced as a neutral notice at trade start.
    const underReview = (await getDisputedUserIds([ad.userId])).has(ad.userId)
    const isOwner = req.user?.id === ad.userId
    return reply.send({ success: true, data: {
      ...(isOwner ? ad : publicAd(ad)),
      resolvedPaymentMethods: isOwner ? resolvedPaymentMethods : maskMethods(resolvedPaymentMethods),
      availability, underReview,
    } })
  })

  // GET /api/ads — user's own ads (also exposed at /ads/me for frontend convenience)
  for (const path of ['/ads', '/ads/me'] as const) {
    app.get(path, { preHandler: [authenticate] }, async (req, reply) => {
      const userId = req.user!.id
      const query = req.query as Record<string, string>
      const result = await getUserAds(userId, {
        ...(query.status ? { status: query.status } : {}),
        ...(query.archived !== undefined ? { archived: query.archived === 'true' } : {}),
        ...(query.page ? { page: parseInt(query.page) } : {}),
        ...(query.limit ? { limit: parseInt(query.limit) } : {}),
      })
      // Attach resolved payment-method labels so the UI shows real names +
      // icons (e.g. "JazzCash") instead of the raw stored PaymentMethod IDs.
      const pmMap = await resolvePaymentMethodsFor(result.items)
      const items = result.items.map((ad) => ({
        ...ad,
        resolvedPaymentMethods: (ad.paymentMethods ?? []).map(
          (pmId) => pmMap.get(pmId) ?? { id: pmId, type: 'unknown', label: pmId },
        ),
      }))
      return reply.send({ success: true, data: { ...result, items } })
    })
  }

  // PATCH /api/ads/:id — update ad
  app.patch('/ads/:id', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const parsed = updateAdSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid input', 400)
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ad = await updateAd(userId, id, parsed.data as any)
    return reply.send({ success: true, data: ad })
  })

  // PATCH /api/ads/:id/status — pause/activate
  app.patch('/ads/:id/status', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const parsed = toggleStatusSchema.safeParse(req.body)
    if (!parsed.success) {
      throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid input', 400)
    }
    const ad = await toggleAdStatus(userId, id, parsed.data.status)
    return reply.send({ success: true, data: ad })
  })

  // POST /api/ads/:id/pause — alias of PATCH /:id/status { status: 'paused' }
  app.post('/ads/:id/pause', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const ad = await toggleAdStatus(userId, id, 'paused')
    return reply.send({ success: true, data: ad })
  })

  // POST /api/ads/:id/activate — alias of PATCH /:id/status { status: 'active' }
  app.post('/ads/:id/activate', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const ad = await toggleAdStatus(userId, id, 'active')
    return reply.send({ success: true, data: ad })
  })

  // DELETE /api/ads/:id — soft delete
  app.delete('/ads/:id', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const ad = await deleteAd(userId, id)
    return reply.send({ success: true, data: ad })
  })

  // POST /api/ads/:id/archive — hide a completed/cancelled ad from "My Ads"
  app.post('/ads/:id/archive', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const ad = await archiveAd(userId, id)
    return reply.send({ success: true, data: ad })
  })

  // POST /api/ads/:id/unarchive — restore an archived ad to "My Ads"
  app.post('/ads/:id/unarchive', { preHandler: [authenticate] }, async (req, reply) => {
    const userId = req.user!.id
    const { id } = req.params as { id: string }
    const ad = await unarchiveAd(userId, id)
    return reply.send({ success: true, data: ad })
  })
}
