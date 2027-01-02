// EVM USER deposit poller — Moralis-independent backstop.
//
// Moralis Streams is the primary detection path for deposits to per-user EVM
// addresses, but it is a single external point of failure: a paused stream,
// dropped delivery, or webhook-secret drift silently swallows deposits (the
// 2026-07-18 incident: 1 USDT BEP20 to a subscribed address produced no
// webhook at all). This poller scans ERC20 Transfer logs to OUR deposit
// addresses directly via RPC, so detection no longer depends on Moralis.
//
// SAFETY MODEL (money movement — read before editing):
//   - Every hit is fed through processDepositEvent — the SAME pipeline the
//     webhook uses. Its unique (txHash, chain, asset) key + atomic
//     detected→credited gate make crediting exactly-once; re-scanning a block
//     range can never double-credit.
//   - processDepositEvent independently RPC-verifies the receipt (revert check
//     + real confirmation count) before crediting, so a lying/lagging scan RPC
//     can't credit a reverted or unconfirmed tx.
//   - The per-chain block cursor only advances when every chunk in the tick
//     succeeded, and is re-scanned with an overlap; missed pages are retried
//     next tick.
//
// SCOPE: ERC20 Transfer logs only. Native coin deposits (ETH/BNB/POL sent
// directly) have no event logs and would need per-block tx scanning — Moralis
// still covers those, and `npm run deposits:rescan -- <chain> <txHash>`
// handles one-off recovery.

import { db } from '../lib/prisma'
import { redis } from '../lib/redis'
import { logger } from '../lib/logger'
import { env } from '../lib/env'
import { getAllChains, getRpcUrl } from '../services/chainRegistry.service'
import { formatUnits } from 'viem'
import { getBlockNumber, getErc20Balance, getLogs } from '../lib/evmRpc'
import { processDepositEvent } from '../services/depositWatcher.service'
import { createAdminNotif } from '../services/adminNotification.service'

// keccak256("Transfer(address,address,uint256)")
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

const CURSOR_KEY_PREFIX = 'evm_deposit_poller_last_block:'
const HEARTBEAT_KEY = 'evm_deposit_poller_health'

// Cold start (no cursor): look back this many blocks so recent deposits are
// caught on first run without an unbounded historical scan.
const COLD_START_BLOCKS = 1000n
// Re-scan overlap behind the cursor — a boundary block is never skipped;
// idempotency makes re-reads free.
// Wide enough to cover a load-balanced public node that is a few seconds behind the head.
const CURSOR_OVERLAP_BLOCKS = 60n
// Cap the blocks covered per chain per tick so one tick stays bounded; if the
// poller is further behind it catches up across subsequent ticks.
// Sized for EVM_DEPOSIT_POLL_INTERVAL_MS: the fastest chain adds ~1,200 blocks in 4 minutes, so this
// leaves room to catch up after downtime. Raise both together.
const MAX_BLOCKS_PER_TICK = 3000n

// Free nodes only keep recent logs (publicnode: under 60,000 BSC blocks). A cursor older than that can never
// be read again, and retrying it blinded BSC for months, so the scan then restarts near the head and
// whatever it skipped is checked against balances and reported.
const MAX_LAG_BLOCKS = 50_000n
// Some nodes keep less than that, so a cursor this far behind also restarts once it was unreadable for an hour.
const STUCK_LAG_BLOCKS = 3_000n
/** Unreadable runs in a row (about an hour) before staff hear about it and a stuck cursor restarts. */
const MAX_UNREADABLE_RUNS = 15
const UNREADABLE_KEY_PREFIX = 'evm_deposit_poller_unreadable:'
/** Alchemy's free plan refuses wider getLogs ranges. */
const ALCHEMY_MAX_RANGE = 10n
/** Balance reads one skipped range may cost. */
const MAX_BALANCE_CHECKS = 400

/** How often the backstop runs. Moralis webhooks stay the fast path, so this does not delay normal deposits. */
export const EVM_DEPOSIT_POLL_INTERVAL_MS = 4 * 60_000

// Slowing the timer barely lowers getLogs use, because each run then covers more blocks. This cap is what
// protects the shared key: 5,000 calls x 60 units x 31 days = ~9.3M of the 30M monthly allowance. Once it
// is spent the scan waits at its cursor for a free endpoint, so no block is skipped.
export const ALCHEMY_SCAN_CALLS_PER_DAY = 5_000
const ALCHEMY_BUDGET_PREFIX = 'evm_deposit_poller_alchemy_calls:'

// Public BSC "dataseed" nodes reject getLogs range queries — never scan with them.
const GETLOGS_INCAPABLE_RE = /dataseed|ninicoin/i

// Free getLogs-capable endpoints per chain, tried BEFORE any Alchemy URL. This scan runs around the
// clock on six chains: at ~33 getLogs every 2 minutes it used ~44M Alchemy compute units a month against a
// free allowance of 30M, which used to exhaust the key and break withdrawals with it.
const FALLBACK_LOG_RPCS: Record<string, string[]> = {
  bsc: [
    'https://bsc-rpc.publicnode.com',
    'https://1rpc.io/bnb',
    'https://bsc.drpc.org',
    'https://bsc-mainnet.public.blastapi.io',
  ],
  ethereum: [
    'https://ethereum-rpc.publicnode.com',
    'https://eth.drpc.org',
  ],
  polygon: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon.drpc.org'],
  arbitrum: ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'],
  optimism: ['https://optimism-rpc.publicnode.com', 'https://mainnet.optimism.io'],
  base: ['https://base-rpc.publicnode.com'],
}

const isAlchemy = (url: string) => /\.alchemy\.com\//i.test(url)

export function scanRpcCandidates(chainId: string): string[] {
  const configured = getRpcUrl(chainId)
  const alchemyHost: Record<string, string> = {
    bsc: 'bnb-mainnet',
    ethereum: 'eth-mainnet',
    polygon: 'polygon-mainnet',
    arbitrum: 'arb-mainnet',
    optimism: 'opt-mainnet',
    base: 'base-mainnet',
  }
  const alchemy = env.ALCHEMY_API_KEY && alchemyHost[chainId]
    ? `https://${alchemyHost[chainId]}.g.alchemy.com/v2/${env.ALCHEMY_API_KEY}`
    : undefined
  // Alchemy last: a safety net for when every free endpoint fails, not the everyday path.
  const urls = [configured && !isAlchemy(configured) ? configured : undefined, ...(FALLBACK_LOG_RPCS[chainId] ?? []), configured, alchemy]
    .filter((u): u is string => !!u)
    .filter((u) => !GETLOGS_INCAPABLE_RE.test(u))
  return [...new Set(urls)]
}

/** Left-pad an EVM address to a 32-byte topic value. */
function addressToTopic(address: string): string {
  return '0x' + address.toLowerCase().replace(/^0x/, '').padStart(64, '0')
}

async function writeHeartbeat(perChain: Record<string, unknown>): Promise<void> {
  try {
    await redis.set(HEARTBEAT_KEY, JSON.stringify({ at: new Date().toISOString(), chains: perChain }))
  } catch { /* best-effort */ }
}

/** Counts one Alchemy call against today's cap; false once the cap is spent. */
export async function claimAlchemyScanCall(now = new Date()): Promise<boolean> {
  const key = ALCHEMY_BUDGET_PREFIX + now.toISOString().slice(0, 10)
  try {
    const used = await redis.incr(key)
    if (used === 1) await redis.expire(key, 2 * 86_400)
    return used <= ALCHEMY_SCAN_CALLS_PER_DAY
  } catch {
    return false // cannot count it, so do not spend the key withdrawals depend on
  }
}

/** getLogs with endpoint fall-through — first candidate that answers wins. */
async function getLogsWithFallback(
  chainId: string,
  urls: string[],
  params: Parameters<typeof getLogs>[2],
): Promise<Awaited<ReturnType<typeof getLogs>> | null> {
  let lastError = ''
  for (const url of urls) {
    try {
      if (!isAlchemy(url)) return await getLogs(url, chainId, params)
      const logs: Awaited<ReturnType<typeof getLogs>> = []
      for (let from = params.fromBlock; from <= params.toBlock; from += ALCHEMY_MAX_RANGE) {
        if (!(await claimAlchemyScanCall())) throw new Error('free endpoints failed and the daily Alchemy scan cap is spent')
        const end = from + ALCHEMY_MAX_RANGE - 1n
        logs.push(...await getLogs(url, chainId, { ...params, fromBlock: from, toBlock: end < params.toBlock ? end : params.toBlock }))
      }
      return logs
    } catch (err) {
      lastError = (err as Error).message?.slice(0, 200) ?? 'unknown'
    }
  }
  // warn (not debug) — this is the diagnosable signal when a chain's cursor
  // stalls; includes the LAST endpoint's error which is usually representative.
  logger.warn(
    { chainId, fromBlock: params.fromBlock.toString(), toBlock: params.toBlock.toString(), lastError },
    'evmDepositPoller: getLogs failed on every endpoint for this range',
  )
  return null
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type ScanChain = { id: string; chainId: number; tokens: Array<{ symbol: string; address: string | null; decimals: number }> }

interface ScanResult { ok: boolean; unreadable?: boolean; scanned?: number; credited?: number; detected?: number; error?: string; cursor?: string }

/**
 * Blocks were skipped, so look for money that arrived in them: an address holding more than its recorded
 * deposits. Only reported, never credited: the first one found this way came from a known fraudster.
 */
async function reportSkippedBlocks(chain: ScanChain, addresses: string[], rpcUrls: string[], from: bigint, to: bigint): Promise<void> {
  const rows = await db.deposit.findMany({ where: { chain: chain.id }, select: { toAddress: true, asset: true, amount: true } })
  const recorded = new Map<string, number>()
  for (const r of rows) {
    const key = `${r.toAddress}:${r.asset}`.toLowerCase()
    recorded.set(key, (recorded.get(key) ?? 0) + Number(r.amount))
  }

  const found: string[] = []
  let unread = 0
  let checks = 0
  for (const address of addresses) {
    for (const token of chain.tokens) {
      if (!token.address) continue
      if (checks++ >= MAX_BALANCE_CHECKS) { unread++; continue }
      let raw: bigint | null = null
      for (const url of rpcUrls) {
        if (isAlchemy(url)) continue
        try { raw = await getErc20Balance(url, chain.id, token.address, address); break } catch { /* next */ }
      }
      if (raw === null) { unread++; continue }
      const held = Number(formatUnits(raw, token.decimals))
      const known = recorded.get(`${address}:${token.address}`.toLowerCase()) ?? 0
      if (held - known > 0.000001) found.push(`${address} holds ${held} ${token.symbol}, recorded deposits ${known}`)
      await sleep(50)
    }
  }

  logger.warn({ chain: chain.id, from: from.toString(), to: to.toString(), found, unread }, 'evmDepositPoller: skipped blocks that can no longer be read')
  await createAdminNotif({
    category: 'DEPOSIT',
    title: found.length > 0 ? `Uncredited deposits found on ${chain.id}` : `Deposit scanner restarted on ${chain.id}`,
    body: `The backup scanner could not read blocks ${from} to ${to}, so it now continues from the newest ones.\n\n` +
      (found.length > 0
        ? `These addresses hold more than was credited. Nothing was credited automatically, so check who sent it first:\n${found.slice(0, 15).join('\n')}${found.length > 15 ? `\nand ${found.length - 15} more` : ''}`
        : 'No address holds more than its recorded deposits.') +
      (unread > 0 ? `\n\n${unread} balances could not be checked.` : ''),
    href: '/admin/deposits',
    repeatKey: `evm-deposit-skipped:${chain.id}:${from}`,
    telegram: true,
  })
}

/**
 * Counts runs in a row that could not read the chain, and tells staff after about an hour. A failure on our
 * own side (the database) must not count: it would make the scan skip blocks it can still read.
 */
async function trackReadable(chainId: string, r: ScanResult): Promise<void> {
  const key = UNREADABLE_KEY_PREFIX + chainId
  if (r.ok) { await redis.del(key); return }
  if (!r.unreadable) return
  const fails = await redis.incr(key)
  if (fails < MAX_UNREADABLE_RUNS) return
  await createAdminNotif({
    category: 'DEPOSIT',
    title: `Deposit scanner is failing on ${chainId}`,
    body: `The backup scanner has failed ${fails} times in a row on ${chainId}. Deposits there may not be noticed until it recovers.\n\nLast error: ${r.error ?? 'unknown'}`,
    href: '/admin/deposits',
    repeatKey: `evm-deposit-failing:${chainId}`,
    telegram: true,
  })
}

async function scanChain(
  chain: ScanChain,
  addresses: string[],
): Promise<ScanResult> {
  const tokenContracts = chain.tokens
    .map((t) => t.address)
    .filter((a): a is string => !!a)
  if (tokenContracts.length === 0) return { ok: true, scanned: 0, credited: 0, detected: 0 }

  const toTopics = addresses.map(addressToTopic)
  const rpcUrls = scanRpcCandidates(chain.id)
  if (rpcUrls.length === 0) return { ok: false, error: 'no getLogs-capable RPC configured' }

  // Current head — first endpoint that answers.
  let currentBlock: bigint | null = null
  for (const url of rpcUrls) {
    try { currentBlock = await getBlockNumber(url, chain.id); break } catch { /* next */ }
  }
  if (currentBlock === null) return { ok: false, unreadable: true, error: 'all RPC endpoints failed for eth_blockNumber' }

  const cursorKey = CURSOR_KEY_PREFIX + chain.id
  const storedCursor = await redis.get(cursorKey)
  const coldStart = currentBlock > COLD_START_BLOCKS ? currentBlock - COLD_START_BLOCKS : 0n
  let fromBlock: bigint
  let skippedFrom: bigint | null = null
  if (storedCursor && /^\d+$/.test(storedCursor)) {
    const cursor = BigInt(storedCursor)
    fromBlock = cursor > CURSOR_OVERLAP_BLOCKS ? cursor - CURSOR_OVERLAP_BLOCKS : 0n
    const lag = currentBlock - cursor
    const stuck = lag > STUCK_LAG_BLOCKS && Number(await redis.get(UNREADABLE_KEY_PREFIX + chain.id) ?? 0) >= MAX_UNREADABLE_RUNS
    if (lag > MAX_LAG_BLOCKS || stuck) {
      skippedFrom = cursor + 1n
      fromBlock = coldStart
    }
  } else {
    fromBlock = coldStart
  }
  if (fromBlock > currentBlock) fromBlock = currentBlock

  // Bound the tick.
  const toBlock = (currentBlock - fromBlock) > MAX_BLOCKS_PER_TICK
    ? fromBlock + MAX_BLOCKS_PER_TICK
    : currentBlock

  const chunkSize = BigInt(Math.max(1, env.MAX_LOG_SCAN_BLOCKS))
  let credited = 0
  let detected = 0

  // Chunks are scanned in block order and the cursor advances to the end of the
  // last CONTIGUOUS successful chunk. On the first failure we stop — never
  // continue past a failed page (a deposit inside it would be skipped forever).
  // Partial progress is essential: with all-or-nothing advancement one flaky
  // page per tick re-runs the whole cold-start window every run, which
  // itself triggers free-RPC throttling (observed on BSC/Polygon in prod).
  let lastGoodBlock: bigint | null = null
  let failed = false
  let unreadable = false

  for (let start = fromBlock; start <= toBlock; start += chunkSize) {
    const end = start + chunkSize - 1n > toBlock ? toBlock : start + chunkSize - 1n
    const logs = await getLogsWithFallback(chain.id, rpcUrls, {
      fromBlock: start,
      toBlock: end,
      address: tokenContracts,
      topics: [TRANSFER_TOPIC, null, toTopics],
    })
    if (logs === null) { failed = true; unreadable = true; break }

    let chunkProcessingFailed = false
    for (const log of logs) {
      if (log.topics.length < 3) continue
      const from = '0x' + (log.topics[1] ?? '').slice(-40)
      const to = '0x' + (log.topics[2] ?? '').slice(-40)
      let value: bigint
      try {
        value = log.data === '0x' || log.data === '' ? 0n : BigInt(log.data)
      } catch { continue }
      if (value === 0n) continue

      const confirmations = currentBlock >= log.blockNumber
        ? Number(currentBlock - log.blockNumber + 1n)
        : 0

      try {
        const result = await processDepositEvent({
          chainId: chain.chainId,
          txHash: log.transactionHash,
          fromAddress: from,
          toAddress: to,
          asset: log.address,
          symbol: '',
          amount: value.toString(),
          confirmations,
        })
        if (result.status === 'credited') credited++
        else if (result.status === 'pending') detected++
      } catch (err) {
        logger.error({ err, chain: chain.id, txHash: log.transactionHash }, 'evmDepositPoller: processDepositEvent threw')
        chunkProcessingFailed = true
      }
    }
    // A processing throw means an event in THIS chunk wasn't recorded — don't
    // advance the cursor past it; retry the chunk next tick (idempotent).
    if (chunkProcessingFailed) { failed = true; break }

    lastGoodBlock = end
    // Pace requests so a multi-chunk catch-up doesn't trip free-RPC rate limits.
    if (end < toBlock) await sleep(150)
  }

  if (lastGoodBlock !== null) {
    // Before the cursor moves: if this throws, the next run restarts and reports again.
    if (skippedFrom !== null) await reportSkippedBlocks(chain, addresses, rpcUrls, skippedFrom, fromBlock - 1n)
    await redis.set(cursorKey, lastGoodBlock.toString())
  }

  const scannedTo = lastGoodBlock ?? fromBlock
  return {
    ok: !failed,
    scanned: lastGoodBlock !== null ? Number(lastGoodBlock - fromBlock + 1n) : 0,
    credited,
    detected,
    cursor: scannedTo.toString(),
    ...(failed ? { unreadable, error: `page failed after block ${scannedTo} — resuming there next tick` } : {}),
  }
}

export async function runEvmDepositPoller(): Promise<void> {
  // Every per-user EVM deposit address (one HD address per user, shared across
  // all EVM chains).
  const rows = await db.depositAddress.findMany({
    where: { chainFamily: 'EVM' },
    select: { address: true },
  })
  if (rows.length === 0) {
    await writeHeartbeat({ note: 'no EVM deposit addresses yet' })
    return
  }
  const addresses = rows.map((r) => r.address)

  const chains = (await getAllChains()).filter(
    (c): c is typeof c & { chainId: number } => c.family === 'EVM' && c.chainId != null,
  )

  const health: Record<string, unknown> = {}
  for (const chain of chains) {
    try {
      const result = await scanChain(chain, addresses)
      health[chain.id] = result
      await trackReadable(chain.id, result)
    } catch (err) {
      logger.error({ err, chain: chain.id }, 'evmDepositPoller: chain scan threw')
      health[chain.id] = { ok: false, error: (err as Error).message?.slice(0, 200) }
    }
  }

  const creditedTotal = Object.values(health).reduce<number>(
    (n, h) => n + (typeof h === 'object' && h && 'credited' in h ? Number((h as { credited?: number }).credited ?? 0) : 0),
    0,
  )
  if (creditedTotal > 0) {
    logger.info({ health }, 'evmDepositPoller: credited deposits this tick')
  }
  await writeHeartbeat(health)
}
