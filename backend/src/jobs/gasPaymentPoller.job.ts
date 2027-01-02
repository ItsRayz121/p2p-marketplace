// Fallback payment poller — defence-in-depth and PRIMARY detection for TRON.
//
// Runs ~every 60 s. Scans each configured payment network for incoming USDT to the
// gas deposit address, then applies the same matching logic as webhook.routes.ts.
//
//   - EVM (BEP20/ERC20): scans recent blocks via RPC getLogs for Transfer events.
//   - TRON  (TRC20):     queries TronGrid for confirmed TRC20 transfers. Moralis
//                        does NOT support TRON, so the webhook never fires for it —
//                        this poller is the ONLY automatic detection path for TRC20.
//
// On a confirmed, unambiguous match the order is moved to `payment_detected` and gas
// delivery is queued automatically (same path the EVM webhook uses). Ambiguous
// amount matches (>1 candidate order) are parked as unattributed for manual review
// so auto-delivery never credits the wrong user.

import { createPublicClient, http, parseAbiItem } from 'viem'
import { bsc, mainnet } from 'viem/chains'
import { db } from '../lib/prisma'
import { redis } from '../lib/redis'
import { logger } from '../lib/logger'
import { env } from '../lib/env'
import { getAptosHotWalletAddress } from '../lib/gas/aptosWalletService'
import { getEvmHotWalletAddress } from '../lib/gas/gasWalletService'
import { getExtraRpcUrls, orderByRpcHealth, markRpcFailure, markRpcSuccess } from '../lib/gas/rpcFallback'
import { matchAndDeliverGasPayment } from '../lib/gas/gas.matching'
import { getWalletErc20Transfers } from '../lib/moralisClient'
import { createAdminNotif } from '../services/adminNotification.service'

// ERC20 Transfer(from, to, value) — indexed from + to allow topic-filter on 'to'
const TRANSFER_EVENT = parseAbiItem(
  'event Transfer(address indexed from, address indexed to, uint256 value)',
)

// balanceOf — the watchdog's detection method. eth_call is supported by EVERY EVM
// node (including the dataseed nodes that reject getLogs), so reading the deposit
// balance never shares getLogs' failure mode. It's a SECOND, independent way to know
// "money arrived" so a total getLogs outage can never silently swallow a payment.
const BALANCE_OF = parseAbiItem('function balanceOf(address) view returns (uint256)')

// Grace window: attribute payments to orders that expired at most this many ms ago.
// Covers the case where the webhook fired after the order expiry job already ran.
const GRACE_WINDOW_MS = 15 * 60 * 1000 // 15 minutes

// USDT TRC20 contract on TRON mainnet, 6 decimals.
const USDT_TRC20_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
const USDT_TRC20_DECIMALS = 6
// only_confirmed=true returns solidified txs; nominal depth used only for display.
const TRON_CONFIRMED_DEPTH = 19
// On a cold start (no cursor) scan this far back so on-time payments aren't missed.
const TRON_COLD_START_LOOKBACK_MS = 30 * 60 * 1000

// Native USDT on Aptos (Tether) — fungible-asset metadata address, 6 decimals.
// Overridable via PlatformConfig key 'gas_usdt_aptos_asset' (e.g. testnet/alt asset).
const USDT_APTOS_ASSET_DEFAULT = '0x357b0b74bc833e95a115ad22604854d6b0fca151cecd94111770e5d6ffc9dc2b'
const USDT_APTOS_DECIMALS = 6
const APTOS_COLD_START_LOOKBACK_MS = 30 * 60 * 1000

interface NetworkConfig {
  paymentNetwork: string
  viemChain: typeof bsc | typeof mainnet
  // Ordered list of RPC URLs to try (primary first). getLogs/getBlockNumber
  // fall through to the next on failure so one rate-limited node can't stall
  // detection. The first that allows the small getLogs range wins.
  rpcUrls: () => string[]
  usdtContract: `0x${string}`
  usdtDecimals: number
  depositAddressDbKey: string
  depositAddressEnvFn: () => string | undefined
  // Etherscan V2 chain id (BSC 56, Ethereum 1) for the explorer-API scanner —
  // the reliable, indexer-grade detection path (parity with TronGrid/Aptos),
  // used in preference to getLogs whenever ETHERSCAN_API_KEY is configured.
  etherscanChainId: number
  // How many blocks ≈ the scan window. Keeps getLogs range reasonable.
  // BSC  ~0.45 s/block → 700 blocks ≈ 5 min
  // ETH ~12 s/block →  30 blocks ≈ 6 min
  scanBlocks: number
  // Furthest back a scan reaches after an outage. Must cover the 30 minutes an order can still be
  // paid in (15 min to pay + 15 min grace): blocks older than this are skipped for good.
  maxLookbackBlocks: number
  // Minimum block confirmations required before treating the payment as final.
  minConfirmations: number
}

// Dedup + drop falsy. Keeps the operator's configured order.
function uniqUrls(...urls: Array<string | undefined>): string[] {
  return [...new Set(urls.filter((u): u is string => !!u))]
}

// Public BSC "dataseed" nodes answer getBlockNumber fine but REJECT every getLogs
// range query ("Request exceeds defined limit"), so they must never be used for log
// scanning — only Alchemy / publicnode / operator-configured endpoints can serve it.
const GETLOGS_INCAPABLE_RE = /dataseed|ninicoin/i
function getLogsCapable(urls: string[]): string[] {
  return urls.filter((u) => !GETLOGS_INCAPABLE_RE.test(u))
}

// RPC error messages meaning "this block range is too wide / returned too much" —
// recoverable by splitting the range and retrying. Rate-limits, auth, and network
// errors are deliberately NOT matched here: splitting wouldn't help, so on those we
// fall through to the next endpoint instead.
const RANGE_LIMIT_RE = /exceed\w* .*limit|limit exceeded|blocks? range|ranges over|range is too|too many results|response size|more than \d+ results|10000/i
function isRangeLimitError(err: unknown): boolean {
  return RANGE_LIMIT_RE.test((err as Error)?.message ?? '')
}

/** Blocks asked for in one getLogs call. */
const GETLOGS_CHUNK_BLOCKS = 500n

const NETWORK_CONFIGS: NetworkConfig[] = [
  {
    paymentNetwork:      'BEP20',
    viemChain:           bsc,
    // bsc-dataseed.binance.org rejects getLogs ranges ("Request exceeds defined
    // limit"). Prefer operator-configured endpoints, then publicnode (allows
    // getLogs), and keep BSC_RPC_URL last as a getBlockNumber fallback.
    // Alchemy (if ALCHEMY_API_KEY set) first — it serves getLogs reliably, unlike
    // most free public BSC nodes. Then operator endpoints, then publicnode.
    // Multiple INDEPENDENT getLogs-capable endpoints so a single provider being down
    // or rate-limited can't blind detection (publicnode confirmed serving the poller's
    // query; drpc/blastapi/1rpc are reputable getLogs providers). dataseed/ninicoin are
    // kept only as getBlockNumber fallbacks — getLogsCapable() strips them from scans.
    rpcUrls:             () => uniqUrls(
      env.ALCHEMY_API_KEY ? `https://bnb-mainnet.g.alchemy.com/v2/${env.ALCHEMY_API_KEY}` : undefined,
      env.BSC_RPC_URL_PRIMARY,
      env.BSC_RPC_URL_FALLBACK,
      // Operator-added endpoints (BSC_RPC_FALLBACK_URLS, comma-separated) — extend the
      // failover list without a code change.
      ...getExtraRpcUrls('BSC'),
      'https://bsc-rpc.publicnode.com',
      'https://1rpc.io/bnb',
      'https://bsc.drpc.org',
      'https://bsc-mainnet.public.blastapi.io',
      'https://bsc-dataseed1.ninicoin.io',
      env.BSC_RPC_URL,
    ),
    usdtContract:        '0x55d398326f99059fF775485246999027B3197955',
    usdtDecimals:        18,  // Binance-Peg USDT on BSC uses 18 decimals
    depositAddressDbKey: 'gas_usdt_bep20_address',
    depositAddressEnvFn: () => env.GAS_FEE_DEPOSIT_ADDRESS_BEP20,
    etherscanChainId:    56,
    scanBlocks:          700,
    maxLookbackBlocks:   5000, // ~37 min
    minConfirmations:    3,
  },
  {
    paymentNetwork:      'ERC20',
    viemChain:           mainnet,
    rpcUrls:             () => uniqUrls(
      env.ALCHEMY_API_KEY ? `https://eth-mainnet.g.alchemy.com/v2/${env.ALCHEMY_API_KEY}` : undefined,
      env.ETHEREUM_RPC_URL,
      ...getExtraRpcUrls('ETHEREUM'),
      'https://ethereum-rpc.publicnode.com',
      'https://eth.drpc.org',
      'https://1rpc.io/eth',
      'https://rpc.mevblocker.io',
      'https://eth-mainnet.public.blastapi.io',
    ),
    usdtContract:        '0xdAC17F958D2ee523a2206206994597C13D831ec7',
    usdtDecimals:        6,
    depositAddressDbKey: 'gas_usdt_erc20_address',
    depositAddressEnvFn: () => env.GAS_FEE_DEPOSIT_ADDRESS_ERC20,
    etherscanChainId:    1,
    scanBlocks:          30,
    maxLookbackBlocks:   500,  // ~100 min
    minConfirmations:    6,
  },
]

// Heartbeat: record each poller tick so admins can see liveness + health at a
// glance. Read by GET /admin/gas/poller-health. The record accumulates so a
// failing tick still preserves the last successful scan time and block.
//   { lastTickAt, lastSuccessAt, lastErrorAt, lastError, ok, found,
//     currentBlock, syncedBlock, configured }
interface HeartbeatResult {
  ok: boolean
  found?: number
  error?: string
  currentBlock?: number | bigint
  syncedBlock?: number | bigint
  configured?: boolean
}

async function writePollerHeartbeat(network: string, result: HeartbeatResult | number): Promise<void> {
  // Back-compat: a bare number means "successful tick, N found".
  const r: HeartbeatResult = typeof result === 'number' ? { ok: true, found: result } : result
  const key = `gas_poller_health:${network}`
  const now = Date.now()
  try {
    let prev: Record<string, unknown> = {}
    const raw = await redis.get(key)
    if (raw) { try { prev = JSON.parse(raw) as Record<string, unknown> } catch { /* ignore */ } }
    const next: Record<string, unknown> = {
      ...prev,
      // legacy `at` kept so older readers don't break
      at: now,
      lastTickAt: now,
      ok: r.ok,
      configured: r.configured ?? true,
    }
    if (r.found != null) next.found = r.found
    if (r.currentBlock != null) next.currentBlock = Number(r.currentBlock)
    if (r.syncedBlock != null) next.syncedBlock = Number(r.syncedBlock)
    if (r.ok) { next.lastSuccessAt = now; next.lastError = null }
    else { next.lastErrorAt = now; next.lastError = (r.error ?? 'unknown error').slice(0, 300) }
    await redis.set(key, JSON.stringify(next))
  } catch {
    /* best-effort — a heartbeat write failure must never break the poller */
  }
}

// Resolve deposit address: GasChainConfig.depositAddressOverride → PlatformConfig → env var.
// Admins can set the override field in the chain registry without touching PlatformConfig.
async function resolveDepositAddress(dbKey: string, envValue: string | undefined, chainSlug?: string): Promise<string | null> {
  if (chainSlug) {
    const chainCfg = await db.gasChainConfig.findFirst({
      where: { slug: chainSlug.toUpperCase(), isActive: true },
      select: { depositAddressOverride: true },
    }).catch(() => null)
    if (chainCfg?.depositAddressOverride) return chainCfg.depositAddressOverride
  }
  const dbOverride = await db.platformConfig.findUnique({ where: { key: dbKey } })
  if (dbOverride?.value) return dbOverride.value
  return envValue ?? null
}

// ── Idle ticks ──────────────────────────────────────────────────────────────────
// Most ticks have no order waiting on any network, yet each one used to cost ~13
// queries. One grouped count per tick now tells every scanner whether it is idle.

const ACTIONABLE_STATUSES = ['payment_pending', 'payment_uploaded', 'expired'] as const

function actionableWhere(graceCutoff: Date) {
  return { status: { in: [...ACTIONABLE_STATUSES] }, expiresAt: { gte: graceCutoff } }
}

/** Orders that could still receive a payment, per network, counted at the start of the tick. */
type OpenOrders = ReadonlyMap<string, number>

/** Null when the count fails: every scanner then counts for itself, exactly as before. */
async function countOpenOrders(): Promise<OpenOrders | null> {
  try {
    const rows = await db.gasFeeOrder.groupBy({
      by: ['paymentNetwork'],
      where: actionableWhere(new Date(Date.now() - GRACE_WINDOW_MS)),
      _count: { _all: true },
    })
    return new Map(rows.map((r) => [r.paymentNetwork, r._count._all]))
  } catch (err) {
    logger.warn({ err }, 'gasPaymentPoller: grouped open-order count failed — counting per network')
    return null
  }
}

function isIdle(open: OpenOrders | null, network: string): boolean {
  return open !== null && (open.get(network) ?? 0) === 0
}

/** This network's open orders: the tick's shared count, or its own query when that failed. */
async function openOrdersFor(open: OpenOrders | null, network: string, graceCutoff: Date): Promise<number> {
  if (open) return open.get(network) ?? 0
  return db.gasFeeOrder.count({ where: { paymentNetwork: network, ...actionableWhere(graceCutoff) } })
}

// On an idle tick the deposit address only feeds the "is it configured?" health card, so
// it may be a few minutes old. A tick with an open order ALWAYS reads it fresh.
const IDLE_ADDRESS_TTL_MS = 10 * 60 * 1000
const idleAddressCache = new Map<string, { at: number; address: string }>()
/** Test hook. */
export function resetIdleAddressCache(): void { idleAddressCache.clear() }

async function depositAddressFor(network: string, idle: boolean, resolve: () => Promise<string | null>): Promise<string | null> {
  if (idle) {
    const hit = idleAddressCache.get(network)
    if (hit && Date.now() - hit.at < IDLE_ADDRESS_TTL_MS) return hit.address
  }
  const address = await resolve()
  // "Not configured" is never cached, so a fix shows on the next tick.
  if (address) idleAddressCache.set(network, { at: Date.now(), address })
  else idleAddressCache.delete(network)
  return address
}

/** EVM deposit address, resolved the SAME way order creation does: override → env → HD hot wallet. */
async function resolveEvmDepositAddress(cfg: NetworkConfig): Promise<string | null> {
  return (await resolveDepositAddress(cfg.depositAddressDbKey, cfg.depositAddressEnvFn(), cfg.paymentNetwork))
    ?? getEvmHotWalletAddress()
}

// ── EVM last-resort fallback (Moralis Web3 Data API) ─────────────────────────────
// Reached ONLY when Etherscan and EVERY getLogs RPC endpoint have failed, so it runs
// essentially never in steady state (≈zero CU) and is never the primary detection
// path — pure defence-in-depth so a total getLogs outage can't blind us. Returns the
// number of incoming USDT transfers processed, or null when Moralis is unavailable /
// unconfigured (so the caller falls through to the balance watchdog + alert).
async function scanViaMoralis(
  cfg: NetworkConfig,
  depositAddress: string,
  currentBlock: number,
  graceCutoff: Date,
  fromBlock: number,
): Promise<number | null> {
  const transfers = await getWalletErc20Transfers({
    chain: cfg.paymentNetwork === 'BEP20' ? 'BSC' : 'ETH',
    address: depositAddress,
    contractAddress: cfg.usdtContract,
    fromBlock,
    limit: 100,
  })
  if (transfers == null) return null // Moralis unavailable → caller handles the blackout

  let processed = 0
  for (const t of transfers) {
    // Only INCOMING USDT to our deposit address is a payment.
    if (!t.toAddress || t.toAddress.toLowerCase() !== depositAddress.toLowerCase()) continue
    const confirmations = currentBlock - t.blockNumber
    if (!Number.isSafeInteger(confirmations) || confirmations < cfg.minConfirmations) continue
    let incoming: number
    try { incoming = Number(BigInt(t.rawValue)) / Math.pow(10, cfg.usdtDecimals) } catch { continue }
    if (!Number.isFinite(incoming) || incoming <= 0) continue
    await matchAndDeliverGasPayment({
      source: 'poller',
      paymentNetwork: cfg.paymentNetwork,
      txHash: t.txHash,
      incoming,
      confirmations,
      ...(t.fromAddress ? { senderAddress: t.fromAddress } : {}),
      depositAddress,
      graceCutoff,
      getBlockTimestampMs: async () => t.blockTimestampMs,
    })
    processed++
  }
  return processed
}

/** Ticks to wait for a payment's block time before handing it to staff (inside the 15-min grace window). */
const MAX_BLOCK_TIME_RETRIES = 5

// ── EVM scanner (getLogs) ───────────────────────────────────────────────────────
async function scanNetwork(cfg: NetworkConfig, open: OpenOrders | null): Promise<void> {
  // Resolve the deposit address the SAME way order creation does:
  //   env override → platformConfig override → HD-mnemonic EVM hot wallet.
  // Previously this only checked env/DB, so a mnemonic-only deployment resolved
  // null and the poller silently returned — leaving BEP20/ERC20 unscanned and
  // showing "no scan yet" in the admin health card.
  const idleAtStart = isIdle(open, cfg.paymentNetwork)
  let depositAddress = await depositAddressFor(cfg.paymentNetwork, idleAtStart, () => resolveEvmDepositAddress(cfg))
  if (!depositAddress) {
    await writePollerHeartbeat(cfg.paymentNetwork, { ok: false, configured: false, error: 'No deposit address configured (env, platformConfig, or mnemonic)' })
    return
  }

  // Determine block range: last-checked block → current block.
  const redisKey = `gas_poller_last_block:${cfg.paymentNetwork}`
  const rpcUrls = cfg.rpcUrls()
  if (rpcUrls.length === 0) {
    await writePollerHeartbeat(cfg.paymentNetwork, { ok: false, configured: false, error: 'No RPC URL configured' })
    return
  }

  // Build a client over the first RPC URL that answers getBlockNumber. Returns
  // the client + which URL it used so getLogs can start there and fall through.
  let client: ReturnType<typeof createPublicClient> | undefined
  let currentBlock: bigint | undefined
  for (const url of orderByRpcHealth(rpcUrls)) {
    try {
      const c = createPublicClient({ chain: cfg.viemChain, transport: http(url, { timeout: 10_000 }) })
      currentBlock = await c.getBlockNumber()
      client = c
      markRpcSuccess(url)
      break
    } catch {
      markRpcFailure(url) // cool it down so the next runs skip it instead of waiting out its timeout
    }
  }
  if (!client || currentBlock === undefined) {
    await writePollerHeartbeat(cfg.paymentNetwork, { ok: false, error: `All ${rpcUrls.length} RPC endpoint(s) unreachable (getBlockNumber failed)` })
    return
  }

  const storedBlockRaw = await redis.get(redisKey)
  const syncedBlock = storedBlockRaw ? BigInt(storedBlockRaw) : null

  // Skip the (expensive) getLogs when there are no actionable orders, but still
  // record a healthy heartbeat with the current/synced block so admins can see
  // the poller is alive and how far it has synced.
  //
  // This count must stay AFTER the getBlockNumber read above and must not use the
  // tick's shared count: idling moves the cursor to that block, so an order created
  // (and paid) between an earlier count and the block read would be skipped for good.
  const graceCutoff = new Date(Date.now() - GRACE_WINDOW_MS)
  const activeOrExpired = await db.gasFeeOrder.count({
    where: { paymentNetwork: cfg.paymentNetwork, ...actionableWhere(graceCutoff) },
  })
  if (activeOrExpired === 0) {
    // Nothing to match, so nothing can be missed: move the cursor up to the confirmed
    // tip. Previously it stayed wherever the last real scan left it, so the admin card
    // showed tens of thousands of blocks "behind" even though the poller was healthy
    // (an order created later only ever scans the recent window anyway).
    const idleTip = currentBlock - BigInt(cfg.minConfirmations)
    if (idleTip > 0n && (syncedBlock === null || idleTip > syncedBlock)) {
      await redis.set(redisKey, idleTip.toString())
    }
    await writePollerHeartbeat(cfg.paymentNetwork, { ok: true, found: 0, currentBlock, syncedBlock: idleTip > 0n ? idleTip : (syncedBlock ?? currentBlock) })
    return
  }

  // An order appeared since the tick started: never match payments on a cached address.
  if (idleAtStart) {
    depositAddress = await depositAddressFor(cfg.paymentNetwork, false, () => resolveEvmDepositAddress(cfg))
    if (!depositAddress) {
      await writePollerHeartbeat(cfg.paymentNetwork, { ok: false, configured: false, error: 'No deposit address configured (env, platformConfig, or mnemonic)' })
      return
    }
  }

  // Only scan up to a "safe tip" that is already minConfirmations deep. Scanning
  // (and advancing the cursor) all the way to the chain head would skip a payment
  // sitting in the last few blocks (confirmations < threshold) AND move the cursor
  // past it, so it would never be re-scanned once confirmed. Capping the ceiling
  // here guarantees every block we attribute is already final and the cursor never
  // jumps a not-yet-confirmed payment.
  const safeToBlock = currentBlock - BigInt(cfg.minConfirmations)
  if (safeToBlock <= 0n) {
    await writePollerHeartbeat(cfg.paymentNetwork, { ok: true, found: 0, currentBlock, syncedBlock: syncedBlock ?? 0n })
    return
  }

  const fromBlock = syncedBlock != null ? syncedBlock + 1n : safeToBlock - BigInt(cfg.scanBlocks)

  // Nothing new (confirmed) since last run.
  if (fromBlock > safeToBlock) {
    await writePollerHeartbeat(cfg.paymentNetwork, { ok: true, found: 0, currentBlock, syncedBlock: syncedBlock ?? safeToBlock })
    return
  }

  // Cap the total window so a long downtime doesn't try to replay the whole chain.
  const maxRange = BigInt(cfg.maxLookbackBlocks)
  const effectiveFrom = fromBlock < safeToBlock - maxRange ? safeToBlock - maxRange : fromBlock

  // Watchdog baseline: read the deposit's current USDT balance via eth_call (supported
  // by ANY node, even ones that reject getLogs — a detection method that does NOT share
  // getLogs' failure mode). If a getLogs scan later fails outright while this balance has
  // RISEN, a payment landed during a detection blackout and we alert loudly so it can
  // never be silently swallowed. Best-effort: a failed read just skips the check.
  const balanceKey = `gas_poller_balance_baseline:${cfg.paymentNetwork}`
  async function readDepositBalance(): Promise<bigint | null> {
    try {
      return (await client!.readContract({
        address: cfg.usdtContract,
        abi: [BALANCE_OF],
        functionName: 'balanceOf',
        args: [depositAddress as `0x${string}`],
      })) as bigint
    } catch (err) {
      logger.warn({ err, network: cfg.paymentNetwork }, 'gasPaymentPoller: balanceOf watchdog read failed')
      return null
    }
  }
  const currentBalance = await readDepositBalance()
  const storedBalanceRaw = await redis.get(balanceKey)
  const baselineBalance = storedBalanceRaw ? BigInt(storedBalanceRaw) : null

  // getLogs across [effectiveFrom, safeToBlock] using only getLogs-CAPABLE endpoints
  // (dataseed nodes answer getBlockNumber but reject every range query). Each endpoint
  // is tried in turn; if none takes it and one said it was too wide we SPLIT it in half and
  // retry — a node that can't serve 500 blocks can almost always serve 50 or 1. This
  // means a single over-wide or rate-limited call can no longer stall detection: the
  // OLD code stopped at the failed chunk and never advanced the cursor, leaving BEP20
  // permanently stuck behind the chain head (the "Request exceeds defined limit" loop).
  const logRpcUrls = orderByRpcHealth(getLogsCapable(rpcUrls))
  if (logRpcUrls.length === 0) {
    await writePollerHeartbeat(cfg.paymentNetwork, { ok: false, error: 'No getLogs-capable RPC endpoint configured (only dataseed nodes, which reject getLogs)', currentBlock, syncedBlock: syncedBlock ?? effectiveFrom })
    return
  }

  function getLogsOnce(url: string, from: bigint, to: bigint) {
    const c = createPublicClient({ chain: cfg.viemChain, transport: http(url, { timeout: 15_000 }) })
    return c.getLogs({
      address: cfg.usdtContract,
      event:   TRANSFER_EVENT,
      args:    { to: depositAddress as `0x${string}` },
      fromBlock: from,
      toBlock:   to,
    })
  }
  type LogChunk = Awaited<ReturnType<typeof getLogsOnce>>

  // Cap recursion so a single block no endpoint can serve can't spin forever.
  const MAX_SPLIT_DEPTH = 14

  async function getLogsRange(from: bigint, to: bigint, depth: number): Promise<LogChunk> {
    let tooWide = false
    let primaryErr: unknown // error from the PREFERRED endpoint (Alchemy) — surfaced to admins
    for (let i = 0; i < logRpcUrls.length; i++) {
      const url = logRpcUrls[i]!
      try {
        const out = await getLogsOnce(url, from, to)
        markRpcSuccess(url)
        return out
      } catch (err) {
        if (i === 0) primaryErr = err
        if (isRangeLimitError(err)) tooWide = true
        else markRpcFailure(url)
        logger.warn({ network: cfg.paymentNetwork, rpc: url, from: from.toString(), to: to.toString(), err: (err as Error)?.message }, 'gasPaymentPoller: getLogs failed on RPC — trying next')
      }
    }
    // Split only when no endpoint takes the full range: Alchemy's free plan allows 10 blocks, so splitting
    // on its refusal turned one 500-block read into ~64 calls on the key that withdrawals share.
    if (tooWide && to > from && depth < MAX_SPLIT_DEPTH) {
      const mid = from + (to - from) / 2n
      return [...await getLogsRange(from, mid, depth + 1), ...await getLogsRange(mid + 1n, to, depth + 1)]
    }
    if (primaryErr instanceof Error) throw primaryErr
    throw new Error(typeof primaryErr === 'string' ? primaryErr : 'getLogs failed on all getLogs-capable RPC endpoints')
  }

  let logs: LogChunk
  try {
    logs = []
    for (let from = effectiveFrom; from <= safeToBlock; from += GETLOGS_CHUNK_BLOCKS) {
      const end = from + GETLOGS_CHUNK_BLOCKS - 1n
      logs.push(...await getLogsRange(from, end < safeToBlock ? end : safeToBlock, 0))
    }
  } catch (err) {
    // Every capable endpoint failed even after splitting — record the PREFERRED
    // endpoint's error (not a noisy dataseed one) and retry next tick.
    logger.warn({ err, network: cfg.paymentNetwork, from: effectiveFrom.toString(), to: safeToBlock.toString() }, 'gasPaymentPoller: getLogs failed on all capable RPCs — trying Moralis fallback')

    // LAST-RESORT fallback (Etherscan + every getLogs RPC are down): Moralis Web3
    // Data API. If it serves the scan we re-baseline the watchdog (payments are
    // accounted for) but deliberately DO NOT advance the block cursor — once getLogs
    // recovers it re-scans this same range and matchAndDeliver dedups by txHash, so a
    // Moralis indexing gap can never silently lose a payment.
    const moralisCount = await scanViaMoralis(cfg, depositAddress, Number(currentBlock), graceCutoff, Number(effectiveFrom)).catch(() => null)
    if (moralisCount != null && moralisCount > 0) {
      // Moralis attributed real payments → the balance rise is accounted for. Re-baseline
      // and report a healthy tick. Cursor stays put so getLogs re-scans (deduped) on recovery.
      if (currentBalance != null) await redis.set(balanceKey, currentBalance.toString())
      await writePollerHeartbeat(cfg.paymentNetwork, { ok: true, found: moralisCount, currentBlock, syncedBlock: syncedBlock ?? effectiveFrom })
      logger.info({ network: cfg.paymentNetwork, count: moralisCount }, 'gasPaymentPoller: Moralis fallback attributed transfers while getLogs was down')
      return
    }
    // Moralis found nothing (or was unavailable) → fall through to the balance watchdog,
    // so a payment that landed while BOTH getLogs and Moralis are blind still alerts.

    // Watchdog: getLogs is blind right now (and Moralis did not attribute the payment). If the deposit balance ROSE vs the last
    // baseline, a payment landed during the blackout — alert admins so it can be
    // attributed manually. The block cursor is NOT advanced, so detection auto-recovers
    // and re-scans these blocks once any getLogs provider responds again.
    let watchdogNote = ''
    if (currentBalance != null && baselineBalance != null && currentBalance > baselineBalance) {
      const deltaUsdt = Number(currentBalance - baselineBalance) / Math.pow(10, cfg.usdtDecimals)
      watchdogNote = ` — ⚠️ balance rose ~${deltaUsdt} USDT while blind (admin alerted)`
      logger.error({ network: cfg.paymentNetwork, deltaUsdt }, 'gasPaymentPoller: BALANCE ROSE while getLogs unavailable — possible undetected payment')
      void createAdminNotif({
        category: 'GAS',
        title: `⚠️ Gas ${cfg.paymentNetwork}: payment may be undetected (getLogs down)`,
        body: `The ${cfg.paymentNetwork} deposit balance increased by ~${deltaUsdt} USDT, but getLogs is failing on every provider so the poller could not attribute it automatically.\n\n` +
          `Deposit address: ${depositAddress}\nBlind range: ${effectiveFrom}-${safeToBlock}\nUnderlying error: ${(err as Error)?.message ?? 'unknown'}\n\n` +
          `Detection auto-recovers once any getLogs provider responds (the block cursor was not advanced). If it doesn't clear shortly, attribute the payment manually in Admin → Gas.`,
        href: '/admin/gas',
        telegram: true,
      })
    }
    // Re-baseline so we alert at most once per balance increment, not every 60s tick.
    if (currentBalance != null) await redis.set(balanceKey, currentBalance.toString())

    await writePollerHeartbeat(cfg.paymentNetwork, { ok: false, error: `getLogs failed (range ${effectiveFrom}-${safeToBlock}) via ${logRpcUrls[0]}: ${(err as Error)?.message ?? 'all getLogs-capable endpoints rejected the range'}${watchdogNote}`, currentBlock, syncedBlock: syncedBlock ?? effectiveFrom })
    return
  }

  async function readBlockTimeMs(blockNumber: bigint): Promise<number | null> {
    for (const url of orderByRpcHealth(rpcUrls)) {
      try {
        const c = createPublicClient({ chain: cfg.viemChain, transport: http(url, { timeout: 8_000 }) })
        return Number((await c.getBlock({ blockNumber })).timestamp) * 1000
      } catch { /* try the next endpoint */ }
    }
    logger.warn({ network: cfg.paymentNetwork, block: blockNumber.toString() }, 'gasPaymentPoller: no RPC could return the block time')
    return null
  }

  const totalFound = logs.length
  for (const log of logs) {
    const txHash = log.transactionHash
    if (!txHash) continue
    const rawValue = log.args.value
    if (rawValue === undefined || rawValue === null) continue
    const confirmations = log.blockNumber != null ? Number(currentBlock) - Number(log.blockNumber) : 0
    if (confirmations < cfg.minConfirmations) continue
    const incoming = Number(rawValue) / Math.pow(10, cfg.usdtDecimals)
    if (!Number.isFinite(incoming) || incoming <= 0) continue
    const senderAddress = log.args.from ?? undefined
    const blockTimestampMs = log.blockNumber != null ? await readBlockTimeMs(log.blockNumber) : null
    if (blockTimestampMs === null && log.blockNumber != null) {
      // No RPC could give the time, and the matcher won't release gas without it. Stop here and
      // retry from this block next tick; after a few tries let the matcher park it for staff.
      const failKey = `gas_poller_blocktime_fail:${txHash}`
      const fails = await redis.incr(failKey)
      await redis.expire(failKey, 3600)
      if (fails < MAX_BLOCK_TIME_RETRIES) {
        if (log.blockNumber > effectiveFrom) await redis.set(redisKey, (log.blockNumber - 1n).toString())
        await writePollerHeartbeat(cfg.paymentNetwork, { ok: false, error: `Could not read the time of block ${log.blockNumber}; retrying`, currentBlock, syncedBlock: log.blockNumber - 1n })
        return
      }
    }
    await matchAndDeliverGasPayment({
      source: 'poller',
      paymentNetwork: cfg.paymentNetwork,
      txHash,
      incoming,
      confirmations,
      ...(senderAddress !== undefined ? { senderAddress } : {}),
      depositAddress,
      graceCutoff,
      getBlockTimestampMs: async () => blockTimestampMs,
    })
  }

  // Advance the durable cursor only after the full window scanned successfully, and
  // re-baseline the watchdog (getLogs handled attribution, so the balance is accounted
  // for — the next blackout compares against this point).
  await redis.set(redisKey, safeToBlock.toString())
  if (currentBalance != null) await redis.set(balanceKey, currentBalance.toString())
  await writePollerHeartbeat(cfg.paymentNetwork, { ok: true, found: totalFound, currentBlock, syncedBlock: safeToBlock })

  if (totalFound > 0) {
    logger.info({ network: cfg.paymentNetwork, count: totalFound, from: effectiveFrom.toString(), to: safeToBlock.toString() }, 'gasPaymentPoller: found Transfer events')
  }
}

// ── EVM scanner (Etherscan V2 explorer API) ─────────────────────────────────────
// Indexer-grade detection for BEP20/ERC20 — the reliable primary path, used in
// preference to getLogs whenever ETHERSCAN_API_KEY is set. Mirrors the TRON
// (TronGrid) and Aptos (indexer) approach: query the deposit address's USDT token
// transfers from a maintained explorer index instead of depending on a public
// archive node honouring getLogs. Etherscan V2 uses ONE key across all chains via
// the `chainid` param (BSC 56, Ethereum 1).
const ETHERSCAN_V2_BASE = 'https://api.etherscan.io/v2/api'

// Etherscan's FREE tier does NOT cover every chain — BSC (chainid=56) returns
// "Free API access is not supported for this chain. Please upgrade your api plan".
// When we see that plan-gate response we cache a per-chain skip flag so we stop
// wasting a failing call every tick and go straight to the getLogs/Alchemy scanner.
// The flag auto-expires, so the (faster, indexer-grade) Etherscan path resumes by
// itself if the operator later upgrades to a paid plan that covers the chain.
const ETHERSCAN_UNSUPPORTED_TTL_S = 6 * 60 * 60
function etherscanUnsupportedKey(chainId: number) { return `gas_etherscan_unsupported:${chainId}` }
function isEtherscanPlanGate(msg: string | undefined): boolean {
  return !!msg && /not supported for this chain|upgrade your api plan/i.test(msg)
}
async function markEtherscanUnsupported(chainId: number, msg: string): Promise<void> {
  try {
    await redis.set(etherscanUnsupportedKey(chainId), msg.slice(0, 200))
    await redis.expire(etherscanUnsupportedKey(chainId), ETHERSCAN_UNSUPPORTED_TTL_S)
  } catch { /* best-effort — never break the poller over a flag write */ }
}
async function isEtherscanUnsupported(chainId: number): Promise<boolean> {
  try { return (await redis.get(etherscanUnsupportedKey(chainId))) != null } catch { return false }
}

interface EtherscanTokenTx {
  blockNumber?: string
  timeStamp?: string
  hash?: string
  from?: string
  to?: string
  value?: string
  contractAddress?: string
  tokenDecimal?: string
  confirmations?: string
}

// Current head block via Etherscan proxy — used only on a cold start so we begin
// scanning from a recent block (not chain genesis, which would surface ancient
// transfers as "unattributed" and spam admins).
async function getEtherscanBlockNumber(chainId: number, apiKey: string): Promise<number | null> {
  const url = new URL(ETHERSCAN_V2_BASE)
  url.searchParams.set('chainid', String(chainId))
  url.searchParams.set('module', 'proxy')
  url.searchParams.set('action', 'eth_blockNumber')
  url.searchParams.set('apikey', apiKey)
  try {
    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) return null
    const json = (await res.json()) as { result?: string }
    // Plan-gate (e.g. BSC on the free tier): cache a skip flag and bail to fallback.
    if (typeof json.result === 'string' && isEtherscanPlanGate(json.result)) {
      await markEtherscanUnsupported(chainId, json.result)
      return null
    }
    if (!json.result) return null
    const n = Number(BigInt(json.result))
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

async function scanEvmExplorer(cfg: NetworkConfig, open: OpenOrders | null): Promise<void> {
  const apiKey = env.ETHERSCAN_API_KEY
  if (!apiKey) { await scanNetwork(cfg, open); return } // no key → fall back to getLogs
  // This chain isn't covered by the current Etherscan plan (cached) — don't waste a
  // failing call every tick; use the getLogs/Alchemy scanner directly.
  if (await isEtherscanUnsupported(cfg.etherscanChainId)) { await scanNetwork(cfg, open); return }

  const depositAddress = await depositAddressFor(cfg.paymentNetwork, isIdle(open, cfg.paymentNetwork), () => resolveEvmDepositAddress(cfg))
  if (!depositAddress) {
    await writePollerHeartbeat(cfg.paymentNetwork, { ok: false, configured: false, error: 'No deposit address configured (env, platformConfig, or mnemonic)' })
    return
  }

  // Skip the API call entirely when nothing is awaiting payment.
  const graceCutoff = new Date(Date.now() - GRACE_WINDOW_MS)
  const actionable = await openOrdersFor(open, cfg.paymentNetwork, graceCutoff)
  if (actionable === 0) { await writePollerHeartbeat(cfg.paymentNetwork, { ok: true, found: 0 }); return }

  // Durable cursor: last block we've fully scanned. Cold start anchors to the
  // current head minus the scan window so we never replay old history.
  const cursorKey = `gas_poller_explorer_block:${cfg.paymentNetwork}`
  const storedBlock = await redis.get(cursorKey)
  let startBlock: number
  if (storedBlock) {
    startBlock = Number(storedBlock) + 1
  } else {
    const head = await getEtherscanBlockNumber(cfg.etherscanChainId, apiKey)
    // Cold-start anchor failed. DON'T give up — if we returned here with no cursor
    // set, every subsequent tick would also be a cold start that fails identically,
    // permanently stalling detection. Fall back to the getLogs/Alchemy scanner so
    // payments are still detected (and the explorer path retries next tick).
    if (head == null) {
      logger.warn({ network: cfg.paymentNetwork }, 'gasPaymentPoller: Etherscan eth_blockNumber failed on cold start — falling back to getLogs/RPC scanner')
      return scanNetwork(cfg, open)
    }
    startBlock = Math.max(0, head - cfg.scanBlocks)
  }

  const url = new URL(ETHERSCAN_V2_BASE)
  url.searchParams.set('chainid', String(cfg.etherscanChainId))
  url.searchParams.set('module', 'account')
  url.searchParams.set('action', 'tokentx')
  url.searchParams.set('address', depositAddress)
  url.searchParams.set('contractaddress', cfg.usdtContract)
  url.searchParams.set('startblock', String(startBlock))
  url.searchParams.set('endblock', '999999999')
  url.searchParams.set('page', '1')
  url.searchParams.set('offset', '100')
  url.searchParams.set('sort', 'asc')
  url.searchParams.set('apikey', apiKey)

  // On ANY Etherscan failure (HTTP error, rate limit, transient outage) fall back to
  // the getLogs/Alchemy scanner rather than skipping this tick — Etherscan being
  // degraded must never block payment detection. The explorer path retries next tick.
  let result: EtherscanTokenTx[]
  try {
    const res = await fetch(url.toString(), { signal: AbortSignal.timeout(12_000) })
    if (!res.ok) {
      logger.warn({ network: cfg.paymentNetwork, status: res.status }, 'gasPaymentPoller: Etherscan HTTP error — falling back to getLogs/RPC scanner')
      return scanNetwork(cfg, open)
    }
    const json = (await res.json()) as { status?: string; message?: string; result?: EtherscanTokenTx[] | string }
    // Etherscan returns result as a STRING message on status "0" (empty set OR error).
    if (typeof json.result === 'string') {
      if (/no transactions found/i.test(json.result) || json.status === '1') {
        await writePollerHeartbeat(cfg.paymentNetwork, { ok: true, found: 0 })
        return
      }
      if (isEtherscanPlanGate(json.result)) await markEtherscanUnsupported(cfg.etherscanChainId, json.result)
      logger.warn({ network: cfg.paymentNetwork, msg: json.result }, 'gasPaymentPoller: Etherscan returned error/limit — falling back to getLogs/RPC scanner')
      return scanNetwork(cfg, open)
    }
    result = json.result ?? []
  } catch (err) {
    logger.warn({ err, network: cfg.paymentNetwork }, 'gasPaymentPoller: Etherscan fetch errored — falling back to getLogs/RPC scanner')
    return scanNetwork(cfg, open)
  }

  if (result.length === 0) { await writePollerHeartbeat(cfg.paymentNetwork, { ok: true, found: 0 }); return }

  // Advance the cursor to the highest CONFIRMED block in the page (any direction —
  // including our own outgoing deliveries/refunds), so a page full of outgoing txs
  // can't stall the cursor. Every confirmed INCOMING transfer up to that block is
  // matched in this same pass, so we never advance past an unprocessed payment.
  // Not-yet-confirmed transfers sit in more-recent blocks and stay behind the
  // cursor until they mature (matchAndDeliver dedupes any boundary tx re-seen).
  let cursorBlock = startBlock - 1
  let processed = 0
  for (const t of result) {
    const txHash = t.hash
    if (!txHash) continue
    const confirmations = Number(t.confirmations ?? 0)
    const blockNum = Number(t.blockNumber ?? 0)
    if (!Number.isSafeInteger(confirmations) || confirmations < cfg.minConfirmations) continue
    if (!Number.isSafeInteger(blockNum) || blockNum < startBlock) continue

    // This block is final: it's safe to move the cursor past it.
    if (blockNum > cursorBlock) cursorBlock = blockNum

    // Only INCOMING USDT to our deposit address is a payment.
    if (!t.to || t.to.toLowerCase() !== depositAddress.toLowerCase()) continue
    if (t.contractAddress?.toLowerCase() !== cfg.usdtContract.toLowerCase()) continue

    const raw = t.value
    if (!raw) continue
    let incoming: number
    try { incoming = Number(BigInt(raw)) / Math.pow(10, cfg.usdtDecimals) } catch { continue }
    if (!Number.isFinite(incoming) || incoming <= 0) continue

    const tsMs = t.timeStamp ? Number(t.timeStamp) * 1000 : null
    await matchAndDeliverGasPayment({
      source: 'poller',
      paymentNetwork: cfg.paymentNetwork,
      txHash,
      incoming,
      confirmations,
      ...(t.from ? { senderAddress: t.from } : {}),
      depositAddress,
      graceCutoff,
      getBlockTimestampMs: async () => tsMs,
    })
    processed++
  }

  if (cursorBlock >= startBlock) await redis.set(cursorKey, String(cursorBlock))
  await writePollerHeartbeat(cfg.paymentNetwork, { ok: true, found: processed })
  if (processed > 0) {
    logger.info({ network: cfg.paymentNetwork, count: processed, fromBlock: startBlock, toBlock: cursorBlock }, 'gasPaymentPoller: Etherscan found USDT transfers')
  }
}

// ── TRON scanner (TronGrid) ─────────────────────────────────────────────────────
// Moralis can't see TRON, so this is the primary detection path for TRC20 payments.
interface TronTrc20Tx {
  transaction_id?: string
  block_timestamp?: number
  from?: string
  to?: string
  value?: string
  type?: string
  token_info?: { address?: string; decimals?: number; symbol?: string }
}

async function scanTron(open: OpenOrders | null): Promise<void> {
  const base = env.TRON_FULLNODE_URL
  if (!base) { await writePollerHeartbeat('TRC20', { ok: false, configured: false, error: 'TRON_FULLNODE_URL not set' }); return }

  const depositAddress = await depositAddressFor('TRC20', isIdle(open, 'TRC20'), () => resolveDepositAddress('gas_usdt_trc20_address', env.GAS_FEE_DEPOSIT_ADDRESS_TRC20, 'TRON'))
  if (!depositAddress) { await writePollerHeartbeat('TRC20', { ok: false, configured: false, error: 'TRC20 deposit address not configured' }); return }

  const graceCutoff = new Date(Date.now() - GRACE_WINDOW_MS)
  const actionable = await openOrdersFor(open, 'TRC20', graceCutoff)
  if (actionable === 0) { await writePollerHeartbeat('TRC20', 0); return }

  const cursorKey = `gas_poller_last_ts:TRC20`
  const storedTs = await redis.get(cursorKey)
  const minTimestamp = storedTs ? Number(storedTs) : Date.now() - TRON_COLD_START_LOOKBACK_MS

  const url = new URL(`${base.replace(/\/$/, '')}/v1/accounts/${depositAddress}/transactions/trc20`)
  url.searchParams.set('only_to', 'true')
  url.searchParams.set('only_confirmed', 'true')
  url.searchParams.set('contract_address', USDT_TRC20_CONTRACT)
  url.searchParams.set('limit', '50')
  url.searchParams.set('order_by', 'block_timestamp,asc')
  url.searchParams.set('min_timestamp', String(minTimestamp))

  const headers: Record<string, string> = {}
  // Header name matches the rest of the codebase's TronGrid calls.
  if (env.TRONGRID_API_KEY) headers['TRON-PRO-API-KEY'] = env.TRONGRID_API_KEY

  let transfers: TronTrc20Tx[]
  try {
    const res = await fetch(url.toString(), { headers, signal: AbortSignal.timeout(10_000) })
    if (!res.ok) {
      logger.warn({ status: res.status, network: 'TRC20' }, 'gasPaymentPoller: TronGrid request failed — will retry next tick')
      await writePollerHeartbeat('TRC20', { ok: false, error: `TronGrid HTTP ${res.status}` })
      return // don't advance cursor
    }
    const json = (await res.json()) as { data?: TronTrc20Tx[]; success?: boolean }
    transfers = json.data ?? []
  } catch (err) {
    logger.warn({ err, network: 'TRC20' }, 'gasPaymentPoller: TronGrid fetch errored — will retry next tick')
    await writePollerHeartbeat('TRC20', { ok: false, error: `TronGrid fetch error: ${(err as Error)?.message ?? 'unknown'}` })
    return // don't advance cursor
  }

  if (transfers.length === 0) { await writePollerHeartbeat('TRC20', 0); return }

  logger.info({ network: 'TRC20', count: transfers.length }, 'gasPaymentPoller: found TRC20 transfers')

  let maxTs = minTimestamp
  for (const t of transfers) {
    const ts = Number(t.block_timestamp ?? 0)
    if (ts > maxTs) maxTs = ts

    const txHash = t.transaction_id
    if (!txHash) continue
    // Verify the returned transfer independently of the provider's query filters.
    if (t.type !== 'Transfer' || t.to !== depositAddress) continue
    if (t.token_info?.address !== USDT_TRC20_CONTRACT) continue

    const raw = t.value
    if (!raw) continue
    let incoming: number
    try {
      incoming = Number(BigInt(raw)) / Math.pow(10, USDT_TRC20_DECIMALS)
    } catch {
      continue
    }
    if (!Number.isFinite(incoming) || incoming <= 0) continue

    await matchAndDeliverGasPayment({
      source: 'poller',
      paymentNetwork: 'TRC20',
      txHash,
      incoming,
      confirmations: TRON_CONFIRMED_DEPTH,
      ...(t.from ? { senderAddress: t.from } : {}),
      depositAddress,
      graceCutoff,
      getBlockTimestampMs: async () => (ts > 0 ? ts : null),
    })
  }

  // Advance cursor. Using the max timestamp seen (inclusive on next run) is safe —
  // the duplicate guard in matchAndDeliver dedupes any boundary tx re-seen.
  await redis.set(cursorKey, String(maxTs))
  await writePollerHeartbeat('TRC20', transfers.length)
}

// ── Aptos scanner (Indexer GraphQL) ─────────────────────────────────────────────
// Moralis can't see Aptos either, so this is the primary detection path for USDT
// paid on Aptos (the APTOS payment network). Queries the Aptos Indexer for
// incoming fungible-asset deposits of USDT to the Aptos gas wallet.
interface AptosFaActivity {
  transaction_version?: number | string
  event_index?: number | string
  amount?: string
  asset_type?: string
  owner_address?: string
  type?: string
  transaction_timestamp?: string
}

async function scanAptos(open: OpenOrders | null): Promise<void> {
  const indexerUrl = env.APTOS_INDEXER_URL
  if (!indexerUrl) { await writePollerHeartbeat('APTOS', { ok: false, configured: false, error: 'Aptos indexer URL not set' }); return }

  const depositAddress = await depositAddressFor('APTOS', isIdle(open, 'APTOS'), () => resolveDepositAddress('gas_usdt_aptos_address', getAptosHotWalletAddress() ?? undefined, 'APT'))
  if (!depositAddress) { await writePollerHeartbeat('APTOS', { ok: false, configured: false, error: 'Aptos deposit address not configured' }); return }

  const graceCutoff = new Date(Date.now() - GRACE_WINDOW_MS)
  const actionable = await openOrdersFor(open, 'APTOS', graceCutoff)
  if (actionable === 0) { await writePollerHeartbeat('APTOS', 0); return }

  const assetCfg = await db.platformConfig.findUnique({ where: { key: 'gas_usdt_aptos_asset' } })
  const assetType = assetCfg?.value || USDT_APTOS_ASSET_DEFAULT

  const cursorKey = 'gas_poller_last_ts:APTOS'
  const storedTs = await redis.get(cursorKey)
  const minTs = storedTs ?? new Date(Date.now() - APTOS_COLD_START_LOOKBACK_MS).toISOString()

  const query = `
    query GasAptosDeposits($owner: String!, $asset: String!, $minTs: timestamp!) {
      fungible_asset_activities(
        where: {
          owner_address: { _eq: $owner },
          asset_type: { _eq: $asset },
          is_transaction_success: { _eq: true },
          type: { _ilike: "%Deposit%" },
          transaction_timestamp: { _gt: $minTs }
        },
        order_by: { transaction_timestamp: asc },
        limit: 50
      ) {
        transaction_version
        event_index
        amount
        asset_type
        owner_address
        type
        transaction_timestamp
      }
    }`

  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (env.APTOS_API_KEY) headers['authorization'] = `Bearer ${env.APTOS_API_KEY}`

  let activities: AptosFaActivity[]
  try {
    const res = await fetch(indexerUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables: { owner: depositAddress, asset: assetType, minTs } }),
      signal: AbortSignal.timeout(12_000),
    })
    if (!res.ok) {
      logger.warn({ status: res.status, network: 'APTOS' }, 'gasPaymentPoller: Aptos indexer request failed — will retry next tick')
      await writePollerHeartbeat('APTOS', { ok: false, error: `Aptos indexer HTTP ${res.status}` })
      return
    }
    const json = (await res.json()) as { data?: { fungible_asset_activities?: AptosFaActivity[] }; errors?: unknown }
    if (json.errors) {
      logger.warn({ errors: json.errors, network: 'APTOS' }, 'gasPaymentPoller: Aptos indexer returned GraphQL errors')
      await writePollerHeartbeat('APTOS', { ok: false, error: 'Aptos indexer GraphQL errors' })
      return
    }
    activities = json.data?.fungible_asset_activities ?? []
  } catch (err) {
    logger.warn({ err, network: 'APTOS' }, 'gasPaymentPoller: Aptos indexer fetch errored — will retry next tick')
    await writePollerHeartbeat('APTOS', { ok: false, error: `Aptos indexer fetch error: ${(err as Error)?.message ?? 'unknown'}` })
    return
  }

  if (activities.length === 0) { await writePollerHeartbeat('APTOS', 0); return }

  logger.info({ network: 'APTOS', count: activities.length }, 'gasPaymentPoller: found Aptos USDT deposits')

  let maxTsStr = minTs
  let maxTsMs = Date.parse(minTs)
  const senders = new Map<string, string | null>()
  for (const a of activities) {
    // Who signed the transaction: a top-up from a platform or owner wallet is never a
    // customer payment. The indexer row has no sender, so ask the fullnode. If that
    // fails, stop here and retry from this deposit next tick rather than credit blind.
    const senderVersion = a.transaction_version != null ? String(a.transaction_version) : null
    let senderAddress: string | undefined
    if (senderVersion) {
      if (!senders.has(senderVersion)) senders.set(senderVersion, await fetchAptosTxSender(senderVersion))
      const s = senders.get(senderVersion)
      if (!s) {
        logger.warn({ network: 'APTOS', version: senderVersion }, 'gasPaymentPoller: could not read Aptos tx sender — retrying next tick')
        break
      }
      senderAddress = s
    }

    const ts = a.transaction_timestamp
    // Aptos indexer timestamps are UTC; append Z when absent for correct parsing.
    const tsMs = ts ? Date.parse(ts.endsWith('Z') ? ts : `${ts}Z`) : NaN
    if (Number.isFinite(tsMs) && tsMs > maxTsMs) { maxTsMs = tsMs; maxTsStr = ts! }

    const version = a.transaction_version != null ? String(a.transaction_version) : null
    if (!version) continue
    const eventIdx = a.event_index != null ? String(a.event_index) : '0'
    const txHash = `aptos:${version}:${eventIdx}`

    const raw = a.amount
    if (!raw) continue
    let incoming: number
    try {
      incoming = Number(BigInt(raw)) / Math.pow(10, USDT_APTOS_DECIMALS)
    } catch {
      continue
    }
    if (!Number.isFinite(incoming) || incoming <= 0) continue

    await matchAndDeliverGasPayment({
      source: 'poller',
      paymentNetwork: 'APTOS',
      txHash,
      incoming,
      confirmations: 1, // is_transaction_success already filtered; Aptos finalizes on commit
      depositAddress,
      ...(senderAddress ? { senderAddress } : {}),
      graceCutoff,
      getBlockTimestampMs: async () => (Number.isFinite(tsMs) ? tsMs : null),
    })
  }

  await redis.set(cursorKey, maxTsStr)
  await writePollerHeartbeat('APTOS', activities.length)
}

/** Signer of an Aptos transaction, from the fullnode. Null when it can't be read. */
async function fetchAptosTxSender(version: string): Promise<string | null> {
  try {
    const headers: Record<string, string> = {}
    if (env.APTOS_API_KEY) headers['authorization'] = `Bearer ${env.APTOS_API_KEY}`
    const res = await fetch(`${env.APTOS_FULLNODE_URL.replace(/\/$/, '')}/transactions/by_version/${encodeURIComponent(version)}`, {
      headers,
      signal: AbortSignal.timeout(8_000),
    })
    if (!res.ok) return null
    const tx = (await res.json()) as { sender?: unknown }
    return typeof tx.sender === 'string' && tx.sender ? tx.sender : null
  } catch {
    return null
  }
}

export async function runGasPaymentPoller(): Promise<void> {
  const open = await countOpenOrders()

  for (const cfg of NETWORK_CONFIGS) {
    try {
      // Prefer the Etherscan explorer API (reliable, indexer-grade) when a key is
      // configured; otherwise fall back to the getLogs RPC scanner. scanEvmExplorer
      // itself defers to scanNetwork when ETHERSCAN_API_KEY is absent.
      await scanEvmExplorer(cfg, open)
    } catch (err) {
      logger.error({ err, network: cfg.paymentNetwork }, 'gasPaymentPoller: EVM scan threw unexpectedly')
    }
  }

  try {
    await scanTron(open)
  } catch (err) {
    logger.error({ err, network: 'TRC20' }, 'gasPaymentPoller: scanTron threw unexpectedly')
  }

  try {
    await scanAptos(open)
  } catch (err) {
    logger.error({ err, network: 'APTOS' }, 'gasPaymentPoller: scanAptos threw unexpectedly')
  }
}
