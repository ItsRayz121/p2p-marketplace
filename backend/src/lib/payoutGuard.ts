/**
 * Automatic stop for money leaving the platform.
 *
 * Every gas delivery and every user withdrawal is compared with the others of the last hour. When they
 * look like one group acting together, ALL automatic payouts stop (gas, refunds, withdrawals) and no
 * new gas order or withdrawal is accepted until a super admin resumes. It uses the same switch as the
 * "Emergency Pause" button on Admin > Gas. Payouts an admin sends by hand still work.
 *
 * The limits are PlatformConfig numbers, so they can change without a deploy. 0 turns a rule off.
 */
import type { FastifyRequest } from 'fastify'
import type { GasFeeOrder } from '@prisma/client'
import { db } from './prisma'
import { AppError } from './errors'
import { logger } from './logger'
import { normalizeAddress } from './gas/gas.paymentGuards'
import { assertAddressAllowed, getBlockedAddresses, onBlockedAddressUsed } from './blockedAddresses'
import { getNumberConfig } from '../services/platformFlags.service'
import { createAdminNotif } from '../services/adminNotification.service'

export const PAUSE_KEY = 'gas_global_pause'
export const PAUSE_REASON_KEY = 'gas_global_pause_reason'
/** Payouts made before the last resume were already reviewed, so they no longer count. */
export const RESUMED_AT_KEY = 'payout_guard_resumed_at'
/** How often a refund that is held by the pause looks again. */
export const HELD_RECHECK_MS = 5 * 60_000

const WINDOW_MS = 60 * 60_000
/** After a resume, held orders get this long to be delivered before the expiry sweep refunds them. */
const RESUME_GRACE_MS = 60 * 60_000

export interface GasPayout { buyer: string; address: string; chain: string; amount: string; usd: number; freeCode: boolean }
export interface GasLimits { sameAddress: number; sameAmountBuyers: number; hourlyUsd: number }

/** Pure rule check. `all` is the last hour's gas payouts including the one about to be sent (last). */
export function findGasPattern(all: GasPayout[], limits: GasLimits): string | null {
  const next = all[all.length - 1]
  if (!next) return null

  const toAddress = all.filter((p) => p.address === next.address)
  const buyers = new Set(toAddress.map((p) => p.buyer)).size
  if (limits.sameAddress > 0) {
    if (toAddress.length >= limits.sameAddress) return `${toAddress.length} gas orders to one address (${next.address}) within an hour`
    if (buyers > 1 && toAddress.length >= Math.min(3, limits.sameAddress)) return `${buyers} different buyers sending gas to one address (${next.address}) within an hour`
  }

  // A free-gas code gives everyone the same amount on purpose, and has its own redemption limit.
  if (limits.sameAmountBuyers > 0 && !next.freeCode) {
    const same = new Set(all.filter((p) => !p.freeCode && p.chain === next.chain && p.amount === next.amount).map((p) => p.buyer)).size
    if (same >= limits.sameAmountBuyers) return `${same} buyers ordering exactly ${next.amount} ${next.chain} within an hour`
  }

  const usd = all.reduce((sum, p) => sum + p.usd, 0)
  if (limits.hourlyUsd > 0 && usd > limits.hourlyUsd) return `$${usd.toFixed(2)} of gas in one hour, above the $${limits.hourlyUsd} limit`
  return null
}

/** Pure rule check over the last hour's withdrawal requests. The amounts do not matter, only how many people. */
export function findWithdrawalPattern(rows: Array<{ userId: string; address: string }>, maxAccounts: number): string | null {
  const byAddress = new Map<string, Set<string>>()
  for (const r of rows) byAddress.set(r.address, (byAddress.get(r.address) ?? new Set()).add(r.userId))
  for (const [address, users] of byAddress) {
    if (users.size > 1) return `${users.size} accounts withdrawing to one address (${address}) within an hour`
  }
  const accounts = new Set(rows.map((r) => r.userId)).size
  if (maxAccounts > 0 && accounts >= maxAccounts) return `${accounts} accounts asking to withdraw within an hour`
  return null
}

export async function isPayoutsPaused(): Promise<boolean> {
  return (await db.platformConfig.findUnique({ where: { key: PAUSE_KEY } }))?.value === '1'
}

export async function assertPayoutsOpen(what: 'Withdrawals' | 'Gas orders'): Promise<void> {
  if (await isPayoutsPaused()) {
    throw new AppError('PAYOUTS_PAUSED', `${what} are paused for a security check. Your money is safe. Please try again later.`, 503)
  }
}

/** Route preHandler for creating a gas order: never take a payment we would not deliver. */
export async function gasOrderGate(req: FastifyRequest): Promise<void> {
  await assertPayoutsOpen('Gas orders')
  const userId = req.user?.id ?? null
  await assertAddressAllowed((req.body as { toAddress?: unknown } | undefined)?.toAddress, userId, 'A gas order')
}

async function setConfig(key: string, value: string): Promise<void> {
  await db.platformConfig.upsert({ where: { key }, create: { key, value }, update: { value } })
}

async function pauseBecause(pattern: string): Promise<void> {
  if (await isPayoutsPaused()) return
  await setConfig(PAUSE_REASON_KEY, `Automatic: ${pattern}`)
  await setConfig(PAUSE_KEY, '1')
  logger.error({ pattern }, 'payoutGuard: coordinated payouts suspected, all payouts paused')
  await createAdminNotif({
    category: 'GAS',
    title: 'All payouts paused: possible coordinated attack',
    body: `Seen: ${pattern}.\n\nGas deliveries, refunds and withdrawals are stopped, and new ones are refused. Check the accounts in Scammer List > Linked accounts and cancel any bad orders first. Then use Resume on the Gas page.`,
    href: '/admin/scammer-list',
    metadata: { pattern },
    telegram: true,
    email: true,
  })
}

async function windowStart(): Promise<Date> {
  const resumedAt = Number((await db.platformConfig.findUnique({ where: { key: RESUMED_AT_KEY } }))?.value ?? 0)
  return new Date(Math.max(Date.now() - WINDOW_MS, Number.isFinite(resumedAt) ? resumedAt : 0))
}

const ADMIN_ISSUED = 'admin' // ipAddress of free grants and giveaways, which an admin releases with 2FA

type PayoutFields = Pick<GasFeeOrder, 'id' | 'userId' | 'merchantApiKeyId' | 'ipAddress' | 'toAddress' | 'chain' | 'gasAmountNative' | 'gasAmountUSD' | 'gasFreeCodeId'>
const toPayout = (o: PayoutFields): GasPayout => ({
  buyer: o.userId ?? o.merchantApiKeyId ?? o.ipAddress ?? o.id,
  address: normalizeAddress(o.toAddress),
  chain: o.chain,
  amount: String(Number(o.gasAmountNative)),
  usd: Number(o.gasAmountUSD),
  freeCode: !!o.gasFreeCodeId,
})

/**
 * Last check before the worker sends gas. False means do not send: the order stays paid and waiting,
 * or, for a blocked address, fails for an admin to look at. A database error throws, so nothing is sent.
 */
export async function mayDeliverGas(orderId: string): Promise<boolean> {
  if (await isPayoutsPaused()) return false
  const order = await db.gasFeeOrder.findUnique({ where: { id: orderId } })
  if (!order) return true // the worker reports a missing order itself

  if ((await getBlockedAddresses()).has(normalizeAddress(order.toAddress))) {
    const stopped = await db.gasFeeOrder.updateMany({
      where: { id: orderId, status: 'payment_detected' },
      data: { status: 'failed', failureReason: 'blocked_address: this delivery address is on the blocked list, nothing was sent' },
    })
    if (stopped.count > 0) await onBlockedAddressUsed(order.toAddress, order.userId, `Gas order ${order.orderRef}`)
    return false
  }
  if (order.ipAddress === ADMIN_ISSUED) return true

  const since = await windowStart()
  const [recent, sameAddress, sameAmountBuyers, hourlyUsd] = await Promise.all([
    db.gasFeeOrder.findMany({
      where: {
        id: { not: orderId },
        deliveryMode: null,
        OR: [{ deliveredAt: { gte: since } }, { deliveryAttemptAt: { gte: since } }, { status: 'sending', updatedAt: { gte: since } }],
      },
      select: { id: true, userId: true, merchantApiKeyId: true, ipAddress: true, toAddress: true, chain: true, gasAmountNative: true, gasAmountUSD: true, gasFreeCodeId: true },
      take: 1000,
    }),
    getNumberConfig('payout_guard_same_address', 4),
    getNumberConfig('payout_guard_same_amount_buyers', 5),
    getNumberConfig('payout_guard_hourly_usd', 100),
  ])
  const all = [...recent.filter((o) => o.ipAddress !== ADMIN_ISSUED), order].map(toPayout)
  const pattern = findGasPattern(all, { sameAddress, sameAmountBuyers, hourlyUsd })
  if (!pattern) return true
  await pauseBecause(pattern)
  return false
}

/** Run after each withdrawal request is saved. False means stop: a pattern was found, or it could not be checked. */
export async function checkWithdrawalPattern(): Promise<boolean> {
  try {
    const [rows, maxAccounts] = await Promise.all([
      db.withdrawal.findMany({
        where: { createdAt: { gte: await windowStart() }, status: { notIn: ['email_pending', 'cancelled', 'rejected'] } },
        select: { userId: true, toAddress: true },
        take: 1000,
      }),
      getNumberConfig('payout_guard_withdrawal_accounts', 3),
    ])
    const pattern = findWithdrawalPattern(rows.map((r) => ({ userId: r.userId, address: normalizeAddress(r.toAddress) })), maxAccounts)
    if (!pattern) return true
    await pauseBecause(pattern)
    return false
  } catch (err) {
    logger.error({ err }, 'payoutGuard: withdrawal check failed')
    return false
  }
}

export function countHeldOrders(): Promise<number> {
  return db.gasFeeOrder.count({ where: { status: 'payment_detected' } })
}

/** Turn payouts back on and queue the paid orders that were waiting. Held refunds pick themselves up. */
export async function resumePayouts(): Promise<number> {
  const { queues } = await import('../queues/definitions')
  const held = await db.gasFeeOrder.findMany({ where: { status: 'payment_detected' }, select: { id: true } })
  // Before the switch flips: otherwise the expiry sweep could refund an order we are about to deliver.
  await db.gasFeeOrder.updateMany({ where: { status: 'payment_detected' }, data: { expiresAt: new Date(Date.now() + RESUME_GRACE_MS) } })
  await setConfig(RESUMED_AT_KEY, String(Date.now()))
  await setConfig(PAUSE_KEY, '0')
  await db.platformConfig.deleteMany({ where: { key: PAUSE_REASON_KEY } })
  for (const o of held) await queues.gasFee.add('deliver', { orderId: o.id }, { priority: 1 })
  return held.length
}
