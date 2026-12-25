/**
 * Automated withdrawal sender — sends ERC20 tokens (USDT/USDC) from the
 * platform hot wallet for auto-approved (Tier 1) withdrawals.
 *
 * Called fire-and-forget from requestWithdrawal after the DB record is created.
 * On success: updates withdrawal → sent and the pending Transaction → completed.
 * On failure: leaves withdrawal as auto_approved and alerts admins.
 */

import { createPublicClient, createWalletClient, encodeFunctionData, http, keccak256, parseUnits, type Chain } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arbitrum, base, bsc, mainnet, optimism, polygon } from 'viem/chains'
import { randomBytes } from 'node:crypto'
import { env } from './env'
import { db } from './prisma'
import { redis } from './redis'
import {
  decryptGasSeed,
  deriveEvmPrivateKeyHex,
  getEvmHotWalletAddress,
  HOT_WALLET_INDEX,
} from './gas/gasWalletService'
import { getChainByNetworkLabel, getLiveRpcUrl } from '../services/chainRegistry.service'
import { logger as log } from './logger'
import { createAdminNotif } from '../services/adminNotification.service'
import { EvmRpcError, getEvmGasPrice, getTransactionCount } from './evmRpc'
import { markRpcFailure } from './gas/rpcFallback'
import { withHotWalletLock } from './hotWalletLock'
import { getHotWalletBalance, getNativeUsdPrice } from './gas/gas.balance'
import type { GasChainId } from './gas/gas.chains'
import { aptosWithdrawalClaimHeld, sendAptosWithdrawalOnChain } from './withdrawal.aptos.sender'
import { getWithdrawalTierConfig } from '../services/withdrawal-risk.service'
import { finalizeWithdrawalSent } from './withdrawal.finalize'
import { checkWithdrawalPattern, isPayoutsPaused } from './payoutGuard'
import { getBlockedAddresses, onBlockedAddressUsed } from './blockedAddresses'
import { normalizeAddress } from './gas/gas.paymentGuards'

// Claim key guarding the window between broadcast and DB finalize (same idea as the Aptos sender).
// The row only leaves 'auto_approved' AFTER the transfer is on-chain, so without this a slow first
// send plus the 2-minute recovery pass (or a crash after broadcast) could broadcast the same
// withdrawal twice. The claim outlives a crash on purpose: a stuck row is alerted to admins after
// 15 minutes, which beats paying a user twice.
const EVM_CLAIM_TTL_MS = 60 * 60_000
const evmClaimKey = (id: string) => `withdrawal:evm:claim:${id}`
// When a broadcast's outcome is unknown the claim is held this long, so a person checks the hash
// before anything can be sent again.
const EVM_UNCERTAIN_CLAIM_TTL_MS = 30 * 24 * 60 * 60_000
// The hot-wallet lock expires after 120s; past this, another sender could take the same nonce.
const LOCK_BUDGET_MS = 90_000
const MAX_RPC_TRIES = 3
// Auto-send only when the network cost is covered by the fee charged, or is at most this share of the
// payout. Otherwise anyone could cycle dust through a zero-fee network and drain our gas.
const MAX_COST_SHARE = 0.1
// Below this value a payout is not sent at all while its network cost can't be read.
const DUST_USD = 1

/** The node returned an error for the broadcast and no node knows the transaction. */
class UncertainBroadcastError extends Error {
  constructor(public txHash: string, cause: unknown) {
    super(errText(cause), { cause })
    this.name = 'UncertainBroadcastError'
  }
}

/** Error text that is safe to show: RPC URLs carry API keys in their path, so keep only the host. */
function errText(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.replace(/https?:\/\/[^\s"')]+/g, (u) => { try { return new URL(u).origin } catch { return '[url]' } }).slice(0, 400)
}

function* causes(err: unknown): Generator<{ name?: string; status?: number }> {
  for (let e = err as { cause?: unknown; name?: string; status?: number } | undefined, i = 0; e && typeof e === 'object' && i < 10; e = e.cause as typeof e, i++) yield e
}

/** The node itself is the problem (down, slow, out of quota), so another node may work. */
function isRpcFault(err: unknown): boolean {
  if (err instanceof EvmRpcError) return true
  for (const e of causes(err)) if (/^(HttpRequestError|TimeoutError|LimitExceededRpcError|InternalRpcError)$/.test(e.name ?? '')) return true
  return false
}

/** The node refused the transaction outright, so it was certainly not sent. */
function isDefiniteRejection(err: unknown): boolean {
  for (const e of causes(err)) {
    if (/^(InsufficientFundsError|NonceTooLowError|FeeCapTooLowError|IntrinsicGasTooLowError)$/.test(e.name ?? '')) return true
    if (typeof e.status === 'number' && e.status >= 400 && e.status < 500 && e.status !== 408) return true
  }
  return false
}

export function evmWithdrawalClaimHeld(id: string): Promise<boolean> {
  return redis.exists(evmClaimKey(id)).then((n) => n === 1)
}

const ERC20_TRANSFER_ABI = [
  {
    name: 'transfer',
    type: 'function' as const,
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
    stateMutability: 'nonpayable',
  },
] as const

const VIEM_CHAINS: Partial<Record<string, Chain>> = {
  ethereum: mainnet,
  bsc,
  polygon,
  arbitrum,
  optimism,
  base,
  // avalanche intentionally omitted — no USDT on Avalanche in chains.ts
}

// Maps deposit chain slug → GasChainId for native balance lookups
const CHAIN_TO_GAS_CHAIN: Partial<Record<string, GasChainId>> = {
  bsc:      'BSC',
  ethereum: 'ETHEREUM',
  polygon:  'MATIC',
  arbitrum: 'ARB',
  optimism: 'OP',
  base:     'BASE',
}

// Native symbol per chain slug — used in alert messages
const CHAIN_NATIVE_SYMBOL: Partial<Record<string, string>> = {
  bsc:      'BNB',
  ethereum: 'ETH',
  polygon:  'POL',
  arbitrum: 'ETH',
  optimism: 'ETH',
  base:     'ETH',
}

// Gas units required for an ERC-20 token transfer
const ERC20_GAS_LIMIT = 65_000n

interface AutoWithdrawal {
  id: string
  userId: string
  coin: string
  network: string
  amount: number | string
  fee?: number | string
  toAddress: string
}

export async function sendWithdrawalOnChain(wd: AutoWithdrawal): Promise<void> {
  // Last gate before money moves, so no caller (request, retry job) can bypass the master switch.
  // A failed read throws, which also means nothing is sent.
  const why = await holdReason(wd)
  if (why) {
    await holdForApproval(wd, why)
    return
  }

  // Non-EVM dispatch — Aptos has its own sender (fungible-asset transfer, no viem).
  if (wd.network.toUpperCase() === 'APTOS') {
    return sendAptosWithdrawalOnChain(wd)
  }

  // Resolve chain config from network label (e.g. "BEP20" → bsc)
  const chainCfg = await getChainByNetworkLabel(wd.network)
  if (!chainCfg) {
    log.warn({ withdrawalId: wd.id, network: wd.network }, 'sendWithdrawalOnChain: unknown network')
    void alertUnsupportedAutoSend(wd, `network "${wd.network}" is not a known auto-send chain`)
    return
  }

  // Find the ERC20 contract address for the coin on this chain
  const tokenCfg = chainCfg.tokens.find(
    (t: { symbol: string; address: string | null }) => t.symbol.toUpperCase() === wd.coin.toUpperCase() && t.address,
  )
  if (!tokenCfg?.address) {
    log.warn({ withdrawalId: wd.id, coin: wd.coin, chainId: chainCfg.id }, 'sendWithdrawalOnChain: no ERC20 contract for coin')
    void alertUnsupportedAutoSend(wd, `no ${wd.coin} token contract configured on ${chainCfg.id}`)
    return
  }

  const viemChain = VIEM_CHAINS[chainCfg.id]
  const rpcUrl = await getLiveRpcUrl(chainCfg.id)
  if (!viemChain || !rpcUrl) {
    log.warn({ withdrawalId: wd.id, chainId: chainCfg.id }, 'sendWithdrawalOnChain: no viem chain config')
    void alertUnsupportedAutoSend(wd, `chain "${chainCfg.id}" has no auto-send RPC/config`)
    return
  }

  // Check hot wallet seed is available (GAS_SEED_CIPHERTEXT env var)
  if (!env.GAS_SEED_CIPHERTEXT) {
    log.warn({ withdrawalId: wd.id }, 'sendWithdrawalOnChain: GAS_SEED_CIPHERTEXT not set, skipping auto-send')
    void createAdminNotif({
      category: 'WITHDRAWAL',
      title:    'Auto-withdrawal skipped — hot wallet not configured',
      repeatKey: `withdrawal-send:${wd.id}`,
      body:     `Withdrawal ${wd.id} (${wd.amount} ${wd.coin} on ${wd.network}) is auto-approved but GAS_SEED_CIPHERTEXT is not set. Send manually from your wallet, then open the withdrawal in the admin panel → Review → Mark Sent (Manual Fallback).`,
      href:     '/admin/withdrawals?tab=auto',
      metadata: { withdrawalId: wd.id },
      email:    true,
    })
    return
  }

  // ── Gas pre-flight check ──────────────────────────────────────────────────────
  // Verify the hot wallet has enough native token (BNB / ETH / POL) to cover the
  // ERC-20 transfer gas cost before we even attempt to broadcast. A withdrawal
  // that can't pay gas will either drop from the mempool or revert; catching it
  // here lets us alert admins and leave the withdrawal in auto_approved (rather
  // than marking it "sent" with a stuck/dropped txHash).
  const gasChainId = CHAIN_TO_GAS_CHAIN[chainCfg.id]
  const nativeSymbol = CHAIN_NATIVE_SYMBOL[chainCfg.id] ?? 'native'
  const hotAddress = getEvmHotWalletAddress()

  if (gasChainId && hotAddress) {
    const row = await db.withdrawal.findUnique({ where: { id: wd.id }, select: { amountUsd: true } })
    const amountUsd = row?.amountUsd == null ? null : Number(row.amountUsd)
    try {
      const [gasPriceWei, nativeBalance, nativeUsd] = await Promise.all([
        getEvmGasPrice(rpcUrl, chainCfg.id),
        getHotWalletBalance(gasChainId, hotAddress),
        getNativeUsdPrice(gasChainId),
      ])

      // Minimum balance = live gas price × 65,000 gas units × 2 safety buffer
      const gasNeededWei = gasPriceWei * ERC20_GAS_LIMIT
      const gasNeededNative = Number(gasNeededWei) / 1e18
      const minimumBalance = gasNeededNative * 2

      if (amountUsd !== null && amountUsd < DUST_USD && !(nativeUsd > 0)) throw new Error('no price for the gas coin')
      const costUsd = gasNeededNative * nativeUsd
      if (amountUsd !== null && costUsd > Number(wd.fee ?? 0) && costUsd > amountUsd * MAX_COST_SHARE) {
        await parkForReview(wd, costUsd)
        return
      }

      if (nativeBalance < minimumBalance) {
        log.warn(
          { withdrawalId: wd.id, nativeBalance, gasNeededNative, minimumBalance, nativeSymbol, chainId: chainCfg.id },
          'sendWithdrawalOnChain: insufficient gas balance — skipping auto-send',
        )
        void createAdminNotif({
          category: 'WITHDRAWAL',
          title:    `Auto-withdrawal skipped — hot wallet low on ${nativeSymbol} gas`,
          repeatKey: `withdrawal-gas:${wd.id}`,
          body:     `Withdrawal ${wd.id} (${wd.amount} ${wd.coin} on ${wd.network}) cannot be auto-sent: hot wallet has ${nativeBalance.toFixed(6)} ${nativeSymbol} but needs at least ${minimumBalance.toFixed(6)} ${nativeSymbol} for gas. Top up the hot wallet (${hotAddress}), then the withdrawal will retry automatically or you can Mark Sent manually after sending.`,
          href:     '/admin/withdrawals?tab=auto',
          metadata: { withdrawalId: wd.id, nativeBalance, gasNeededNative, nativeSymbol },
        })
        return
      }

      log.info(
        { withdrawalId: wd.id, nativeBalance, gasNeededNative, nativeSymbol },
        'sendWithdrawalOnChain: gas pre-flight passed',
      )
    } catch (err) {
      // Gas check failure is non-fatal — log and proceed. writeContract will fail
      // naturally if gas is truly insufficient, and the catch block below will alert.
      if (amountUsd !== null && amountUsd < DUST_USD) {
        // Retried on the next run; the 15-minute "stuck" alert covers a lasting outage.
        log.warn({ err: errText(err), withdrawalId: wd.id }, 'sendWithdrawalOnChain: cannot check the cost of a tiny payout, not sending')
        return
      }
      log.warn({ err, withdrawalId: wd.id }, 'sendWithdrawalOnChain: gas pre-check errored, proceeding anyway')
    }
  }

  let txHash: `0x${string}` | null
  let seed: Buffer | undefined
  let claimedByUs = false
  const claimToken = randomBytes(16).toString('hex')
  try {
    seed = decryptGasSeed()
    const privateKey = deriveEvmPrivateKeyHex(seed, HOT_WALLET_INDEX)
    const account = privateKeyToAccount(privateKey)

    // Serialize sends from the shared hot wallet per-chain and pin an explicit
    // pending nonce so a concurrent withdrawal/gas-delivery can't collide on the
    // same nonce and silently drop one tx (see hotWalletLock.ts).
    txHash = await withHotWalletLock(chainCfg.id, async () => {
      const lockedAt = Date.now()
      // Re-read inside the lock: an admin reject/refund or a concurrent send may have moved the row on.
      const fresh = await db.withdrawal.findUnique({ where: { id: wd.id }, select: { status: true, txHash: true } })
      if (!fresh || fresh.status !== 'auto_approved' || fresh.txHash) {
        log.info({ withdrawalId: wd.id, status: fresh?.status }, 'sendWithdrawalOnChain: row no longer auto_approved, not broadcasting')
        return null
      }
      const got = await redis.set(evmClaimKey(wd.id), claimToken, 'PX', EVM_CLAIM_TTL_MS, 'NX')
      if (got !== 'OK') {
        log.info({ withdrawalId: wd.id }, 'sendWithdrawalOnChain: another sender holds the claim, not broadcasting')
        return null
      }
      claimedByUs = true

      // Build and sign first. Nothing leaves the server here, so a failing node can simply be swapped.
      const data = encodeFunctionData({
        abi: ERC20_TRANSFER_ABI,
        functionName: 'transfer',
        args: [wd.toAddress as `0x${string}`, parseUnits(String(wd.amount), tokenCfg.decimals)],
      })
      let url = rpcUrl
      let serialized: `0x${string}`
      for (let attempt = 1; ; attempt++) {
        try {
          const client = createWalletClient({ chain: viemChain, transport: http(url, { timeout: 10_000, retryCount: 1 }), account })
          const nonce = await getTransactionCount(url, chainCfg.id, account.address, 'pending')
          const prepared = await client.prepareTransactionRequest({ account, chain: viemChain, nonce, to: tokenCfg.address as `0x${string}`, data } as never)
          serialized = (await client.signTransaction(prepared as never)) as `0x${string}`
          break
        } catch (err) {
          if (!isRpcFault(err)) throw err
          markRpcFailure(url)
          const next = await getLiveRpcUrl(chainCfg.id)
          if (attempt >= MAX_RPC_TRIES || !next || next === url || Date.now() - lockedAt > LOCK_BUDGET_MS / 2) throw err
          log.warn({ withdrawalId: wd.id, err: errText(err) }, 'sendWithdrawalOnChain: RPC failed before broadcast, trying the next one')
          url = next
        }
      }
      if (Date.now() - lockedAt > LOCK_BUDGET_MS) throw new Error('The network was too slow to answer, so nothing was sent')

      // Broadcast exactly once. The hash is already known, so an error can be checked instead of guessed at.
      const hash = keccak256(serialized)
      const pub = createPublicClient({ chain: viemChain, transport: http(url, { timeout: 15_000, retryCount: 0 }) })
      try {
        await pub.sendRawTransaction({ serializedTransaction: serialized })
      } catch (err) {
        const known = await pub.getTransaction({ hash }).then(() => true, () => false)
        log.warn({ err: errText(err), withdrawalId: wd.id, txHash: hash, known }, 'sendWithdrawalOnChain: broadcast returned an error')
        if (!known) {
          markRpcFailure(url)
          throw isDefiniteRejection(err) ? err : new UncertainBroadcastError(hash, err)
        }
      }
      return hash
    })
  } catch (err) {
    seed?.fill(0)
    if (err instanceof UncertainBroadcastError) {
      // It may still land. Hold the claim so the recovery job can't pay the user a second time.
      await redis.set(evmClaimKey(wd.id), claimToken, 'PX', EVM_UNCERTAIN_CLAIM_TTL_MS).catch(() => {})
      log.error({ withdrawalId: wd.id, txHash: err.txHash, err: err.message }, 'sendWithdrawalOnChain: broadcast outcome unknown, holding')
      void createAdminNotif({
        category: 'WITHDRAWAL',
        title:    'Withdrawal may have been sent: check the hash first',
        repeatKey: `withdrawal-uncertain:${wd.id}`,
        body:     `Withdrawal ${wd.id} (${wd.amount} ${wd.coin} on ${wd.network}): the network returned an error during sending (${err.message}). Automatic retry is off for it. Look up ${err.txHash} on the block explorer. If it is there, use Mark Sent with that hash. Only send again or reject if it is not there after 30 minutes.`,
        href:     '/admin/withdrawals?tab=auto',
        metadata: { withdrawalId: wd.id, txHash: err.txHash, error: err.message },
        email:    true,
      })
      return
    }
    if (claimedByUs) await redis.del(evmClaimKey(wd.id)).catch(() => {})
    const msg = errText(err)
    log.error({ err: msg, withdrawalId: wd.id }, 'sendWithdrawalOnChain: on-chain send failed')
    void createAdminNotif({
      category: 'WITHDRAWAL',
      title:    'Auto-withdrawal send FAILED — manual action required',
      repeatKey: `withdrawal-send:${wd.id}`,
      body:     `Withdrawal ${wd.id} (${wd.amount} ${wd.coin} on ${wd.network}) failed to send automatically: ${msg}. It keeps retrying every 2 minutes. To stop waiting, send manually from the hot wallet, then open the withdrawal → Review → Mark Sent (Manual Fallback). Or reject to refund the user.`,
      href:     '/admin/withdrawals?tab=auto',
      metadata: { withdrawalId: wd.id, error: msg },
      email:    true,
    })
    return
  }
  seed.fill(0)
  if (!txHash) return // skipped inside the lock — nothing was broadcast

  // Update DB: withdrawal → sent, pending Transaction → completed, fee ledgered,
  // admin notified. Shared with the Aptos sender so behaviour can't drift.
  try {
    const finalized = await finalizeWithdrawalSent(wd, txHash)
    if (claimedByUs) await redis.del(evmClaimKey(wd.id)).catch(() => {})
    if (!finalized) {
      // The transfer IS on-chain but the row had already left 'auto_approved' (e.g. an admin
      // rejected and refunded it mid-send). Money moved AND was refunded: a human must reconcile.
      void createAdminNotif({
        category: 'WITHDRAWAL',
        title:    'Withdrawal sent on-chain but its status had already changed',
        body:     `Withdrawal ${wd.id} txHash ${txHash} was broadcast, but the row was no longer auto_approved (rejected/refunded concurrently?). Check whether the user was refunded as well and reconcile.`,
        href:     '/admin/withdrawals',
        metadata: { withdrawalId: wd.id, txHash },
        email:    true,
      })
    }
  } catch (err) {
    // On-chain tx is already broadcast — getting the row out of 'auto_approved' is now critical,
    // otherwise the recovery pass would broadcast it again.
    log.error({ err, withdrawalId: wd.id, txHash }, 'sendWithdrawalOnChain: DB update failed after successful on-chain send')
    let salvaged = false
    try {
      const r = await db.withdrawal.updateMany({
        where: { id: wd.id, status: 'auto_approved' },
        data: { status: 'sent', txHash, completedAt: new Date() },
      })
      salvaged = r.count > 0
    } catch (err2) {
      log.error({ err: err2, withdrawalId: wd.id, txHash }, 'sendWithdrawalOnChain: salvage status update also failed')
    }
    // Keep the claim unless the row is safely out of 'auto_approved'; it self-expires as a last resort.
    if (salvaged && claimedByUs) await redis.del(evmClaimKey(wd.id)).catch(() => {})
    void createAdminNotif({
      category: 'WITHDRAWAL',
      title:    'Auto-withdrawal sent on-chain but DB update failed',
      body:     `Withdrawal ${wd.id} txHash ${txHash} was broadcast${salvaged ? ' and the status was salvaged to "sent"' : ' but the status could NOT be updated — set it to "sent" with this txHash manually and do NOT let it be resent'}.`,
      href:     '/admin/withdrawals?tab=auto',
      metadata: { withdrawalId: wd.id, txHash, salvaged },
    })
  }
}

/** Why this withdrawal must not be sent automatically, or null when it may be. */
async function holdReason(wd: AutoWithdrawal): Promise<string | null> {
  if (!(await getWithdrawalTierConfig(db)).autoApproveEnabled) return 'automatic sending is off'
  if (await isPayoutsPaused()) return 'all payouts are paused'
  if ((await getBlockedAddresses()).has(normalizeAddress(wd.toAddress))) {
    await onBlockedAddressUsed(wd.toAddress, wd.userId, `Withdrawal ${wd.id}`)
    return 'the address is on the blocked list'
  }
  if (!(await checkWithdrawalPattern())) return 'the check for coordinated withdrawals did not pass'
  return null
}

/** Hand an auto-approved row back to the admin queue. */
async function holdForApproval(wd: AutoWithdrawal, why: string): Promise<void> {
  // A send already in flight (or of unknown outcome) must not look like it is safe to pay again.
  const held = wd.network.toUpperCase() === 'APTOS' ? await aptosWithdrawalClaimHeld(wd.id) : await evmWithdrawalClaimHeld(wd.id)
  if (held) return
  const moved = await db.withdrawal.updateMany({ where: { id: wd.id, status: 'auto_approved', txHash: null }, data: { status: 'pending' } })
  if (moved.count === 0) return
  log.warn({ withdrawalId: wd.id, why }, 'sendWithdrawalOnChain: not sent, moved to review')
  await createAdminNotif({
    category: 'WITHDRAWAL',
    title:    'Withdrawal waiting for your approval',
    repeatKey: `withdrawal-hold:${wd.id}`,
    body:     `Withdrawal ${wd.id} (${wd.amount} ${wd.coin} on ${wd.network} to ${wd.toAddress}) was not sent because ${why}. Check the hot wallet on the block explorer before you send it by hand.`,
    href:     '/admin/withdrawals',
    metadata: { withdrawalId: wd.id },
  })
}

/** Move a payout that costs more to send than it is worth into the normal review queue. */
async function parkForReview(wd: AutoWithdrawal, costUsd: number): Promise<void> {
  if (await evmWithdrawalClaimHeld(wd.id)) return // a send is in flight or its outcome is unknown
  const moved = await db.withdrawal.updateMany({ where: { id: wd.id, status: 'auto_approved', txHash: null }, data: { status: 'pending' } })
  if (moved.count === 0) return
  log.warn({ withdrawalId: wd.id, costUsd }, 'sendWithdrawalOnChain: network cost not covered, moved to review')
  await createAdminNotif({
    category: 'WITHDRAWAL',
    title:    'Withdrawal needs review: network cost is too high for its size',
    repeatKey: `withdrawal-cost:${wd.id}`,
    body:     `Withdrawal ${wd.id} (${wd.amount} ${wd.coin} on ${wd.network} to ${wd.toAddress}) would cost about $${costUsd.toFixed(4)} to send, and the fee charged was ${Number(wd.fee ?? 0)} ${wd.coin}. It was not sent. Reject it to return the balance to the user, or approve it and send it by hand.`,
    href:     '/admin/withdrawals',
    metadata: { withdrawalId: wd.id, costUsd },
  })
}

/**
 * Alert admins when an auto-approved withdrawal can't be auto-sent because its
 * network isn't wired into any sender. Without this the row sits in
 * auto_approved forever with the balance already debited and nobody notified.
 */
async function alertUnsupportedAutoSend(wd: AutoWithdrawal, reason: string): Promise<void> {
  await createAdminNotif({
    category: 'WITHDRAWAL',
    title:    'Auto-withdrawal needs manual send — unsupported network',
    repeatKey: `withdrawal-send:${wd.id}`,
    body:     `Withdrawal ${wd.id} (${wd.amount} ${wd.coin} on ${wd.network}) is auto-approved but cannot be auto-sent: ${reason}. Send manually from the hot wallet, then Mark Sent (Manual Fallback) — or Reject to refund the user.`,
    href:     '/admin/withdrawals?tab=auto',
    metadata: { withdrawalId: wd.id, network: wd.network, reason },
    email:    true,
  }).catch(() => {})
}
