import { db } from '../lib/prisma'
import { redis } from '../lib/redis'
import { sseEmit } from '../lib/sse'
import { logger } from '../lib/logger'
import { PAID_FAILED_WHERE } from '../lib/gas/gas.orderStates'
import { createAdminNotif } from './adminNotification.service'

/**
 * "Need urgent help" in the support chat: alerts staff at once, then every 2 minutes until one of them opens
 * the chat, 5 alerts at most. State lives in Redis only: it is worthless after half an hour.
 */
export const URGENT_COOLDOWN_SECONDS = 30 * 60
export const URGENT_MAX_ALERTS = 5
/** The sweep runs every minute, so a little under 2 minutes lands on every second run. */
const REMIND_AFTER_MS = 110_000
const ACTIVE_KEY = 'support:urgent:active'
const statusKey = (userId: string) => `support:urgent:status:${userId}`

interface ActiveRequest { userId: string; name: string; reason: string; sent: number; startedAt: number; lastAt: number }
export interface UrgentState {
  /** What the person needs help with ("trade RC-1"), or null when the button should not be offered. */
  reason: string | null
  status: 'alerted' | 'seen' | null
}

/** Only something with money in it can wake an admin. An unpaid gas order does not count: anyone can open those freely. */
export async function urgentReason(userId: string): Promise<string | null> {
  const mine = { OR: [{ buyerId: userId }, { sellerId: userId }] }
  const orderBy = { createdAt: 'desc' } as const
  const [trade, ctm, gas] = await Promise.all([
    db.trade.findFirst({
      where: { ...mine, status: { in: ['payment_pending', 'payment_uploaded', 'payment_confirmed', 'crypto_sent', 'disputed'] } },
      orderBy, select: { orderRef: true, status: true },
    }),
    db.ctmTrade.findFirst({
      where: { ...mine, status: { in: ['awaiting_payment', 'payment_uploaded', 'payment_confirmed', 'seller_transferring', 'proof_submitted', 'buyer_confirming', 'disputed'] } },
      orderBy, select: { displayRef: true, tradeRef: true, status: true },
    }),
    db.gasFeeOrder.findFirst({
      where: {
        userId,
        createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) },
        OR: [{ status: { in: ['payment_uploaded', 'payment_verified', 'payment_detected', 'sending', 'awaiting_refund', 'refund_pending'] } }, PAID_FAILED_WHERE],
      },
      orderBy, select: { orderRef: true },
    }),
  ])
  const trades = [trade && { ref: trade.orderRef, status: trade.status }, ctm && { ref: ctm.displayRef ?? ctm.tradeRef, status: ctm.status }].filter((t) => !!t)
  const disputed = trades.find((t) => t.status === 'disputed')
  if (disputed) return `disputed trade ${disputed.ref}`
  if (trades[0]) return `trade ${trades[0].ref}`
  return gas ? `gas order ${gas.orderRef}` : null
}

export async function getUrgentState(userId: string): Promise<UrgentState> {
  const status = await redis.get(statusKey(userId))
  if (status === 'alerted' || status === 'seen') return { reason: null, status }
  return { reason: await urgentReason(userId), status: null }
}

/** One request per person per half hour. False when they already have one. */
export async function claimUrgent(userId: string): Promise<boolean> {
  return (await redis.set(statusKey(userId), 'alerted', 'EX', URGENT_COOLDOWN_SECONDS, 'NX')) === 'OK'
}

export async function releaseUrgent(userId: string): Promise<void> {
  await redis.del(statusKey(userId))
}

function alertStaff(conversationId: string, r: ActiveRequest): void {
  void createAdminNotif({
    category: 'SYSTEM',
    title: 'Urgent help needed',
    body: `${r.name} needs help now with ${r.reason}.\nAlert ${r.sent} of ${URGENT_MAX_ALERTS}. Open the chat to stop the reminders.`,
    href: `/admin/support?c=${conversationId}`,
    metadata: { userId: r.userId, conversationId },
    roles: ['support_agent'],
    urgent: { reminder: r.sent > 1 },
  })
}

export async function startUrgent(p: { conversationId: string; userId: string; name: string; reason: string }, now = Date.now()): Promise<void> {
  const r: ActiveRequest = { userId: p.userId, name: p.name, reason: p.reason, sent: 1, startedAt: now, lastAt: now }
  await redis.hset(ACTIVE_KEY, p.conversationId, JSON.stringify(r))
  alertStaff(p.conversationId, r)
}

/** Called whenever staff open or answer a chat. Does nothing for a chat with no urgent request. */
export async function markUrgentSeen(conversationId: string): Promise<void> {
  try {
    const raw = await redis.hget(ACTIVE_KEY, conversationId)
    // Only the caller that removes it reports it, so two admins opening together cannot both do so.
    if (!raw || (await redis.hdel(ACTIVE_KEY, conversationId)) === 0) return
    const { userId } = JSON.parse(raw) as ActiveRequest
    // The half hour keeps running, and an expired request is not brought back. (No KEEPTTL: it needs Redis 6.)
    const left = await redis.ttl(statusKey(userId))
    if (left > 0) await redis.set(statusKey(userId), 'seen', 'EX', left)
    sseEmit(userId, { type: 'support_urgent', payload: { status: 'seen' } })
  } catch (err) {
    logger.warn({ err, conversationId }, 'Could not mark urgent help as seen') // never block the admin's chat
  }
}

/** Every minute. With nothing urgent open this is a single Redis read. */
export async function runUrgentReminders(now = Date.now()): Promise<number> {
  let reminded = 0
  for (const [conversationId, raw] of Object.entries(await redis.hgetall(ACTIVE_KEY))) {
    const r = JSON.parse(raw) as ActiveRequest
    if (now - r.startedAt >= URGENT_COOLDOWN_SECONDS * 1000) { await redis.hdel(ACTIVE_KEY, conversationId); continue }
    if (r.sent >= URGENT_MAX_ALERTS || now - r.lastAt < REMIND_AFTER_MS) continue
    // Seen since the list was read: writing it back would restart the reminders.
    if (!(await redis.hexists(ACTIVE_KEY, conversationId))) continue
    const next = { ...r, sent: r.sent + 1, lastAt: now }
    await redis.hset(ACTIVE_KEY, conversationId, JSON.stringify(next))
    alertStaff(conversationId, next)
    reminded++
  }
  return reminded
}
