// Shared gas-payment attribution + auto-delivery.
//
// This is the single source of truth for "an on-chain USDT payment arrived —
// which order does it belong to, and should we release gas?". It is called from:
//   - gasPaymentPoller.job.ts (RPC getLogs / TronGrid / Aptos indexer)
//   - webhook.routes.ts        (Moralis Streams ERC20 events)
//
// Both detection paths MUST use identical attribution logic so a payment can
// never be credited differently depending on which path saw it first. Every
// decision is written to a per-order (or per-tx, when unmatched) audit journal
// so admins can see exactly why an order did or didn't auto-release.

import { db } from '../prisma'
import { redis } from '../redis'
import { logger } from '../logger'
import { queues } from '../../queues/definitions'
import { createAdminNotif } from '../../services/adminNotification.service'
import { getNumberConfig } from '../../services/platformFlags.service'
import { appendLedgerEntry } from './gas.ledger'
import { fromDbChain, paymentNetworkSettlementChain } from './gas.chains'
import { AppError } from '../errors'
import { isPayoutsPaused } from '../payoutGuard'
import { AMOUNT_TOLERANCE, amountWithinTolerance, canonicalTxHash, getInternalSenders, getOwnWallets, isInternalSender, isPayoutWallet, latestPayableCreatedAt, normalizeAddress } from './gas.paymentGuards'
import type { GasChainId } from './gas.chains'

// Orders carry a UNIQUE paymentAmount (assigned on a 0.001 grid). An incoming
// payment within this epsilon of an order's amount is an exact, unambiguous match.
// Must be < half the 0.001 grid step so adjacent unique amounts never overlap.
export const EXACT_MATCH_EPSILON = 0.0004

// ── Per-order / per-tx audit journal (Redis-backed, no schema migration) ────────
// Stored as a capped list so the order-detail endpoint can render the full
// lifecycle: expected vs detected, match pass, rejection reason, confirmations,
// and the release attempt result.

export interface GasAuditEvent {
  ts: string
  source: 'poller' | 'webhook' | 'worker' | 'admin'
  event: string                 // e.g. 'detected', 'matched', 'rejected', 'delivery_queued'
  paymentNetwork?: string
  txHash?: string
  detectedAmount?: number
  detectedAsset?: string
  fromAddress?: string
  toAddress?: string
  expectedAmount?: number
  expectedChain?: string
  matchPass?: string            // 'tx_hash' | 'exact' | 'owner_wallet' | 'tolerant' | 'grace'
  confirmations?: number
  reason?: string               // rejection / parking reason
  detail?: string
}

function orderAuditKey(orderId: string) { return `gas:order_audit:${orderId}` }
function txAuditKey(txHash: string)     { return `gas:tx_audit:${txHash}` }

// Append an audit event. Best-effort — an audit write must never break matching.
export async function recordGasAudit(target: { orderId?: string; txHash?: string }, ev: Omit<GasAuditEvent, 'ts'>): Promise<void> {
  const entry: GasAuditEvent = { ts: new Date().toISOString(), ...ev }
  const payload = JSON.stringify(entry)
  try {
    if (target.orderId) {
      const k = orderAuditKey(target.orderId)
      await redis.lpush(k, payload)
      await redis.ltrim(k, 0, 99)
      await redis.expire(k, 60 * 60 * 24 * 60) // 60 days
    }
    if (target.txHash) {
      const k = txAuditKey(target.txHash)
      await redis.lpush(k, payload)
      await redis.ltrim(k, 0, 49)
      await redis.expire(k, 60 * 60 * 24 * 30) // 30 days
    }
  } catch {
    /* best-effort */
  }
}

// Read an order's audit journal (newest first), for the admin order-detail page.
export async function getGasAudit(orderId: string): Promise<GasAuditEvent[]> {
  try {
    const raw = await redis.lrange(orderAuditKey(orderId), 0, 99)
    return raw.map((r) => { try { return JSON.parse(r) as GasAuditEvent } catch { return null } })
      .filter((x): x is GasAuditEvent => x !== null)
  } catch {
    return []
  }
}

export interface MatchResult {
  matched: boolean
  orderId?: string
  orderRef?: string
  reason?: string   // when not matched: ambiguous_* | poller_no_match | duplicate
}

export interface MatchParams {
  paymentNetwork: string
  txHash: string
  incoming: number
  confirmations: number
  senderAddress?: string
  depositAddress: string
  graceCutoff: Date
  source: 'poller' | 'webhook'
  getBlockTimestampMs: () => Promise<number | null>
}

// Applies the 4-pass attribution and queues delivery on a confirmed match.
// Returns { matched } so callers (e.g. the webhook) can decide whether to also
// record the transfer as an external hot-wallet deposit fallback.
export async function matchAndDeliverGasPayment(p: MatchParams): Promise<MatchResult> {
  const { paymentNetwork, incoming, confirmations, senderAddress, depositAddress, graceCutoff, source } = p
  const txHash = canonicalTxHash(p.txHash)

  // Duplicate guard: skip if already attributed to an order past the verification
  // stage. We must NOT skip payment_uploaded orders whose paymentTxHash was set by
  // the user submitting proof — those are exactly what Pass 1 handles.
  const alreadyUsed = await db.gasFeeOrder.findFirst({
    where: { paymentTxHash: txHash, status: { notIn: ['payment_uploaded'] } },
  })
  if (alreadyUsed) {
    await recordGasAudit({ orderId: alreadyUsed.id, txHash }, {
      source, event: 'duplicate_skipped', paymentNetwork, txHash, detectedAmount: incoming,
      reason: 'txHash already attributed', detail: `existing order ${alreadyUsed.orderRef} status=${alreadyUsed.status}`,
    })
    return { matched: true, orderId: alreadyUsed.id, orderRef: alreadyUsed.orderRef, reason: 'duplicate' }
  }

  // Preserve the transfer for review, but group alerts by incident.
  async function hold(reason: string, message: string) {
    await parkUnattributed(txHash, incoming, paymentNetwork, depositAddress, reason)
    await recordGasAudit({ txHash }, { source, event: 'parked', paymentNetwork, txHash, detectedAmount: incoming, reason })
    void createAdminNotif({
      category: 'GAS', title: 'Gas payment held for review',
      body: `${paymentNetwork} · ${incoming.toFixed(4)} USDT. ${message} Check the payment in the flagged list before releasing gas.`,
      repeatKey: `gas-review:${paymentNetwork}:${reason}`, href: '/admin/gas/flagged',
      metadata: { reason, txHash, paymentNetwork },
    })
    return { matched: false, reason }
  }
  if (!Number.isFinite(incoming) || incoming <= 0 || !txHash) {
    return { matched: false, reason: 'invalid_transfer' }
  }
  if (!senderAddress?.trim()) return hold('missing_sender', 'The payer could not be identified.')
  const internal = await getInternalSenders().catch(() => null)
  if (!internal) return hold('sender_check_unavailable', 'The internal wallet list could not be verified.')
  if (isInternalSender(senderAddress, internal)) {
    const auto = await matchOwnerPayment(p, txHash, senderAddress)
    if (auto) return auto
    await recordGasAudit({ txHash }, {
      source, event: 'internal_transfer_skipped', paymentNetwork, txHash, detectedAmount: incoming,
      ...(senderAddress ? { fromAddress: senderAddress } : {}), toAddress: depositAddress,
      reason: 'sender is a platform or owner wallet',
    })
    logger.info({ txHash, incoming, paymentNetwork, senderAddress }, 'gas.matching: transfer from internal wallet — not a customer payment')
    // Outside the automatic limits an owner payment looks the same as a top-up, so gas waits for staff,
    // who are told instead of the order silently expiring.
    const ownerWallet = normalizeAddress(senderAddress) !== normalizeAddress(depositAddress)
      && !(await getOwnWallets()).has(normalizeAddress(senderAddress))
    if (ownerWallet && await reportOwnerWalletPayment(p, txHash)) return { matched: false, reason: 'owner_wallet_payment' }
    return { matched: false, reason: 'internal_sender' }
  }

  // A payment can't be older than the order it pays for. Orders created after this
  // transfer are excluded from every pass below.
  const blockTimestampMs = await p.getBlockTimestampMs().catch(() => null)
  if (blockTimestampMs === null || !Number.isSafeInteger(blockTimestampMs) || blockTimestampMs <= 0 || blockTimestampMs > Date.now() + 60_000) {
    // Without the time we can't rule out an old transfer being replayed against a newer
    // order, so never release gas on it. The money is parked and staff are told, not lost.
    await parkUnattributed(txHash, incoming, paymentNetwork, depositAddress, 'unknown_block_time')
    await recordGasAudit({ txHash }, { source, event: 'parked', paymentNetwork, txHash, detectedAmount: incoming, reason: 'unknown_block_time' })
    logger.warn({ txHash, incoming, paymentNetwork, source }, 'gas.matching: transfer time unknown — parked, NOT auto-delivering')
    void createAdminNotif({
      category: 'GAS',
      // The amount and hash keep each alert distinct: phones are only buzzed once per title.
      title: `Gas Payment Needs a Check — ${incoming.toFixed(2)} USDT (${txHash.slice(0, 10)})`,
      body: `A USDT payment (${incoming}) on ${paymentNetwork} arrived, but its time on the blockchain could not be read.\n\nTX: ${txHash}\n\nAuto-delivery was skipped so an old transfer can't pay for a new order. Check the transaction time and the sender, then attribute manually.`,
      href: '/admin/gas',
      telegram: true,
    })
    return { matched: false, reason: 'unknown_block_time' }
  }
  if (!Number.isSafeInteger(confirmations) || confirmations < 1) {
    return hold('unconfirmed', 'Confirmation is pending.')
  }
  const createdBefore = latestPayableCreatedAt(blockTimestampMs)
  const createdFilter = createdBefore ? { createdAt: { lte: createdBefore } } : {}

  const lo = (incoming / (1 + AMOUNT_TOLERANCE)).toFixed(4)
  const hi = (incoming / (1 - AMOUNT_TOLERANCE)).toFixed(4)

  // ── Pass 1: payment_uploaded order where the user submitted this exact tx hash ──
  const txHashUploadedOrder = await db.gasFeeOrder.findFirst({
    where: { status: 'payment_uploaded', paymentCoin: 'USDT', paymentNetwork, paymentTxHash: txHash, ...createdFilter },
  })
  // The submitted hash must also carry the order's amount: a matching hash alone used
  // to release any order size.
  if (txHashUploadedOrder && !amountWithinTolerance(incoming, Number(txHashUploadedOrder.paymentAmount))) {
    await recordGasAudit({ orderId: txHashUploadedOrder.id, txHash }, {
      source, event: 'rejected', matchPass: 'tx_hash', paymentNetwork, txHash, detectedAmount: incoming,
      expectedAmount: Number(txHashUploadedOrder.paymentAmount), reason: 'amount_mismatch',
    })
    return hold('tx_hash_amount_mismatch', 'The submitted transaction amount differs from the order.')
  }
  if (txHashUploadedOrder) {
    if (blockTimestampMs >= txHashUploadedOrder.expiresAt.getTime()) {
      return hold('late_payment', 'The transfer arrived after expiry.')
    }
    // A submitted hash is public. Require a unique best fit, just as the
    // self-service verifier does, even when the hash is already on an order.
    const delta = Math.abs(incoming - Number(txHashUploadedOrder.paymentAmount))
    const competing = await db.gasFeeOrder.findFirst({
      where: {
        id: { not: txHashUploadedOrder.id }, paymentNetwork, paymentCoin: 'USDT',
        status: { in: ['payment_pending', 'payment_uploaded', 'expired'] },
        paymentAmount: { gte: (incoming - delta).toFixed(4), lte: (incoming + delta).toFixed(4) },
        paymentTxHash: null, expiresAt: { gt: new Date(blockTimestampMs) }, ...createdFilter,
      }, select: { id: true },
    })
    if (competing) return hold('ambiguous_submitted_hash', 'Another order also fits the submitted transaction.')
    const claimed = await db.gasFeeOrder.updateMany({
      where: { id: txHashUploadedOrder.id, status: 'payment_uploaded', paymentTxHash: txHash },
      data: {
        status: 'payment_detected',
        paymentVerifiedAt: new Date(),
        verifiedAmount: incoming,
        verifiedAsset: 'USDT',
        verifiedConfirmations: confirmations,
        // Persist the payer's address when the detection path captured it (EVM/TRON).
        // Lets the admin see "Paid from" and pre-fill the refund destination without
        // a later on-chain lookup. Aptos has no sender here — resolved lazily later.
        ...(senderAddress ? { paymentSenderAddress: senderAddress } : {}),
      },
    })
    if (claimed.count > 0) {
      await recordGasAudit({ orderId: txHashUploadedOrder.id, txHash }, {
        source, event: 'matched', matchPass: 'tx_hash', paymentNetwork, txHash,
        detectedAmount: incoming, detectedAsset: 'USDT', confirmations,
        ...(senderAddress ? { fromAddress: senderAddress } : {}),
        toAddress: depositAddress, expectedAmount: Number(txHashUploadedOrder.paymentAmount), expectedChain: txHashUploadedOrder.chain,
      })
      await onPaymentDetected(txHashUploadedOrder.id, txHashUploadedOrder.orderRef, txHashUploadedOrder.chain, txHash, incoming, confirmations, paymentNetwork, senderAddress, source)
    }
    return { matched: true, orderId: txHashUploadedOrder.id, orderRef: txHashUploadedOrder.orderRef }
  }

  // ── Pass A: exact unique-amount match ─────────────────────────────────────────
  const exLo = (incoming - EXACT_MATCH_EPSILON).toFixed(4)
  const exHi = (incoming + EXACT_MATCH_EPSILON).toFixed(4)
  const exactCandidates = await db.gasFeeOrder.findMany({
    where: {
      status: { in: ['payment_pending', 'payment_uploaded'] },
      paymentNetwork, paymentCoin: 'USDT',
      paymentAmount: { gte: exLo, lte: exHi },
      paymentTxHash: null,
      expiresAt: { gt: new Date(Math.max(Date.now(), blockTimestampMs)) },
      ...createdFilter,
    },
    orderBy: { createdAt: 'asc' },
    take: 2,
  })
  if (exactCandidates.length === 1) {
    const ord = exactCandidates[0]!
    if (!amountWithinTolerance(incoming, Number(ord.paymentAmount))) return hold('amount_mismatch', 'Check the exact payment amount.')
    await claimExactOrder(p, txHash, ord, 'exact')
    return { matched: true, orderId: ord.id, orderRef: ord.orderRef }
  }
  if (exactCandidates.length > 1) return hold('ambiguous_exact_collision', 'Several orders have this exact amount.')

  // ── Pass 2: tolerant amount-based match ───────────────────────────────────────
  const candidates = await db.gasFeeOrder.findMany({
    where: {
      status: { in: ['payment_pending', 'payment_uploaded'] },
      paymentNetwork, paymentCoin: 'USDT',
      paymentAmount: { gte: lo, lte: hi },
      paymentTxHash: null,
      expiresAt: { gt: new Date(Math.max(Date.now(), blockTimestampMs)) },
      ...createdFilter,
    },
    orderBy: { createdAt: 'asc' },
    take: 2,
  })

  if (candidates.length > 1) {
    await parkUnattributed(txHash, incoming, paymentNetwork, depositAddress, 'ambiguous_multiple_matches')
    await recordGasAudit({ txHash }, { source, event: 'parked', paymentNetwork, txHash, detectedAmount: incoming, reason: 'ambiguous_multiple_matches', detail: `${candidates.length} candidates` })
    logger.warn({ txHash, incoming, paymentNetwork, candidateCount: candidates.length }, 'gas.matching: ambiguous amount match — parked, NOT auto-delivering')
    void createAdminNotif({
      category: 'GAS',
      title: 'Ambiguous Gas Fee Payment — manual review',
      body: `A USDT payment (${incoming}) on ${paymentNetwork} matched ${candidates.length} pending gas orders by amount.\n\nTX: ${txHash}\n\nAuto-delivery was skipped to avoid crediting the wrong user. Attribute manually.`,
      href: '/admin/gas',
      telegram: true,
    })
    return { matched: false, reason: 'ambiguous_multiple_matches' }
  }

  const activeOrder = candidates[0]
  if (activeOrder) {
    if (!amountWithinTolerance(incoming, Number(activeOrder.paymentAmount))) return hold('amount_mismatch', 'Check the payment amount.')
    const claimed = await db.gasFeeOrder.updateMany({
      where: { id: activeOrder.id, status: { in: ['payment_pending', 'payment_uploaded'] }, paymentTxHash: null },
      data: {
        status: 'payment_detected',
        paymentTxHash: txHash,
        paymentVerifiedAt: new Date(),
        verifiedAmount: incoming,
        verifiedAsset: 'USDT',
        verifiedConfirmations: confirmations,
        ...(senderAddress ? { paymentSenderAddress: senderAddress } : {}),
      },
    })
    if (claimed.count > 0) {
      await recordGasAudit({ orderId: activeOrder.id, txHash }, {
        source, event: 'matched', matchPass: 'tolerant', paymentNetwork, txHash,
        detectedAmount: incoming, detectedAsset: 'USDT', confirmations,
        ...(senderAddress ? { fromAddress: senderAddress } : {}),
        toAddress: depositAddress, expectedAmount: Number(activeOrder.paymentAmount), expectedChain: activeOrder.chain,
      })
      await onPaymentDetected(activeOrder.id, activeOrder.orderRef, activeOrder.chain, txHash, incoming, confirmations, paymentNetwork, senderAddress, source)
    }
    return { matched: true, orderId: activeOrder.id, orderRef: activeOrder.orderRef }
  }

  // ── Pass 3: grace match — recently-expired order where payment arrived on time ──
  const expiredOrders = await db.gasFeeOrder.findMany({
    take: 2,
    where: {
      status: 'expired',
      paymentNetwork, paymentCoin: 'USDT',
      paymentAmount: { gte: lo, lte: hi },
      expiresAt: { gte: graceCutoff, gt: new Date(blockTimestampMs) },
      paymentTxHash: null,
      ...createdFilter,
    },
    orderBy: { createdAt: 'asc' },
  })

  if (expiredOrders.length > 1) return hold('ambiguous_grace', 'Several expired orders fit the payment.')
  const expiredOrder = expiredOrders[0]
  if (expiredOrder) {
    if (!amountWithinTolerance(incoming, Number(expiredOrder.paymentAmount))) return hold('amount_mismatch', 'Check the payment amount.')
    const paidBeforeExpiry = blockTimestampMs < expiredOrder.expiresAt.getTime()

    if (paidBeforeExpiry) {
      const claimed = await db.gasFeeOrder.updateMany({
        where: { id: expiredOrder.id, status: 'expired', paymentTxHash: null },
        data: {
          status: 'payment_detected',
          paymentTxHash: txHash,
          paymentVerifiedAt: new Date(),
          verifiedAmount: incoming,
          verifiedAsset: 'USDT',
          verifiedConfirmations: confirmations,
          ...(senderAddress ? { paymentSenderAddress: senderAddress } : {}),
        },
      })
      if (claimed.count > 0) {
        await recordGasAudit({ orderId: expiredOrder.id, txHash }, {
          source, event: 'matched', matchPass: 'grace', paymentNetwork, txHash,
          detectedAmount: incoming, detectedAsset: 'USDT', confirmations,
          ...(senderAddress ? { fromAddress: senderAddress } : {}),
          toAddress: depositAddress, expectedAmount: Number(expiredOrder.paymentAmount), expectedChain: expiredOrder.chain,
          detail: 'resurrected expired order — payment was on time',
        })
        await onPaymentDetected(expiredOrder.id, expiredOrder.orderRef, expiredOrder.chain, txHash, incoming, confirmations, paymentNetwork, senderAddress, source)
        void createAdminNotif({
          category: 'GAS',
          title: `Gas Order Resurrected — Late Payment Detection`,
          body: `Order ref: ${expiredOrder.orderRef}\nOrder ID: ${expiredOrder.id}\nNetwork: ${paymentNetwork}\nAmount: ${incoming} USDT\nTx Hash: ${txHash}\n\nPayment was on-chain before expiry but the webhook never fired. ${source} detected, attributed, and queued delivery automatically.`,
          href: `/admin/gas/orders/${expiredOrder.orderRef}`,
          telegram: true,
        })
      }
      return { matched: true, orderId: expiredOrder.id, orderRef: expiredOrder.orderRef }
    }
  }

  // ── No match — record as unattributed for admin review ────────────────────────
  await parkUnattributed(txHash, incoming, paymentNetwork, depositAddress, 'no_match')
  await recordGasAudit({ txHash }, { source, event: 'unattributed', paymentNetwork, txHash, detectedAmount: incoming, confirmations, reason: 'no_matching_order' })
  logger.warn({ txHash, incoming, paymentNetwork }, 'gas.matching: unattributed transfer — no matching order')
  void createAdminNotif({
    category: 'GAS',
    title: `Unattributed Deposit — ${incoming.toFixed(2)} USDT (${paymentNetwork})`,
    body: `Received ${incoming.toFixed(4)} USDT but no matching order found. Needs manual attribution. Tx: ${txHash.slice(0, 12)}…`,
    href: '/admin/gas/flagged',
    metadata: { txHash, amount: incoming.toFixed(4), network: paymentNetwork },
    email: true,
  })
  return { matched: false, reason: 'no_match' }
}

/** Claims an order whose unique amount this transfer paid, and queues its gas. False when it was taken meanwhile. */
async function claimExactOrder(
  p: MatchParams, txHash: string, ord: { id: string; orderRef: string; chain: string; paymentAmount: unknown }, matchPass: 'exact' | 'owner_wallet',
): Promise<boolean> {
  const { paymentNetwork, incoming, confirmations, senderAddress, depositAddress, source } = p
  const claimed = await db.gasFeeOrder.updateMany({
    where: { id: ord.id, status: { in: ['payment_pending', 'payment_uploaded'] }, paymentTxHash: null },
    data: {
      status: 'payment_detected',
      paymentTxHash: txHash,
      paymentVerifiedAt: new Date(),
      verifiedAmount: incoming,
      verifiedAsset: 'USDT',
      verifiedConfirmations: confirmations,
      ...(senderAddress ? { paymentSenderAddress: senderAddress } : {}),
    },
  })
  if (claimed.count === 0) return false
  await recordGasAudit({ orderId: ord.id, txHash }, {
    source, event: 'matched', matchPass, paymentNetwork, txHash,
    detectedAmount: incoming, detectedAsset: 'USDT', confirmations,
    ...(senderAddress ? { fromAddress: senderAddress } : {}),
    toAddress: depositAddress, expectedAmount: Number(ord.paymentAmount), expectedChain: ord.chain,
  })
  await onPaymentDetected(ord.id, ord.orderRef, ord.chain, txHash, incoming, confirmations, paymentNetwork, senderAddress, source)
  return true
}

/** Most one order, and all orders in 24 hours, that the owner's payout wallets may pay automatically. 0 switches it off. */
export const OWNER_AUTO_MAX_KEY = 'payout_guard_owner_auto_max_usdt'
export const OWNER_AUTO_DAILY_KEY = 'payout_guard_owner_auto_daily_usdt'
const OWNER_AUTO_MAX_DEFAULT = 5
const OWNER_AUTO_DAILY_DEFAULT = 20

/**
 * A small payment from the owner's payout wallet that fits exactly one waiting order. Top-ups look the same by
 * amount, and in December 2026 top-ups were used to claim free gas. So whole-number amounts (how top-ups are
 * sent), tolerant matches, expired orders and anything over the limits stay manual. Null means "not automatic".
 */
async function matchOwnerPayment(p: MatchParams, txHash: string, sender: string): Promise<MatchResult | null> {
  try {
    const { incoming, confirmations } = p
    if (!Number.isSafeInteger(confirmations) || confirmations < 1) return null
    if (Math.abs(incoming - Math.round(incoming)) < EXACT_MATCH_EPSILON) return null
    if (!(await isPayoutWallet(sender))) return null
    if (incoming > await getNumberConfig(OWNER_AUTO_MAX_KEY, OWNER_AUTO_MAX_DEFAULT)) return null

    const paidAt = await p.getBlockTimestampMs()
    if (paidAt === null || !Number.isSafeInteger(paidAt) || paidAt <= 0 || paidAt > Date.now() + 60_000) return null
    const orders = await findExactOrders(p, paidAt)
    const ord = orders[0]
    if (orders.length !== 1 || !ord || ord.status === 'expired' || ord.expiresAt.getTime() <= Date.now()) return null

    const spent = await db.gasFeeOrder.aggregate({
      where: { paymentSenderAddress: { equals: sender, mode: 'insensitive' }, paymentVerifiedAt: { gte: new Date(Date.now() - 86_400_000) } },
      _sum: { verifiedAmount: true },
    })
    if (Number(spent._sum.verifiedAmount ?? 0) + incoming > await getNumberConfig(OWNER_AUTO_DAILY_KEY, OWNER_AUTO_DAILY_DEFAULT)) return null

    await claimExactOrder(p, txHash, ord, 'owner_wallet')
    return { matched: true, orderId: ord.id, orderRef: ord.orderRef }
  } catch (err) {
    logger.warn({ err, txHash }, 'gas.matching: owner payment could not be checked — left for staff')
    return null
  }
}

/** Orders, expired ones included, that a transfer of exactly this amount made at `paidAt` could be for. */
function findExactOrders(p: MatchParams, paidAt: number) {
  const createdBefore = latestPayableCreatedAt(paidAt)
  return db.gasFeeOrder.findMany({
    where: {
      status: { in: ['payment_pending', 'payment_uploaded', 'expired'] },
      paymentNetwork: p.paymentNetwork, paymentCoin: 'USDT', paymentTxHash: null,
      paymentAmount: { gte: (p.incoming - EXACT_MATCH_EPSILON).toFixed(4), lte: (p.incoming + EXACT_MATCH_EPSILON).toFixed(4) },
      expiresAt: { gt: new Date(paidAt) },
      ...(createdBefore ? { createdAt: { lte: createdBefore } } : {}),
    },
    select: { id: true, orderRef: true, chain: true, status: true, paymentAmount: true, expiresAt: true },
    orderBy: { createdAt: 'asc' },
    take: 5,
  })
}

/** Tells staff about an owner-wallet transfer with the exact amount of an open order. False when none fits. */
async function reportOwnerWalletPayment(p: MatchParams, txHash: string): Promise<boolean> {
  const paidAt = (await p.getBlockTimestampMs().catch(() => null)) ?? Date.now()
  const orders = await findExactOrders(p, paidAt)
  if (orders.length === 0) return false

  for (const o of orders) {
    await recordGasAudit({ orderId: o.id }, {
      source: p.source, event: 'rejected', paymentNetwork: p.paymentNetwork, txHash, detectedAmount: p.incoming,
      ...(p.senderAddress ? { fromAddress: p.senderAddress } : {}), toAddress: p.depositAddress, reason: 'owner_wallet_payment',
      detail: 'paid from an owner wallet, so staff must confirm it',
    })
  }
  void createAdminNotif({
    category: 'GAS',
    title: `Your wallet paid a gas order: ${p.incoming.toFixed(4)} USDT (${p.paymentNetwork})`,
    body: `The amount fits ${orders.map((o) => o.orderRef).join(', ')}. Gas was not sent, because this payment is outside what your own wallets may pay automatically.\n\n` +
      `If you paid for this order, open it and confirm the payment with this hash. If you were topping up the wallet, do nothing.\n\nFrom: ${p.senderAddress}\nTX: ${txHash}`,
    href: orders.length === 1 ? `/admin/gas/orders/${orders[0]!.orderRef}` : '/admin/gas/orders',
    ...(orders.length === 1 ? { gasOrderId: orders[0]!.id } : {}),
    metadata: { txHash, amount: p.incoming.toFixed(4), network: p.paymentNetwork },
    repeatKey: `gas-owner-payment:${txHash}`, // the webhook and the poller can both see it
    telegram: true,
  })
  return true
}

const PARKED_KEY = 'gas_unattributed'

interface ParkedPayment { txHash: string; amount: string; network: string; paymentNote: string }

async function findParked(txHash: string): Promise<{ entry: ParkedPayment; members: string[] } | null> {
  const members: string[] = []
  let entry: ParkedPayment | null = null
  for (const raw of await redis.zrange(PARKED_KEY, 0, -1)) {
    try {
      const p = JSON.parse(raw) as ParkedPayment
      if (p.txHash === txHash) { members.push(raw); entry = p }
    } catch { /* skip malformed entries */ }
  }
  return entry ? { entry, members } : null
}

/** Best-effort: the unique tx hash on the order is what really stops a second release. */
async function clearParked(txHash: string): Promise<void> {
  try {
    const found = await findParked(txHash)
    if (found) await redis.zrem(PARKED_KEY, ...found.members)
  } catch (err) {
    logger.warn({ err, txHash }, 'gas.matching: could not clear a parked payment')
  }
}

/**
 * Staff link a parked payment to an order. One payment releases gas once: the hash must be
 * parked and unused, and the order must still be waiting for a payment of this size.
 */
export async function attributeParkedPayment(txHash: string, orderId: string): Promise<void> {
  const parked = await findParked(txHash)
  if (!parked) throw new AppError('NOT_FOUND', 'This payment is no longer waiting. It may already be linked to an order.', 404)

  const order = await db.gasFeeOrder.findUnique({ where: { id: orderId } })
  if (!order) throw new AppError('NOT_FOUND', 'Gas fee order not found', 404)
  const used = await db.gasFeeOrder.findFirst({ where: { paymentTxHash: txHash, id: { not: orderId } }, select: { orderRef: true } })
  if (used) throw new AppError('CONFLICT', `This transaction already paid for order ${used.orderRef}.`, 409)
  if (order.paymentNetwork !== parked.entry.network) throw new AppError('CONFLICT', `The payment is on ${parked.entry.network}, but this order expects ${order.paymentNetwork}.`, 409)
  const amount = Number(parked.entry.amount)
  if (!(amount >= Number(order.paymentAmount) * (1 - AMOUNT_TOLERANCE))) {
    throw new AppError('CONFLICT', `The payment is ${parked.entry.amount} USDT, less than the ${Number(order.paymentAmount)} USDT this order costs.`, 409)
  }

  const claimed = await db.gasFeeOrder.updateMany({
    where: {
      id: orderId,
      status: { in: ['payment_pending', 'payment_uploaded', 'expired'] },
      OR: [{ paymentTxHash: null }, { paymentTxHash: txHash }],
    },
    data: { status: 'payment_detected', paymentTxHash: txHash, paymentVerifiedAt: new Date(), verifiedAmount: amount, verifiedAsset: 'USDT' },
  })
  if (claimed.count === 0) throw new AppError('CONFLICT', `This order is '${order.status}' and can't take a payment now.`, 409)

  await clearParked(txHash)
  await recordGasAudit({ orderId, txHash }, { source: 'admin', event: 'matched', matchPass: 'manual', paymentNetwork: parked.entry.network, txHash, detectedAmount: amount, expectedAmount: Number(order.paymentAmount) })
  await queues.gasFee.add('deliver', { orderId }, { priority: 1 })
}

export async function parkUnattributed(txHash: string, incoming: number, paymentNetwork: string, depositAddress: string, paymentNote: string): Promise<void> {
  await clearParked(txHash) // seen twice (webhook, then poller): keep one row
  const member = JSON.stringify({
    txHash,
    amount: incoming.toFixed(4),
    network: paymentNetwork,
    toAddress: depositAddress,
    paymentNote,
    detectedAt: new Date().toISOString(),
  })
  await redis.zadd(PARKED_KEY, Date.now(), member)
  await redis.zremrangebyrank(PARKED_KEY, 0, -101) // keep newest 100
}

/** What happens to a paid order next, in words for staff. Never promises a send the payout guard may stop. */
async function describeNextStep(orderId: string, orderRef: string): Promise<string> {
  const [order, paused] = await Promise.all([
    db.gasFeeOrder.findUnique({ where: { id: orderId }, select: { chain: true, gasAmountNative: true, toAddress: true } }).catch(() => null),
    isPayoutsPaused().catch(() => false),
  ])
  const gas = order ? `${Number(order.gasAmountNative).toFixed(8).replace(/\.?0+$/, '')} ${order.chain} to ${order.toAddress}` : 'the gas'
  return paused
    ? `Order ${orderRef} is paid, but payouts are paused. ${order ? `Waiting to send ${gas}.` : 'Nothing is being sent.'} It goes out when you resume payouts.`
    : `Order ${orderRef} is paid. Sending ${gas} now, once the final safety checks pass.`
}

// Queue automatic delivery (same path as the webhook), then record ledger + notif.
// Exported so the user-self-report verify-payment path (gasFee.routes.ts) can reuse
// the exact same finalisation (delivery enqueue + order_payment ledger + admin notif)
// once it has independently verified the tx on-chain — giving EVM (BEP20/ERC20) full
// parity with the Aptos/TRON pollers instead of stalling at a manual-review state.
export async function onPaymentDetected(
  orderId: string,
  orderRef: string,
  orderChain: string,
  txHash: string,
  incoming: number,
  confirmations: number,
  paymentNetwork: string,
  senderAddress: string | undefined,
  source: 'poller' | 'webhook',
): Promise<void> {
  await clearParked(txHash) // an earlier sighting may have parked it; it must not be attributable again
  let queued = false
  // Queue delivery FIRST and await it — this is the money path, not fire-and-forget.
  // The worker claims payment_detected → sending via CAS, so a duplicate enqueue is safe.
  try {
    await queues.gasFee.add('deliver', { orderId }, { priority: 1 })
    queued = true
    await recordGasAudit({ orderId, txHash }, { source, event: 'delivery_queued', paymentNetwork, txHash, detail: 'gasFee deliver job enqueued' })
  } catch (err) {
    await recordGasAudit({ orderId, txHash }, { source, event: 'delivery_queue_failed', paymentNetwork, txHash, reason: (err as Error)?.message ?? 'enqueue failed' })
    void createAdminNotif({
      category: 'GAS', title: 'Paid gas order needs attention',
      body: `Payment recorded for ${orderRef}, but delivery could not be queued. Check its current status before retrying.`,
      href: `/admin/gas/orders/${orderRef}`, repeatKey: `gas-enqueue:${orderId}`, email: true,
    })
    logger.error({ err, orderId }, 'gas.matching: failed to queue delivery — will retry next tick (order stays payment_detected)')
  }

  try {
    // Record the payment on the chain it actually settled on (BNB/TRON/Ethereum/
    // Aptos), derived from paymentNetwork — NOT the gas-delivery chain (orderChain).
    // The delivery chain is kept only as the required `chain` fallback.
    const settle = paymentNetworkSettlementChain(paymentNetwork)
    appendLedgerEntry({
      entryType:      'order_payment',
      chain:          fromDbChain(orderChain) as GasChainId,
      ...(settle ? { chainOverride: settle } : {}),
      nativeAmount:   0,          // USDT is a token — no native moved
      usdAmount:      incoming,   // USDT ≈ USD 1:1
      tokenSymbol:    'USDT',
      tokenAmount:    incoming,
      txHash,
      ...(senderAddress !== undefined ? { fromAddress: senderAddress } : {}),
      relatedOrderId: orderId,
    }).catch((e) => logger.warn({ err: e, orderId }, 'Failed to write order_payment ledger entry'))

    if (!queued) return
    void createAdminNotif({
      category: 'GAS',
      title: `Payment Detected — ${incoming.toFixed(4)} USDT (${paymentNetwork})`,
      body: `${await describeNextStep(orderId, orderRef)}\n\nFrom: ${senderAddress ?? 'unknown'}\nTX: ${txHash}`,
      href: `/admin/gas/orders/${orderRef}`,
      metadata: { txHash, amount: incoming.toFixed(4), network: paymentNetwork, orderId, confirmations },
      telegram: true,
    })

    logger.info({ txHash, orderId, network: paymentNetwork, incoming, confirmations, source }, 'gas.matching: payment detected — delivery queued')
  } catch (err) {
    logger.warn({ err, orderId, txHash }, 'gas.matching: onPaymentDetected post-processing failed')
  }
}
