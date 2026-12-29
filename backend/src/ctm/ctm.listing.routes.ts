import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { authenticate, requireRole, optionalAuth } from '../middleware/auth.middleware'
import { parseTradeLimit } from '../lib/activityTradeLimit'
import { AppError } from '../lib/errors'
import { parseAmountRange } from '../lib/amountRange'
import {
  createListing,
  getListings,
  getListingById,
  getListingActivity,
  updateListing,
  pauseListing,
  activateListing,
  deleteListing,
  archiveListing,
  unarchiveListing,
} from './ctm.listing.service'
import { createTradeFromListing } from './ctm.trade.service'
import { isCtmUsdtPaymentEnabled } from './ctm.usdtPayment'
import { db } from '../lib/prisma'
import { boostAd } from '../services/adBoost.service'

const createListingSchema = z.object({
  tokenId: z.string().min(1),
  side: z.enum(['buy', 'sell']),
  settlementType: z.enum(['MANUAL', 'ON_CHAIN', 'HYBRID']),
  pricePerUnit: z.number().positive(),
  totalAmount: z.number().positive(),
  minOrderTokens: z.number().positive(),
  maxOrderTokens: z.number().positive(),
  settlementMethod: z.string().max(100).optional(),
  tokenDeliveryType: z.enum(['blockchain', 'email', 'username']).optional(),
  settlementNote: z.string().max(1000).optional().default(''),
  paymentMethods: z.array(z.string()).default([]),
  tradeWindowMins: z.number().int().min(15).max(240).optional(),
  terms: z.string().max(2000).optional(),
  requiresProof: z.boolean().optional(),
  proofInstructions: z.string().max(500).optional(),
  expiresAt: z.string().datetime().optional(),
  // USDT-as-payment (flag+ready gated). Ignored unless isCtmUsdtPaymentEnabled().
  paymentCurrency: z.enum(['PKR', 'USDT']).optional(),
  usdtPaymentMethods: z.array(z.string()).optional(),
  usdtSettlementDestinations: z
    .array(z.object({ method: z.string(), address: z.string().max(200), label: z.string().max(100).optional() }))
    .optional(),
}).superRefine((data, ctx) => {
  // A SELL listing must offer at least one payment rail — PKR account(s) and/or
  // USDT method(s). A listing may now offer both together; the taker picks one at
  // trade time.
  const hasUsdt = (data.usdtPaymentMethods?.length ?? 0) > 0
  if (data.side === 'sell' && !hasUsdt && data.paymentMethods.length === 0) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Select at least one payment method', path: ['paymentMethods'] })
  }
})

const updateListingSchema = z.object({
  pricePerUnit: z.number().positive().optional(),
  minOrderTokens: z.number().positive().optional(),
  maxOrderTokens: z.number().positive().optional(),
  totalAmount: z.number().positive().optional(),
  terms: z.string().max(2000).optional(),
  // May be emptied to [] on a USDT-only listing — the service enforces that a SELL
  // listing always keeps at least one rail (PKR account or USDT method).
  paymentMethods: z.array(z.string()).optional(),
  settlementNote: z.string().max(1000).optional(),
  tradeWindowMins: z.number().int().min(15).max(240).optional(),
  usdtPaymentMethods: z.array(z.string()).optional(),
  usdtSettlementDestinations: z.array(z.object({
    method: z.string(),
    address: z.string(),
    label: z.string().optional(),
  })).optional(),
})

export async function ctmListingRoutes(app: FastifyInstance) {
  // GET /ctm/config — public CTM feature gates the frontend needs (currently just
  // whether USDT-as-payment is live). Kept tiny + uncached-cheap; defaults false.
  app.get('/ctm/config', async (_req, reply) => {
    return reply.send({ success: true, data: { usdtPaymentEnabled: await isCtmUsdtPaymentEnabled() } })
  })

  // GET /ctm/stats — public marketplace stats
  app.get('/ctm/stats', async (_req, reply) => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const [activeListings, todayTrades, totalTrades, totalTokens] = await Promise.all([
      db.ctmListing.count({ where: { status: 'active' } }),
      db.ctmTrade.count({ where: { status: 'completed', completedAt: { gte: today } } }),
      db.ctmTrade.count({ where: { status: 'completed' } }),
      db.ctmToken.count({ where: { status: 'approved' } }),
    ])
    return reply.send({ success: true, data: { activeListings, todayTrades, totalTrades, totalTokens } })
  })

  // GET /ctm/recent-trades — recent completed trades feed
  app.get('/ctm/recent-trades', async (_req, reply) => {
    const trades = await db.ctmTrade.findMany({
      where: { status: 'completed' },
      orderBy: { completedAt: 'desc' },
      take: 20,
      select: {
        id: true,
        tokenAmount: true,
        completedAt: true,
        token: { select: { symbol: true } },
        buyer: { select: { username: true, fullName: true } },
        seller: { select: { username: true, fullName: true } },
      },
    })
    return reply.send({
      success: true,
      data: trades.map((t) => ({
        id: t.id,
        amount: t.tokenAmount.toString(),
        coin: t.token.symbol,
        completedAt: (t.completedAt ?? new Date()).toISOString(),
        buyerUsername: t.buyer.username,
        sellerUsername: t.seller.username,
        buyerFullName: t.buyer.fullName ?? null,
        sellerFullName: t.seller.fullName ?? null,
      })),
    })
  })

  // POST /ctm/listings/:id/boost — spend Points to list your own active listing above the rest.
  app.post('/ctm/listings/:id/boost', { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const parsed = z.object({ plan: z.string().regex(/^[a-z0-9_]{2,20}$/) }).safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Choose a boost option.', 400)
    return reply.send({ success: true, data: await boostAd(req.user!.id, id, parsed.data.plan, 'ctm') })
  })

  // GET /ctm/listings — browse listings
  app.get('/ctm/listings', { preHandler: [optionalAuth] }, async (req, reply) => {
    const q = req.query as Record<string, string>
    const result = await getListings({
      ...(q.tokenId ? { tokenId: q.tokenId } : {}),
      ...(q.side ? { side: q.side } : {}),
      ...(q.paymentMethod ? { paymentMethod: q.paymentMethod } : {}),
      ...(q.tier ? { tier: q.tier } : {}),
      ...(q.sortBy ? { sortBy: q.sortBy } : {}),
      ...(q.sortDir === 'asc' || q.sortDir === 'desc' ? { sortDir: q.sortDir } : {}),
      ...(q.seller ? { seller: q.seller } : {}),
      ...parseAmountRange(q.minAmount, q.maxAmount),
      page: q.page ? parseInt(q.page, 10) : 1,
      limit: q.limit ? parseInt(q.limit, 10) : 20,
    })
    return reply.send({ success: true, data: result })
  })

  // GET /ctm/listings/me — my listings
  app.get('/ctm/listings/me', { preHandler: [authenticate] }, async (req, reply) => {
    const profile = await db.ctmMerchantProfile.findUnique({ where: { userId: req.user!.id }, select: { id: true } })
    if (!profile) return reply.send({ success: true, data: { listings: [], total: 0, page: 1, limit: 20, totalPages: 0 } })
    // Update lastActiveAt fire-and-forget
    db.ctmMerchantProfile.update({ where: { id: profile.id }, data: { lastActiveAt: new Date() } }).catch(() => {})
    const q = req.query as Record<string, string>
    const result = await getListings({
      merchantProfileId: profile.id,
      adminView: true,
      limit: 100,
      ...(q.archived !== undefined ? { archived: q.archived === 'true' } : {}),
    })
    return reply.send({ success: true, data: result })
  })

  // GET /ctm/listings/admin/all — admin view all listings
  app.get('/ctm/listings/admin/all', { preHandler: [authenticate, requireRole('admin', 'super_admin')] }, async (req, reply) => {
    const q = req.query as Record<string, string>
    const result = await getListings({
      ...(q.tokenId ? { tokenId: q.tokenId } : {}),
      ...(q.side ? { side: q.side } : {}),
      ...(q.status ? { status: q.status as never } : {}),
      page: q.page ? parseInt(q.page, 10) : 1,
      limit: q.limit ? parseInt(q.limit, 10) : 20,
      adminView: true,
    })
    return reply.send({ success: true, data: result })
  })

  // GET /ctm/listings/:id — listing detail
  app.get('/ctm/listings/:id', { preHandler: [optionalAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    // The edit form needs the owner's full data. With an expired login this must be a 401 (the app
    // then renews it and retries), never a visitor's copy whose blank addresses could be saved back.
    if ((req.query as { edit?: string }).edit && !req.user) throw new AppError('UNAUTHORIZED', 'Authentication required', 401)
    const listing = await getListingById(id, req.user?.id)
    return reply.send({ success: true, data: listing })
  })

  // GET /ctm/listings/:id/activity — public aggregate stats + owner-only full bids/trades
  app.get('/ctm/listings/:id/activity', { preHandler: [optionalAuth] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const data = await getListingActivity(id, req.user?.id, parseTradeLimit((req.query as { tradeLimit?: string }).tradeLimit))
    return reply.send({ success: true, data })
  })

  // POST /ctm/listings — create listing
  app.post('/ctm/listings', { preHandler: [authenticate] }, async (req, reply) => {
    const parsed = createListingSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid input', 400)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const listing = await createListing(req.user!.id, parsed.data as any)
    return reply.code(201).send({ success: true, data: listing })
  })

  // PATCH /ctm/listings/:id — update listing
  app.patch('/ctm/listings/:id', { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const parsed = updateListingSchema.safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid input', 400)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const listing = await updateListing(req.user!.id, id, parsed.data as any)
    return reply.send({ success: true, data: listing })
  })

  // POST /ctm/listings/:id/pause — pause listing
  app.post('/ctm/listings/:id/pause', { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const listing = await pauseListing(req.user!.id, id)
    return reply.send({ success: true, data: listing })
  })

  // POST /ctm/listings/:id/activate — reactivate listing
  app.post('/ctm/listings/:id/activate', { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const listing = await activateListing(req.user!.id, id)
    return reply.send({ success: true, data: listing })
  })

  // POST /ctm/listings/:id/trade — start a trade from a listing
  app.post('/ctm/listings/:id/trade', { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const parsed = z.object({
      paymentMethod: z.string().min(1).optional(),
      paymentMethods: z.array(z.string().min(1)).min(1).optional(),
      buyerSettlementId: z.string().max(500).optional(),
      buyerPaymentMethodId: z.string().min(1).optional(),
      // BUY listings: seller restricts which of the buyer's declared pay-from accounts they'll accept.
      acceptedBuyerPaymentMethodIds: z.array(z.string().min(1)).optional(),
      tokenAmount: z.number().positive(),
      // USDT-as-payment (only for USDT listings): chosen delivery method + (BUY only)
      // the taker's USDT receiving address + (SELL only) the taker's OWN sending
      // account for that method. Ignored for PKR listings.
      usdtMethod: z.string().min(1).max(40).optional(),
      usdtAddress: z.string().min(1).max(200).optional(),
      usdtFromAddress: z.string().min(1).max(200).optional(),
    }).refine((d) => d.usdtMethod || d.paymentMethod || (d.paymentMethods && d.paymentMethods.length > 0), {
      message: 'paymentMethod or paymentMethods is required',
    }).safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid input', 400)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const trade = await createTradeFromListing(req.user!.id, id, parsed.data as any)
    return reply.code(201).send({ success: true, data: trade })
  })

  // DELETE /ctm/listings/:id — cancel/delete listing
  app.delete('/ctm/listings/:id', { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    await deleteListing(req.user!.id, id)
    return reply.send({ success: true })
  })

  // POST /ctm/listings/:id/archive — hide a cancelled/completed/expired listing from "My Listings"
  app.post('/ctm/listings/:id/archive', { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const listing = await archiveListing(req.user!.id, id)
    return reply.send({ success: true, data: listing })
  })

  // POST /ctm/listings/:id/unarchive — restore an archived listing to "My Listings"
  app.post('/ctm/listings/:id/unarchive', { preHandler: [authenticate] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const listing = await unarchiveListing(req.user!.id, id)
    return reply.send({ success: true, data: listing })
  })
}
