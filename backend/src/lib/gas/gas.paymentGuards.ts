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
import { getEvmHotWalletAddress, getEvmTreasuryAddress, getTronHotWalletAddress, getTronTreasuryAddress } from './gasWalletService'
import { getAptosHotWalletAddress } from './aptosWalletService'
import { GAS_CHAINS } from './gas.chains'
import { WITHDRAW_DEST_KEY } from './gas.revenue'

/**
 * Allowed clock difference between our server time and block time. Keep it to seconds: everyone
 * can see payments arrive on-chain, and a wide window lets a stranger open an order AFTER seeing
 * someone else's payment and claim it. A real customer always has the order before paying.
 */
export const ORDER_CREATION_SKEW_MS = 5 * 1000

/**
 * One spelling per transaction. Hex hashes mean the same in any letter case, but the database
 * compares text, so `0xAB…` and `0xab…` would count as two payments. Base58/base64 hashes
 * (Solana, Sui, TON) are case-sensitive and stay as they are.
 */
export function canonicalTxHash(hash: string): string {
  const v = hash.trim()
  return /^(0x)?[0-9a-f]{64}$/i.test(v) ? v.toLowerCase() : v
}

/** Same ±1% tolerance the matcher uses for amounts. */
export const AMOUNT_TOLERANCE = 0.01

/** Config key: comma/space/newline separated addresses that are never customer payers. */
export const INTERNAL_SENDERS_KEY = 'gas_internal_sender_addresses'

/**
 * True when the transfer could be a payment for an order created at `createdAt`.
 * Missing or invalid block times require review.
 */
export function paidAfterOrderCreated(blockTimestampMs: number | null, createdAt: Date): boolean {
  if (blockTimestampMs === null || !Number.isFinite(blockTimestampMs)) return false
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

/**
 * One spelling per address so lists and senders compare equal: lowercased, and hex
 * addresses that are not 20-byte EVM ones (Aptos, Sui) zero-padded to 32 bytes, since
 * Aptos writes `0x1ab…` and `0x0001ab…` for the same account.
 */
export function normalizeAddress(a: string): string {
  const v = a.trim().toLowerCase()
  const m = /^0x([0-9a-f]{1,64})$/.exec(v)
  const hex = m?.[1]
  if (hex !== undefined && hex.length !== 40) return '0x' + hex.padStart(64, '0')
  return v
}

export function parseAddressList(raw: string | null | undefined): string[] {
  if (!raw) return []
  return raw.split(/[\s,;]+/).map((a) => a.trim()).filter(Boolean).map(normalizeAddress)
}

export function isInternalSender(sender: string | null | undefined, internal: Set<string>): boolean {
  return !!sender && !!sender.trim() && internal.has(normalizeAddress(sender))
}

let cache: { at: number; set: Set<string> } | null = null
const CACHE_MS = 60_000

/** The platform's own wallets plus owner-listed addresses, lowercased. Cached for 60s. */
export async function getInternalSenders(): Promise<Set<string>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.set
  const set = new Set<string>()
  const add = (a: string | null | undefined) => { if (a && a.trim()) set.add(normalizeAddress(a)) }
  try { add(getEvmHotWalletAddress()) } catch { /* wallet not configured */ }
  try { add(getEvmTreasuryAddress()) } catch { /* wallet not configured */ }
  try { add(getTronHotWalletAddress()) } catch { /* wallet not configured */ }
  try { add(getTronTreasuryAddress()) } catch { /* wallet not configured */ }
  try { add(getAptosHotWalletAddress()) } catch { /* wallet not configured */ }
  for (const chain of Object.values(GAS_CHAINS)) {
    try { add(chain.getDepositAddress()) } catch { /* not configured */ }
  }
  try {
    const rows = await db.platformConfig.findMany({
      // Owner-listed addresses, deposit overrides, and the owner's revenue payout wallets
      // (the usual source of a manual hot-wallet top-up).
      where: { key: { in: [INTERNAL_SENDERS_KEY, 'gas_usdt_trc20_address', 'gas_usdt_bep20_address', 'gas_usdt_erc20_address', 'gas_usdt_aptos_address', ...Object.values(WITHDRAW_DEST_KEY)] } },
      select: { key: true, value: true },
    })
    for (const r of rows) for (const a of parseAddressList(r.value)) set.add(a)
  } catch (err) {
    logger.warn({ err }, 'gas.paymentGuards: could not read internal sender addresses')
    // Never cache an incomplete list or credit a possible treasury top-up.
    throw err
  }
  cache = { at: Date.now(), set }
  return set
}

/** For tests and after the admin changes the list. */
export function clearInternalSendersCache(): void { cache = null }
