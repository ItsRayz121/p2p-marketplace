// Guards that decide whether an incoming USDT transfer may be credited to a gas order.
//
// Two ways a transfer that is NOT a customer payment could be credited to an order:
//  1. Replay: someone creates an order and submits (or the poller matches) an OLD
//     transfer to the deposit address, made before the order existed. A payment for an
//     order can never be older than the order.
//  2. Internal money: the deposit address can be the platform hot wallet, which the
//     owner tops up. A top-up from the platform's own wallets (or any address the owner
//     lists in `gas_internal_sender_addresses`) is never a customer payment, but by
//     amount alone it can look exactly like one.
//
// Pure helpers live here so they can be unit-tested without a database.

import { db } from '../prisma'
import { logger } from '../logger'
import { getEvmHotWalletAddress } from './gasWalletService'
import { getAptosHotWalletAddress } from './aptosWalletService'
import { GAS_CHAINS } from './gas.chains'

/** Allowed clock difference between our server time and block time. */
export const ORDER_CREATION_SKEW_MS = 2 * 60 * 1000

/** Same ±1% tolerance the matcher uses for amounts. */
export const AMOUNT_TOLERANCE = 0.01

/** Config key: comma/space/newline separated addresses that are never customer payers. */
export const INTERNAL_SENDERS_KEY = 'gas_internal_sender_addresses'

/**
 * True when the transfer could be a payment for an order created at `createdAt`.
 * `blockTimestampMs` null means the time is unknown: allowed, because the callers that
 * can't supply it (webhook) only ever see live transfers.
 */
export function paidAfterOrderCreated(blockTimestampMs: number | null, createdAt: Date): boolean {
  if (blockTimestampMs === null) return true
  return blockTimestampMs >= createdAt.getTime() - ORDER_CREATION_SKEW_MS
}

/** Latest order creation time a transfer at `blockTimestampMs` may pay for (null = no limit). */
export function latestPayableCreatedAt(blockTimestampMs: number | null): Date | null {
  return blockTimestampMs === null ? null : new Date(blockTimestampMs + ORDER_CREATION_SKEW_MS)
}

export function amountWithinTolerance(incoming: number, expected: number): boolean {
  if (!(expected > 0) || !Number.isFinite(incoming)) return false
  return incoming >= expected * (1 - AMOUNT_TOLERANCE) && incoming <= expected * (1 + AMOUNT_TOLERANCE)
}

export function parseAddressList(raw: string | null | undefined): string[] {
  if (!raw) return []
  return raw.split(/[\s,;]+/).map((a) => a.trim().toLowerCase()).filter(Boolean)
}

export function isInternalSender(sender: string | null | undefined, internal: Set<string>): boolean {
  return !!sender && internal.has(sender.trim().toLowerCase())
}

let cache: { at: number; set: Set<string> } | null = null
const CACHE_MS = 60_000

/** The platform's own wallets plus owner-listed addresses, lowercased. Cached for 60s. */
export async function getInternalSenders(): Promise<Set<string>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.set
  const set = new Set<string>()
  const add = (a: string | null | undefined) => { if (a) set.add(a.trim().toLowerCase()) }
  try { add(getEvmHotWalletAddress()) } catch { /* wallet not configured */ }
  try { add(getAptosHotWalletAddress()) } catch { /* wallet not configured */ }
  for (const chain of Object.values(GAS_CHAINS)) {
    try { add(chain.getDepositAddress()) } catch { /* not configured */ }
  }
  try {
    const rows = await db.platformConfig.findMany({
      where: { key: { in: [INTERNAL_SENDERS_KEY, 'gas_usdt_trc20_address', 'gas_usdt_bep20_address', 'gas_usdt_erc20_address', 'gas_usdt_aptos_address'] } },
      select: { key: true, value: true },
    })
    for (const r of rows) for (const a of parseAddressList(r.value)) set.add(a)
  } catch (err) {
    logger.warn({ err }, 'gas.paymentGuards: could not read internal sender addresses')
  }
  cache = { at: Date.now(), set }
  return set
}

/** For tests and after the admin changes the list. */
export function clearInternalSendersCache(): void { cache = null }
