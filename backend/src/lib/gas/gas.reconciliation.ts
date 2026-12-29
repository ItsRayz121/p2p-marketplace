/**
 * Reconciliation engine — compares DB order records against on-chain truth.
 *
 * Detects:
 *   - delivery_tx_not_found   : delivered in DB but tx hash missing or not confirmed on-chain
 *   - amount_mismatch         : on-chain tx value ≠ order's gasAmountNative
 *   - payment_not_on_chain    : payment_detected in DB but payment tx not found
 *   - stuck_sending           : order in `sending` state for > 30 min
 *   - payment_reused          : one payment tx on more than one order
 */

import { createHash } from 'node:crypto'
import type { GasChain } from './gas.chains'
import { parseEther } from 'viem'
import { db } from '../prisma'
import { logger } from '../logger'
import { createAdminNotif } from '../../services/adminNotification.service'
import { checkTxConfirmed } from './gas.confirmation'
import { assessPriorAttempt, handBackLandedDelivery } from './gas.attemptSafety'
import type { GasChainId } from './gas.chains'
import { fromDbChain } from './gas.chains'
import { getTransactionByHash } from '../evmRpc'
import { getRpcUrl } from '../../services/chainRegistry.service'

const STUCK_SENDING_MIN = 30 // minutes before a `sending` order is flagged

// Delivery-chain (GasChain enum) → chain slug accepted by getRpcUrl. Only EVM
// chains we hold an RPC URL for support on-chain amount/payment verification.
const GAS_CHAIN_TO_SLUG: Partial<Record<GasChain, string>> = {
  ETH: 'ethereum', BSC: 'bsc', MATIC: 'polygon', ARB: 'arbitrum', OP: 'optimism', BASE: 'base',
}

// Payment-network label → chain slug for verifying the inbound payment tx exists.
const PAYMENT_NETWORK_TO_SLUG: Record<string, string> = {
  BEP20: 'bsc', ERC20: 'ethereum',
}

/**
 * A9: compare the on-chain delivered native value to the order's gasAmountNative
 * (EVM only). Catches ledger drift where we recorded a delivery but sent the
 * wrong amount. 1% tolerance absorbs gas-rounding. Best-effort: RPC errors skip.
 */
async function checkDeliveryAmount(
  order: { id: string; orderRef: string; deliveryTxHash: string | null; gasAmountNative: unknown; gasTokenConfigId?: string | null },
  dbChain: GasChain,
  discrepancies: Array<{ orderId?: string; type: string; description: string }>,
): Promise<void> {
  if (!order.deliveryTxHash) return
  // Token orders (USDT/USDC…) move value inside calldata: the tx's native `value` is legitimately 0,
  // so comparing it with gasAmountNative raised a false "delivered 0 wei" alert.
  if (order.gasTokenConfigId) return
  const slug = GAS_CHAIN_TO_SLUG[dbChain]
  if (!slug) return
  const rpcUrl = getRpcUrl(slug)
  if (!rpcUrl) return
  try {
    const tx = await getTransactionByHash(rpcUrl, slug, order.deliveryTxHash)
    if (!tx) return // existence handled by the confirmation check
    const expectedWei = parseEther(String(order.gasAmountNative))
    const actualWei = tx.value
    const diff = actualWei > expectedWei ? actualWei - expectedWei : expectedWei - actualWei
    const tolerance = expectedWei / 100n // 1%
    if (diff > tolerance) {
      discrepancies.push({
        orderId: order.id,
        type: 'amount_mismatch',
        description: `Order ${order.orderRef} delivered ${actualWei} wei on-chain but expected ~${expectedWei} wei (gasAmountNative=${String(order.gasAmountNative)})`,
      })
    }
  } catch {
    // RPC error — skip silently; confirmation check covers missing/unconfirmed txs.
  }
}

// ── Main entry ────────────────────────────────────────────────────────────────

/** One payment must pay for one order. Text compares 0xAB and 0xab as different, so look in lower case. */
async function detectReusedPaymentHash(): Promise<Array<{ orderId?: string; type: string; description: string }>> {
  const rows = await db.$queryRaw<Array<{ hash: string; refs: string[]; first_id: string }>>`
    SELECT lower("paymentTxHash") AS hash, array_agg("orderRef" ORDER BY "createdAt") AS refs, min(id) AS first_id
    FROM "GasFeeOrder"
    WHERE "paymentTxHash" ~* '^(0x)?[0-9a-f]{64}$' AND status::text NOT IN ('expired', 'cancelled')
    GROUP BY 1 HAVING count(*) > 1 LIMIT 50`
  return rows.map((r) => ({ orderId: r.first_id, type: 'payment_reused', description: `One payment (${r.hash}) is on ${r.refs.length} orders: ${r.refs.join(', ')}`.slice(0, 1000) }))
}

interface Found { orderId?: string; type: string; description: string }

/**
 * Drops what an admin already looked at and resolved, so it neither shows up nor alerts again. The description
 * names the orders and how many there are, so one more order on the same payment is a new problem.
 */
export async function withoutResolved<T extends Found>(found: T[]): Promise<T[]> {
  if (found.length === 0) return found
  const key = (d: { type: string; description: string }) => `${d.type}\n${d.description}`
  const resolved = await db.gasReconciliationDiscrepancy.findMany({
    where: { resolvedAt: { not: null }, description: { in: found.map((d) => d.description) } },
    select: { type: true, description: true },
  })
  const done = new Set(resolved.map(key))
  return found.filter((d) => !done.has(key(d)))
}

const PROBLEM_TEXT: Record<string, string> = {
  payment_reused: 'One payment used for several orders',
  delivery_tx_not_found: 'Marked delivered, but the transfer was not found',
  amount_mismatch: 'Wrong amount delivered',
  payment_not_on_chain: 'Payment not found on the blockchain',
  stuck_sending: 'Stuck while sending',
}
const REFS_SHOWN = 3

/** The Telegram text: what is wrong and how recent, without the raw hashes. Order refs carry their date (GF-20261213-…). */
export function reconciliationAlertText(found: Found[]): { title: string; body: string } {
  const blocks = [...new Set(found.map((d) => d.type))].map((type) => {
    const items = found.filter((d) => d.type === type)
    const refs = [...new Set(items.flatMap((d) => d.description.match(/GF-\d{8}-\w+/g) ?? []))].sort().reverse()
    const day = refs[0]?.slice(3, 11)
    const lines = [`${PROBLEM_TEXT[type] ?? type}: ${items.length}`]
    if (refs.length > 0) lines.push(`Newest orders: ${refs.slice(0, REFS_SHOWN).join(', ')}${refs.length > REFS_SHOWN ? ` and ${refs.length - REFS_SHOWN} more` : ''}`)
    if (day) lines.push(`Last one opened: ${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`)
    return lines.join('\n')
  })
  return {
    title: `Gas check: ${found.length} ${found.length === 1 ? 'problem' : 'problems'} to review`,
    body: `${blocks.join('\n\n')}\n\nOpen it, check the orders and press Resolve. Resolved problems do not alert again.`,
  }
}

export async function runReconciliation(chain?: GasChain) {
  const run = await db.gasReconciliationRun.create({
    data: { chain: chain ?? null, status: 'running' },
  })

  try {
    let totalOrders = 0
    let ordersChecked = 0
    const found: Found[] = []

    const chains: GasChain[] = chain
      ? [chain]
      : ['TRON', 'BSC', 'ETH', 'BASE', 'ARB', 'OP', 'MATIC', 'AVAX', 'APT', 'SOL', 'TON', 'SUI']

    for (const c of chains) {
      const chainId = fromDbChain(c)
      const result = await reconcileChain(chainId, c)
      totalOrders   += result.totalOrders
      ordersChecked += result.ordersChecked
      found.push(...result.discrepancies)
    }

    // Detect stuck `sending` orders (cross-chain)
    const stuckResult = await detectStuckSending(chain)
    found.push(...stuckResult)

    // Self-heal: orders parked as failed/awaiting_refund whose broadcast actually landed
    await adoptLandedDeliveries(chain)

    // A9: detect payments recorded in DB that aren't actually on-chain (EVM payment networks)
    const paymentResult = await detectPaymentNotOnChain()
    found.push(...paymentResult)

    found.push(...await detectReusedPaymentHash())
    const discrepancies = await withoutResolved(found)

    // Write discrepancy rows
    if (discrepancies.length > 0) {
      await db.gasReconciliationDiscrepancy.createMany({
        data: discrepancies.map((d) => ({
          runId:       run.id,
          orderId:     d.orderId ?? null,
          type:        d.type,
          description: d.description,
        })),
      })
    }

    const updated = await db.gasReconciliationRun.update({
      where: { id: run.id },
      data: {
        totalOrders,
        ordersChecked,
        discrepancyCount: discrepancies.length,
        status: 'complete',
      },
    })

    logger.info(
      { runId: run.id, totalOrders, ordersChecked, discrepancyCount: discrepancies.length },
      'Reconciliation run complete',
    )

    if (discrepancies.length > 0) {
      void createAdminNotif({
        category: 'GAS',
        ...reconciliationAlertText(discrepancies),
        href: `/admin/gas/reconciliation/${run.id}`,
        telegram: true,
        // The same unresolved orders come up every day. A new one makes a new key and alerts again.
        repeatKey: `gas-recon:${createHash('sha256').update(discrepancies.map((d) => `${d.type}:${d.orderId ?? d.description}`).sort().join('|')).digest('hex').slice(0, 24)}`,
      })
    }

    return updated
  } catch (err) {
    await db.gasReconciliationRun.update({
      where: { id: run.id },
      data: { status: 'failed', notes: err instanceof Error ? err.message : String(err) },
    })
    logger.error({ err, runId: run.id }, 'Reconciliation run failed')
    throw err
  }
}

// ── Per-chain reconciliation ───────────────────────────────────────────────────

async function reconcileChain(chainId: GasChainId, dbChain: GasChain) {
  const discrepancies: Array<{ orderId?: string; type: string; description: string }> = []

  // Orders delivered in the last 7 days — far enough back to catch stragglers
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  const orders = await db.gasFeeOrder.findMany({
    where: {
      chain: dbChain,
      status: { in: ['delivered'] },
      deliveredAt: { gte: since },
    },
    select: {
      id: true,
      orderRef: true,
      deliveryTxHash: true,
      gasAmountNative: true,
      gasTokenConfigId: true,
      deliveryConfirmed: true,
    },
    take: 500, // cap per-chain to avoid long-running runs
  })

  const totalOrders = orders.length
  let ordersChecked = 0

  for (const order of orders) {
    try {
      if (!order.deliveryTxHash) {
        discrepancies.push({
          orderId: order.id,
          type: 'delivery_tx_not_found',
          description: `Order ${order.orderRef} is 'delivered' but has no deliveryTxHash`,
        })
        ordersChecked++
        continue
      }

      // A9: verify the on-chain delivered amount matches gasAmountNative (EVM).
      // Runs for confirmed and unconfirmed orders alike — drift can exist on both.
      await checkDeliveryAmount(order, dbChain, discrepancies)

      // Skip the confirmation RPC for orders already marked confirmed.
      if (order.deliveryConfirmed) {
        ordersChecked++
        continue
      }

      // Check on-chain confirmation (best-effort; skip chains that don't support it)
      let confirmed = false
      try {
        confirmed = await checkTxConfirmed(chainId, order.deliveryTxHash)
      } catch {
        // Chain doesn't support confirmation check (SOL/TON/SUI stubs) — skip
        ordersChecked++
        continue
      }

      if (confirmed) {
        // Heal: the delivery IS final on-chain but deliveryConfirmed was never set
        // (the confirmation job exhausted its retries, or — before the Aptos fix —
        // the chain had no confirmation handler at all). Flip the flag so the order
        // stops showing "Confirmed On-Chain: Pending" despite a confirmed delivery.
        await db.gasFeeOrder.update({ where: { id: order.id }, data: { deliveryConfirmed: true } })
      } else {
        discrepancies.push({
          orderId: order.id,
          type: 'delivery_tx_not_found',
          description: `Order ${order.orderRef} delivery tx ${order.deliveryTxHash} not confirmed on-chain`,
        })
      }

      ordersChecked++
    } catch (err) {
      logger.warn({ err, orderId: order.id }, 'Reconciliation: error checking order')
    }
  }

  return { totalOrders, ordersChecked, discrepancies }
}

// ── Detect stuck `sending` orders ─────────────────────────────────────────────

async function detectStuckSending(chain?: GasChain) {
  const cutoff = new Date(Date.now() - STUCK_SENDING_MIN * 60 * 1000)

  const stuck = await db.gasFeeOrder.findMany({
    where: {
      status: 'sending',
      updatedAt: { lt: cutoff },
      ...(chain ? { chain } : {}),
    },
    select: { id: true, orderRef: true, chain: true, updatedAt: true, unconfirmedDeliveryTxHash: true },
    take: 50,
  })

  // Self-heal: a broadcast parked in `sending` whose verifier job was lost (worker crash
  // between broadcast and settle) is handed back to the verifier. It is older than the
  // give-up window, so it resolves straight to confirmed (late landing) or failed.
  const { queues } = await import('../../queues/definitions')
  for (const o of stuck) {
    if (!o.unconfirmedDeliveryTxHash) continue
    await queues.gasFee
      .add(
        'verify-delivery',
        { orderId: o.id, txHash: o.unconfirmedDeliveryTxHash, startedAt: o.updatedAt.getTime() },
        { jobId: `gas-verify-recover-${o.id}-${Math.floor(Date.now() / 3_600_000)}`, attempts: 1 },
      )
      .catch((err) => logger.warn({ err, orderId: o.id }, 'Reconciliation: could not re-enqueue delivery verification'))
  }

  return stuck.map((o) => ({
    orderId: o.id,
    type: 'stuck_sending',
    description: `Order ${o.orderRef} (${o.chain}) has been in 'sending' state since ${o.updatedAt.toISOString()}`,
  }))
}

// ── Adopt deliveries that landed after the order was parked for manual review ──
// Read-only proof (assessPriorAttempt) + hand-back to the delivery verifier. Never sends or refunds.
async function adoptLandedDeliveries(chain?: GasChain): Promise<void> {
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
  const orders = await db.gasFeeOrder.findMany({
    where: {
      status: { in: ['failed', 'awaiting_refund'] },
      deliveryTxHash: null,
      unconfirmedDeliveryTxHash: { not: null },
      updatedAt: { gte: since },
      ...(chain ? { chain } : {}),
    },
    select: { id: true, orderRef: true, chain: true, unconfirmedDeliveryTxHash: true, deliveryNonce: true, deliveryAttemptAt: true, fromHotWallet: true },
    take: 100,
  })
  for (const o of orders) {
    try {
      const prior = await assessPriorAttempt(o)
      if (prior.verdict === 'landed' && prior.txHash && (await handBackLandedDelivery(o.id, prior.txHash))) {
        logger.warn({ orderId: o.id, txHash: prior.txHash }, 'Reconciliation: parked order had actually landed on-chain — adopted as delivered')
      }
    } catch (err) {
      logger.warn({ err, orderId: o.id }, 'Reconciliation: could not assess parked delivery')
    }
  }
}

// ── Detect payments recorded in DB but missing on-chain (A9) ──────────────────
// Orders we advanced past payment_pending must have a real inbound payment tx.
// Verifies the payment tx exists on its payment network (EVM only — BEP20/ERC20).
async function detectPaymentNotOnChain() {
  const discrepancies: Array<{ orderId?: string; type: string; description: string }> = []
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

  const orders = await db.gasFeeOrder.findMany({
    where: {
      status: { in: ['payment_detected', 'sending', 'delivered'] },
      paymentTxHash: { not: null },
      paymentNetwork: { in: Object.keys(PAYMENT_NETWORK_TO_SLUG) },
      createdAt: { gte: since },
    },
    select: { id: true, orderRef: true, paymentTxHash: true, paymentNetwork: true },
    take: 500,
  })

  for (const order of orders) {
    const slug = order.paymentNetwork ? PAYMENT_NETWORK_TO_SLUG[order.paymentNetwork] : undefined
    if (!slug || !order.paymentTxHash) continue
    const rpcUrl = getRpcUrl(slug)
    if (!rpcUrl) continue
    try {
      const tx = await getTransactionByHash(rpcUrl, slug, order.paymentTxHash)
      if (!tx) {
        discrepancies.push({
          orderId: order.id,
          type: 'payment_not_on_chain',
          description: `Order ${order.orderRef} has paymentTxHash ${order.paymentTxHash} on ${order.paymentNetwork} but the tx was not found on-chain`,
        })
      }
    } catch {
      // RPC error — skip; a transient failure shouldn't raise a false discrepancy.
    }
  }

  return discrepancies
}

// ── Admin helpers ─────────────────────────────────────────────────────────────

export async function listReconciliationRuns(page = 1, limit = 20) {
  const skip = (page - 1) * limit
  const [runs, total] = await Promise.all([
    db.gasReconciliationRun.findMany({
      orderBy: { ranAt: 'desc' },
      skip,
      take: limit,
      include: { _count: { select: { discrepancies: true } } },
    }),
    db.gasReconciliationRun.count(),
  ])
  return { runs, total, page, limit }
}

export async function getReconciliationRun(id: string) {
  return db.gasReconciliationRun.findUnique({
    where: { id },
    include: { discrepancies: { orderBy: { createdAt: 'asc' } } },
  })
}

export async function resolveDiscrepancy(
  id: string,
  adminId: string,
  adminNote?: string,
) {
  if (!adminNote?.trim()) throw new Error('adminNote is required when resolving a discrepancy')
  const existing = await db.gasReconciliationDiscrepancy.findUnique({ where: { id }, select: { resolvedAt: true } })
  if (!existing) throw new Error('Discrepancy not found')
  if (existing.resolvedAt) throw new Error('Discrepancy is already resolved')
  return db.gasReconciliationDiscrepancy.update({
    where: { id },
    data: { resolvedAt: new Date(), resolvedBy: adminId, adminNote },
  })
}
