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

/**
 * A wallet address is not a transaction hash, but on Aptos and Sui an address is 0x + 64 characters, just
 * like a hash. One order was saved with our own wallet as its delivery, so reconciliation kept reporting it.
 */
export function deliveryHashProblem(txHash: string, order: { chain: string; isEvm: boolean; addresses: Array<string | null | undefined> }, ownWallets: Set<string>): string | null {
  const h = normalizeAddress(txHash)
  if (ownWallets.has(h)) return 'That is one of our own wallet addresses, not a transaction hash. Copy the hash from the block explorer.'
  if (order.addresses.some((a) => a && normalizeAddress(a) === h)) return 'That is a wallet address, not a transaction hash. Copy the hash from the block explorer.'
  const okShape = order.isEvm || order.chain === 'APT' ? /^0x[0-9a-f]{64}$/i.test(txHash)
    : order.chain === 'TRON' ? /^[0-9a-f]{64}$/i.test(txHash)
    : txHash.length >= 40
  return okShape ? null : 'That is not a full transaction hash. Copy it from the block explorer.'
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

/** Wallets the platform itself runs (from env), without anything the owner lists. */
function platformWallets(): Set<string> {
  const set = new Set<string>()
  const readers = [getEvmHotWalletAddress, getEvmTreasuryAddress, getTronHotWalletAddress, getTronTreasuryAddress, getAptosHotWalletAddress,
    ...Object.values(GAS_CHAINS).map((c) => c.getDepositAddress)]
  for (const read of readers) {
    try { const a = read(); if (a && a.trim()) set.add(normalizeAddress(a)) } catch { /* not configured */ }
  }
  return set
}

/** Our own wallets. Never a place to deliver gas or a withdrawal to, and never a transaction hash. */
export async function getOwnWallets(): Promise<Set<string>> {
  const set = platformWallets()
  for (const w of await db.gasHotWallet.findMany({ select: { address: true } })) set.add(normalizeAddress(w.address))
  return set
}

/** The platform's own wallets plus owner-listed addresses, lowercased. Cached for 60s. */
export async function getInternalSenders(): Promise<Set<string>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.set
  const set = platformWallets()
  try {
    const rows = await db.platformConfig.findMany({
      // Owner-listed addresses, deposit overrides, and the owner's revenue payout wallets
      // (the usual source of a manual hot-wallet top-up).
      where: { key: { in: [INTERNAL_SENDERS_KEY, 'gas_usdt_trc20_address', 'gas_usdt_bep20_address', 'gas_usdt_erc20_address', 'gas_usdt_aptos_address', ...Object.values(WITHDRAW_DEST_KEY)] } },
      select: { key: true, value: true },
    })
    for (const r of rows) for (const a of parseAddressList(r.value)) set.add(a)
    for (const a of await getOwnWallets()) set.add(a)
  } catch (err) {
    logger.warn({ err }, 'gas.paymentGuards: could not read internal sender addresses')
    // Never cache an incomplete list or credit a possible treasury top-up.
    throw err
  }
  cache = { at: Date.now(), set }
  return set
}

/** The owner's saved payout wallets: the one kind of internal wallet that may also pay for an order. */
export async function isPayoutWallet(address: string): Promise<boolean> {
  const a = normalizeAddress(address)
  if ((await getOwnWallets()).has(a)) return false
  const rows = await db.platformConfig.findMany({ where: { key: { in: Object.values(WITHDRAW_DEST_KEY) } }, select: { value: true } })
  return rows.some((r) => parseAddressList(r.value).includes(a))
}

/** For tests and after the admin changes the list. */
export function clearInternalSendersCache(): void { cache = null }
