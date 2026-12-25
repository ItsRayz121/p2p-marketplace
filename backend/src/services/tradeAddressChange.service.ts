import { Prisma } from '@prisma/client'
import { db } from '../lib/prisma'
import { logger } from '../lib/logger'
import { notify } from '../lib/notify'
import { bumpThreadForTradeStep } from './chatThread.service'
import { HARD_REJECT_STATUSES, type TxVerificationResult } from './blockchainVerification.service'
import { ladderStatus } from './disputeResume'
import { CTM_STATUS_LADDER, ctmStepForAction } from './ctmSettlementFlow'
import { STATUS_LADDER, stepForAction } from './settlementFlow'

/**
 * What happens to OPEN TRADES when someone changes the address they receive on.
 *
 *  - Nobody has said they are sending yet  → the trade moves to the new address.
 *  - The other person is already sending   → the trade keeps its address (it is what they were told to use).
 *  Either way both addresses go into the trade chat and the sender is alerted at once.
 *
 * Moving the address must never let a receiver disown a payment: every address a trade has shown is kept in
 * the audit log, and proof for any of them is accepted (verifyAnyTradeAddress).
 */

export const TRADE_ADDRESS_CHANGED = 'TRADE_ADDRESS_CHANGED'
const CTM = 'CTM'

export interface TradeAddressChange {
  market: 'ctm' | 'usdt'
  id: string
  tradeRef: string
  label: string
  receiver: 'buyer' | 'seller'
  senderId: string
  from: string
  /** Moves the trade, but only if nothing about it changed since it was read. Null once sending has started. */
  move: Prisma.PrismaPromise<Prisma.BatchPayload> | null
  /** Earlier address changes in this trade, to limit how often the sender is alerted. */
  earlier: number
}

type Phase = 'move' | 'warn' | 'done'
function phase(ladder: readonly string[], trade: { status: string; disputeResumeStatus?: string | null }, sendFrom: string, provedAt: string): Phase {
  const at = ladder.indexOf(ladderStatus(trade))
  if (at < 0 || at >= ladder.indexOf(provedAt)) return 'done'
  return at <= ladder.indexOf(sendFrom) && trade.status !== 'disputed' ? 'move' : 'warn'
}

const same = (a: string | null | undefined, b: string) => (a ?? '').trim().toLowerCase() === b.toLowerCase()

const MAX_ALERTS = 5 // per trade; the chat line is always posted

type Found = Omit<TradeAddressChange, 'earlier'>

/** Every open trade that still pays `userId` at an address `isOld` recognises. `fits` may refuse the change. */
export async function planTradeAddressChanges(
  userId: string,
  slot: { coin: string; network: string },
  next: string,
  isOld: (address: string | null | undefined) => boolean,
  fits: (token: { symbol: string; addressRegex: string | null; addressExample: string | null }, old: string, deliveryType: string | null) => boolean,
): Promise<TradeAddressChange[]> {
  const found = await findTrades(userId, slot, next, isOld, fits)
  if (found.length === 0) return []
  const logs = await db.auditLog.findMany({
    where: { action: TRADE_ADDRESS_CHANGED, targetId: { in: found.map((t) => t.id) } },
    select: { targetId: true, metadata: true },
  })
  return found.flatMap((t) => {
    const mine = logs.filter((l) => l.targetId === t.id)
    // Saving the same address again must not alert the sender again.
    const told = !t.move && mine.some((l) => same((l.metadata as { to?: string } | null)?.to, next))
    return told ? [] : [{ ...t, earlier: mine.length }]
  })
}

async function findTrades(...[userId, slot, next, isOld, fits]: Parameters<typeof planTradeAddressChanges>): Promise<Found[]> {
  const out: Found[] = []
  const ctmOpen = { notIn: ['completed', 'cancelled', 'expired', 'dispute_resolved'] as never }

  if (slot.network === CTM) {
    const trades = await db.ctmTrade.findMany({
      where: { buyerId: userId, token: { symbol: { equals: slot.coin, mode: 'insensitive' } }, status: ctmOpen },
      select: {
        id: true, tradeRef: true, displayRef: true, sellerId: true, status: true, disputeResumeStatus: true, takerFirst: true, buyerSettlementId: true,
        token: { select: { symbol: true, addressRegex: true, addressExample: true } },
        listing: { select: { tokenDeliveryType: true } },
      },
    })
    for (const t of trades) {
      const from = t.buyerSettlementId
      if (!from || !isOld(from)) continue
      const p = phase(CTM_STATUS_LADDER, t, ctmStepForAction(t.takerFirst, 'start_crypto').from, ctmStepForAction(t.takerFirst, 'prove_crypto').to)
      if (p === 'done' || !fits(t.token, from, t.listing?.tokenDeliveryType ?? null)) continue
      out.push({
        market: 'ctm', id: t.id, tradeRef: t.tradeRef, label: t.displayRef ?? 'your trade', receiver: 'buyer', senderId: t.sellerId, from,
        move: p === 'move'
          ? db.ctmTrade.updateMany({ where: { id: t.id, status: t.status, buyerSettlementId: from }, data: { buyerSettlementId: next } })
          : null,
      })
    }
    return out
  }

  if (slot.coin.toUpperCase() !== 'USDT') return out
  const [usdt, paidInUsdt] = await Promise.all([
    db.trade.findMany({
      where: { buyerId: userId, coin: slot.coin, status: { notIn: ['crypto_released', 'cancelled', 'dispute_resolved'] } },
      select: {
        id: true, orderRef: true, sellerId: true, status: true, disputeResumeStatus: true, takerFirst: true, network: true,
        buyerWalletAddress: true, buyerDeliveryMethod: true, buyerDeliveryAddress: true,
      },
    }),
    // Community-token trades paid in USDT: here the SELLER is the one receiving it.
    db.ctmTrade.findMany({
      where: { sellerId: userId, paymentCurrency: 'USDT', status: ctmOpen },
      select: {
        id: true, tradeRef: true, displayRef: true, buyerId: true, status: true, disputeResumeStatus: true, takerFirst: true,
        usdtDeliveryMethod: true, usdtDeliveryAddress: true, sellerPaymentSnapshot: true,
      },
    }),
  ])
  for (const t of usdt) {
    // The wallet field can be stored as "method:address".
    const wallet = t.buyerWalletAddress
    const prefix = wallet.slice(0, wallet.indexOf(':') + 1)
    const from = t.buyerDeliveryAddress || wallet.slice(prefix.length)
    const method = t.buyerDeliveryMethod ?? ''
    const usedOn = ['', 'blockchain', 'wallet_blockchain'].includes(method) ? t.network : method
    if (!isOld(from) || !same(usedOn, slot.network)) continue
    const send = stepForAction(t.takerFirst, 'send_crypto')
    const p = phase(STATUS_LADDER, t, send.from, send.to)
    if (p === 'done') continue
    out.push({
      market: 'usdt', id: t.id, tradeRef: t.id, label: t.orderRef, receiver: 'buyer', senderId: t.sellerId, from,
      move: p === 'move'
        ? db.trade.updateMany({
            where: { id: t.id, status: t.status, buyerWalletAddress: wallet },
            data: { buyerWalletAddress: prefix + next, ...(t.buyerDeliveryAddress ? { buyerDeliveryAddress: next } : {}) },
          })
        : null,
    })
  }
  for (const t of paidInUsdt) {
    const from = t.usdtDeliveryAddress
    if (!from || !isOld(from) || !same(t.usdtDeliveryMethod, slot.network)) continue
    const pay = ctmStepForAction(t.takerFirst, 'send_fiat')
    const p = phase(CTM_STATUS_LADDER, t, pay.from, pay.to)
    if (p === 'done') continue
    const snap = (t.sellerPaymentSnapshot ?? {}) as Record<string, unknown>
    out.push({
      market: 'ctm', id: t.id, tradeRef: t.tradeRef, label: t.displayRef ?? 'your trade', receiver: 'seller', senderId: t.buyerId, from,
      move: p === 'move'
        ? db.ctmTrade.updateMany({
            where: { id: t.id, status: t.status, usdtDeliveryAddress: from },
            data: {
              usdtDeliveryAddress: next,
              ...(snap.type === 'usdt' ? { sellerPaymentSnapshot: { ...snap, address: next } as Prisma.InputJsonValue } : {}),
            },
          })
        : null,
    })
  }
  return out
}

/** Audit rows for the same transaction as the change. They are what keeps proof for the old address valid. */
export function tradeAddressAudit(userId: string, next: string, changes: TradeAddressChange[]) {
  return changes.map((c) => db.auditLog.create({
    data: {
      actorId: userId, action: TRADE_ADDRESS_CHANGED, targetType: c.market === 'ctm' ? 'CtmTrade' : 'Trade', targetId: c.id,
      metadata: { from: c.from, to: next, tradeRef: c.label },
    },
  }))
}

/** Put both addresses in the trade chat and alert the person sending. `moved` = the trade now shows the new one. */
export async function announceTradeAddressChange(userId: string, next: string, c: TradeAddressChange, moved: boolean) {
  const who = c.receiver === 'buyer' ? 'Buyer' : 'Seller'
  const other = c.receiver === 'buyer' ? 'Seller' : 'Buyer'
  const message = [
    `${who} changed their receiving address${moved ? '' : ' after sending had started'}.`,
    `Old: ${c.from}`,
    `New: ${next}`,
    `${other}: if you have not sent yet, do not use the old address. If you already sent to it, do not send again. Upload your proof as normal, it still counts.`,
  ].join('\n')
  try {
    const data = { tradeId: c.id, senderId: userId, message, isSystem: true }
    if (c.market === 'ctm') await db.ctmTradeMessage.create({ data })
    else await db.tradeMessage.create({ data })
    void bumpThreadForTradeStep(c.market, c.id, userId)
  } catch (err) {
    logger.error({ err, tradeId: c.id }, 'Failed to post address change message')
  }
  if (c.earlier >= MAX_ALERTS) return
  const title = moved ? 'Receiving address changed' : 'Stop: receiving address changed'
  const body = `The ${c.receiver} in trade ${c.label} changed their receiving address. Open the trade and check the new address before you send.`
  // The owner is told too, in case someone else is using their account.
  const own = moved
    ? `Trade ${c.label} will now be paid to ${next}. If you did not change this, cancel the trade and change your password now.`
    : `Trade ${c.label} may already be paying your old address. Check the trade chat. If you did not change this, change your password now.`
  for (const [to, t, b] of [[c.senderId, title, body], [userId, 'Your receiving address changed', own]] as const) {
    if (c.market === 'ctm') notify(to, 'CTM_ADDRESS_CHANGED', t, b, { tradeRef: c.tradeRef }, undefined, `/ctm/trade/${c.tradeRef}`)
    else notify(to, 'trade', t, b, { tradeId: c.id }, c.id)
  }
}

/**
 * Check a transfer against the trade's address and, if it went elsewhere, against the other addresses this trade
 * has shown. Without this a buyer could change address after the seller sent and have real proof refused.
 */
export async function verifyAnyTradeAddress(
  targetType: 'CtmTrade' | 'Trade',
  tradeId: string,
  current: string,
  verify: (address: string) => Promise<TxVerificationResult>,
): Promise<TxVerificationResult> {
  const first = await verify(current)
  if (first.status !== 'mismatch_receiver') return first
  const logs = await db.auditLog.findMany({ where: { targetType, targetId: tradeId, action: TRADE_ADDRESS_CHANGED }, select: { metadata: true } })
  const others = new Set(logs.flatMap((l) => {
    const m = (l.metadata ?? {}) as { from?: string; to?: string }
    return [m.from, m.to]
  }).filter((a): a is string => !!a && !same(a, current)))
  for (const address of others) {
    const r = await verify(address)
    if (!HARD_REJECT_STATUSES.includes(r.status)) return r
  }
  return first
}
