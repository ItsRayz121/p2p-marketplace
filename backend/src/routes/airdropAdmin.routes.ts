import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { authenticate, requireRole, requireAdminStepUp } from '../middleware/auth.middleware'
import { recordAuditLog } from '../lib/audit'
import {
  listSeasons,
  createSeason,
  setSeasonTokenPool,
  closeSeason,
  computeAllocations,
  exportAllocationsCsv,
} from '../services/airdropAdmin.service'
import { clawbackTradePoints } from '../services/airdrop.service'
import { BOOST_ENABLED_KEY, isBoostEnabled, refundActiveBoosts, setBoostEnabled } from '../services/adBoost.service'
import { db } from '../lib/prisma'

export async function airdropAdminRoutes(app: FastifyInstance) {
  const superAdmin = requireRole('super_admin')

  // GET /api/v1/admin/airdrop/seasons — list seasons with participants + totals.
  app.get('/admin/airdrop/seasons', { preHandler: [authenticate, superAdmin] }, async (_req, reply) => {
    const seasons = await listSeasons()
    return reply.send({ success: true, data: { seasons } })
  })

  // POST /api/v1/admin/airdrop/seasons — start a new season (closes the active one).
  app.post('/admin/airdrop/seasons', { preHandler: [authenticate, superAdmin] }, async (req, reply) => {
    const parsed = z.object({ name: z.string().min(1).max(60) }).safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ success: false, error: 'Invalid name' })
    const season = await createSeason(parsed.data.name)
    await recordAuditLog(req.user!.id, 'AIRDROP_SEASON_CREATE', 'AirdropSeason', season.id, { name: season.name, index: season.index })
    return reply.send({ success: true, data: season })
  })

  // PATCH /api/v1/admin/airdrop/seasons/:id/pool — set the token pool for a season.
  app.patch('/admin/airdrop/seasons/:id/pool', { preHandler: [authenticate, superAdmin] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const parsed = z.object({ tokenPool: z.number().nonnegative() }).safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ success: false, error: 'Invalid tokenPool' })
    await setSeasonTokenPool(id, parsed.data.tokenPool)
    await recordAuditLog(req.user!.id, 'AIRDROP_SEASON_SET_POOL', 'AirdropSeason', id, { tokenPool: parsed.data.tokenPool })
    return reply.send({ success: true })
  })

  // POST /api/v1/admin/airdrop/seasons/:id/close — close a season.
  app.post('/admin/airdrop/seasons/:id/close', { preHandler: [authenticate, superAdmin] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    await closeSeason(id)
    await recordAuditLog(req.user!.id, 'AIRDROP_SEASON_CLOSE', 'AirdropSeason', id, {})
    return reply.send({ success: true })
  })

  // GET /api/v1/admin/airdrop/seasons/:id/allocations — the TGE share-of-pool table.
  app.get('/admin/airdrop/seasons/:id/allocations', { preHandler: [authenticate, superAdmin] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const data = await computeAllocations(id)
    return reply.send({ success: true, data })
  })

  // GET /api/v1/admin/airdrop/seasons/:id/allocations.csv — CSV export for distribution.
  app.get('/admin/airdrop/seasons/:id/allocations.csv', { preHandler: [authenticate, superAdmin] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const csv = await exportAllocationsCsv(id)
    reply.header('Content-Type', 'text/csv')
    reply.header('Content-Disposition', `attachment; filename="airdrop-allocations-${id}.csv"`)
    return reply.send(csv)
  })

  // POST /api/v1/admin/airdrop/clawback — manually reverse points for a trade later
  // found fraudulent. onlyUserId (optional) claws just that party; omit for both.
  app.post('/admin/airdrop/clawback', { preHandler: [authenticate, superAdmin] }, async (req, reply) => {
    const parsed = z.object({
      tradeType: z.enum(['usdt', 'ctm']),
      tradeId: z.string().min(1),
      reason: z.string().min(1).max(500),
      onlyUserId: z.string().optional(),
    }).safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ success: false, error: 'Invalid input' })
    const { tradeType, tradeId, reason, onlyUserId } = parsed.data
    await clawbackTradePoints(tradeType, tradeId, reason, onlyUserId)
    await recordAuditLog(req.user!.id, 'AIRDROP_CLAWBACK', 'AirdropLedger', tradeId, { tradeType, reason, onlyUserId })
    return reply.send({ success: true })
  })
}

export async function boostAdminRoutes(app: FastifyInstance) {
  const superAdmin = requireRole('super_admin')

  // GET /api/v1/admin/boost — master switch state and how many boosts are running.
  app.get('/admin/boost', { preHandler: [authenticate, superAdmin] }, async (_req, reply) => {
    const now = new Date()
    const [enabled, ads, listings] = await Promise.all([
      isBoostEnabled(),
      db.ad.count({ where: { boostedUntil: { gt: now } } }),
      db.ctmListing.count({ where: { boostedUntil: { gt: now } } }),
    ])
    return reply.send({ success: true, data: { enabled, activeBoosts: ads + listings } })
  })

  // PUT /api/v1/admin/boost — pause or resume boosting. Pausing never touches running boosts.
  app.put('/admin/boost', { preHandler: [authenticate, superAdmin] }, async (req, reply) => {
    const parsed = z.object({ enabled: z.boolean() }).safeParse(req.body)
    if (!parsed.success) return reply.status(400).send({ success: false, error: 'Invalid value' })
    await setBoostEnabled(parsed.data.enabled)
    await recordAuditLog(req.user!.id, 'BOOST_TOGGLE', 'PlatformConfig', BOOST_ENABLED_KEY, { enabled: parsed.data.enabled })
    return reply.send({ success: true, data: { enabled: parsed.data.enabled } })
  })

  // POST /api/v1/admin/boost/refund — end every running boost and return the unused Points.
  app.post('/admin/boost/refund', { preHandler: [authenticate, superAdmin, requireAdminStepUp] }, async (req, reply) => {
    const result = await refundActiveBoosts()
    await recordAuditLog(req.user!.id, 'BOOST_REFUND_ALL', 'PlatformConfig', BOOST_ENABLED_KEY, { ...result })
    return reply.send({ success: true, data: result })
  })
}
