import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { authenticate, requireAdminStepUp, requireRole } from '../middleware/auth.middleware'
import { AppError } from '../lib/errors'
import {
  STAFF_ROLES, auditSelf, confirmStaffAlertEmail, createStaffTelegramLink, listStaffContacts,
  removeStaffAlertEmail, removeStaffTelegram, startStaffAlertEmail,
} from '../services/staffContacts.service'

const staffOnly = requireRole(...STAFF_ROLES)
const stepUp = [authenticate, staffOnly, requireAdminStepUp]
const password = z.string().min(1, 'Enter your password').max(128)
const email = z.string().trim().email('Enter a valid email address').max(254)

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body)
  if (!r.success) throw new AppError('VALIDATION_ERROR', r.error.issues[0]?.message ?? 'Invalid input', 400)
  return r.data
}

/** A staff member's own extra Telegram accounts and alert emails. Everything acts on the signed-in account only. */
export async function staffContactsRoutes(app: FastifyInstance) {
  const limited = { rateLimit: { max: 10, timeWindow: '10 minutes' } }

  app.get('/admin/me/contacts', { preHandler: [authenticate, staffOnly] }, async (req, reply) =>
    reply.send({ success: true, data: await listStaffContacts(req.user!.id) }))

  app.post('/admin/me/telegrams', { preHandler: stepUp, config: limited }, async (req, reply) => {
    const body = parse(z.object({ password }), req.body)
    const r = await createStaffTelegramLink(req.user!.id, body.password)
    return reply.send({ success: true, data: { deepLink: r.deepLink, expiresAt: r.expiresAt.toISOString() } })
  })

  app.delete('/admin/me/telegrams/:id', { preHandler: stepUp, config: limited }, async (req, reply) => {
    await removeStaffTelegram(req.user!.id, (req.params as { id: string }).id)
    await auditSelf(req.user!.id, 'STAFF_TELEGRAM_REMOVED', {}, req.ip)
    return reply.send({ success: true })
  })

  app.post('/admin/me/alert-emails', { preHandler: stepUp, config: limited }, async (req, reply) => {
    const body = parse(z.object({ password, email }), req.body)
    await startStaffAlertEmail(req.user!.id, body.password, body.email)
    return reply.send({ success: true })
  })

  app.post('/admin/me/alert-emails/confirm', { preHandler: stepUp, config: limited }, async (req, reply) => {
    const body = parse(z.object({ email, code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body)
    await confirmStaffAlertEmail(req.user!.id, body.email, body.code)
    await auditSelf(req.user!.id, 'STAFF_ALERT_EMAIL_ADDED', {}, req.ip)
    return reply.send({ success: true, data: await listStaffContacts(req.user!.id) })
  })

  app.delete('/admin/me/alert-emails/:id', { preHandler: stepUp, config: limited }, async (req, reply) => {
    await removeStaffAlertEmail(req.user!.id, (req.params as { id: string }).id)
    await auditSelf(req.user!.id, 'STAFF_ALERT_EMAIL_REMOVED', {}, req.ip)
    return reply.send({ success: true })
  })
}
