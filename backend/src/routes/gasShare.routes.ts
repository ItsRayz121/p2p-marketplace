import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { authenticate, requireRole } from '../middleware/auth.middleware'
import { AppError } from '../lib/errors'
import { recordAuditLog } from '../lib/audit'
import {
  approveShareReward, getActiveShareReward, getPublicShareData, getShareInfo, listShareRewards,
  rejectShareReward, submitSharePost,
} from '../lib/gas/gas.share'
import { getXSettings, saveXSettings, testXConnection, verifyShareReward } from '../lib/social/xVerification'
import { X_PROVIDER_IDS } from '../lib/social/xProviders'

const adminOrSuper = requireRole('admin', 'super_admin')

/** Share & Earn: post about a delivered gas order on X → random margin discount on the next order. */
export async function gasShareRoutes(app: FastifyInstance) {
  // GET /gas-fee/share/public/:orderRef — non-identifying facts for the public share page + preview image.
  app.get('/gas-fee/share/public/:orderRef', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { orderRef } = req.params as { orderRef: string }
    const data = await getPublicShareData(orderRef.slice(0, 40))
    if (!data) return reply.code(404).send({ success: false, error: { code: 'NOT_FOUND', message: 'Not found' } })
    return reply.send({ success: true, data })
  })

  // GET /gas-fee/share/active — does the user hold an approved discount? (checkout banner)
  app.get('/gas-fee/share/active', { preHandler: [authenticate] }, async (req, reply) => {
    return reply.send({ success: true, data: await getActiveShareReward(req.user!.id) })
  })

  // GET /gas-fee/share/orders/:orderRef?variant=N — post text + this order's reward state
  app.get('/gas-fee/share/orders/:orderRef', { preHandler: [authenticate] }, async (req, reply) => {
    const { orderRef } = req.params as { orderRef: string }
    const variant = Math.max(0, Math.min(50, parseInt((req.query as { variant?: string }).variant ?? '0', 10) || 0))
    return reply.send({ success: true, data: await getShareInfo(req.user!.id, orderRef, variant) })
  })

  // POST /gas-fee/share/orders/:orderRef/submit — submit the X post link for review
  app.post('/gas-fee/share/orders/:orderRef/submit', { preHandler: [authenticate] }, async (req, reply) => {
    const { orderRef } = req.params as { orderRef: string }
    const parsed = z.object({ url: z.string().min(10).max(300) }).safeParse(req.body)
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Paste the link to your post', 400)
    return reply.code(201).send({ success: true, data: await submitSharePost(req.user!.id, orderRef, parsed.data.url) })
  })

  // ── Admin review queue ────────────────────────────────────────────────────
  app.get('/admin/gas/share-rewards', { preHandler: [authenticate, adminOrSuper] }, async (req, reply) => {
    const { status } = req.query as { status?: string }
    return reply.send({ success: true, data: await listShareRewards(status) })
  })

  app.post('/admin/gas/share-rewards/:id/approve', { preHandler: [authenticate, adminOrSuper] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const result = await approveShareReward(id, req.user!.id)
    await recordAuditLog(req.user!.id, 'GAS_SHARE_REWARD_APPROVED', 'GasShareReward', id, result)
    return reply.send({ success: true, data: result })
  })

  app.post('/admin/gas/share-rewards/:id/reject', { preHandler: [authenticate, adminOrSuper] }, async (req, reply) => {
    const { id } = req.params as { id: string }
    const body = z.object({ reason: z.string().max(300).optional() }).safeParse(req.body ?? {})
    const reason = body.success ? (body.data.reason ?? '') : ''
    await rejectShareReward(id, req.user!.id, reason)
    await recordAuditLog(req.user!.id, 'GAS_SHARE_REWARD_REJECTED', 'GasShareReward', id, { reason })
    return reply.send({ success: true, data: { status: 'rejected' } })
  })

  // ── X verification settings (admin) ───────────────────────────────────────
  // The API key is write-only: it is stored encrypted and only its last four characters ever come back.
  app.get('/admin/gas/share-rewards/x-settings', { preHandler: [authenticate, adminOrSuper] }, async (_req, reply) => {
    return reply.send({ success: true, data: await getXSettings() })
  })

  app.put('/admin/gas/share-rewards/x-settings', { preHandler: [authenticate, adminOrSuper] }, async (req, reply) => {
    const parsed = z.object({
      enabled: z.boolean().optional(),
      autoApprove: z.boolean().optional(),
      apiKey: z.string().min(8).max(200).optional(),
      provider: z.enum(X_PROVIDER_IDS).optional(),
      dailyBudget: z.number().int().min(1).max(100_000).optional(),
      lowBalanceUsd: z.number().min(0).max(100_000).optional(),
      officialHandle: z.string().max(16).optional(),
    }).strict().safeParse(req.body ?? {})
    if (!parsed.success) throw new AppError('VALIDATION_ERROR', 'Check the settings and try again', 400)
    await saveXSettings(parsed.data)
    // Never log the key: only which fields changed.
    await recordAuditLog(req.user!.id, 'GAS_SHARE_X_SETTINGS_UPDATED', 'PlatformConfig', 'x-verification', { fields: Object.keys(parsed.data) })
    return reply.send({ success: true, data: await getXSettings() })
  })

  app.post('/admin/gas/share-rewards/x-settings/test', { preHandler: [authenticate, adminOrSuper], config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (_req, reply) => {
    return reply.send({ success: true, data: await testXConnection() })
  })

  // Re-run the automated check for one post (counts against the same attempt and daily limits).
  app.post('/admin/gas/share-rewards/:id/recheck', { preHandler: [authenticate, adminOrSuper], config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { id } = req.params as { id: string }
    return reply.send({ success: true, data: await verifyShareReward(id, { force: true }) })
  })
}
