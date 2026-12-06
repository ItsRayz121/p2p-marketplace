/**
 * Admin-added EVM gas chains — resolved at runtime from GasChainConfig rows, so a
 * new EVM network (e.g. Pharos) can deliver gas with no code change or redeploy.
 *
 * A row is a custom EVM chain when:
 *   chainType = 'EVM', evmChainId set, rpcUrl set, and backendChainId is NOT one of
 *   the built-in chains (those keep their hand-tuned code paths).
 *
 * Its key is backendChainId (the admin panel sets it to the chain slug). That key is
 * what GasFeeOrder.chain / GasHotWallet.chain store, and what every chain-keyed helper
 * (delivery, confirmation, balances, locks, pause flags) receives.
 *
 * Only EVM works this way: every EVM network signs and sends the same way and the
 * shared EVM hot-wallet key is valid on all of them. A chain family with a different
 * design (Solana-, Move- or Cosmos-style) still needs its delivery code written once.
 *
 * The cache is per process (API and worker each hold one) and refreshes every 30 s,
 * so an admin edit reaches every process within that window. Async entry points call
 * ensureCustomEvmChainsLoaded() first; sync lookups read the last loaded snapshot.
 */

import { defineChain, type Chain } from 'viem'
import { db } from '../prisma'
import { logger } from '../logger'
import { setRuntimeRpcProvider } from './rpcFallback'

/** Built-in chain keys (DB and legacy spellings). Never resolved from the registry. */
export const BUILTIN_GAS_CHAIN_KEYS: ReadonlySet<string> = new Set([
  'TRON', 'BSC', 'OPBNB', 'ETH', 'ETHEREUM', 'BASE', 'ARB', 'OP', 'MATIC', 'AVAX',
  'SOL', 'TON', 'SUI', 'APT', 'APTOS',
])

export interface CustomEvmChain {
  /** Chain key stored on orders / hot wallets (= GasChainConfig.backendChainId). */
  key: string
  configId: string
  name: string
  symbol: string
  /** Redis rate symbol for the native coin (native token's priceSymbol, else symbol). */
  priceSymbol: string
  decimals: number
  evmChainId: number
  /** Primary first, then fallbacks. All http(s). */
  rpcUrls: string[]
  explorerBase: string | null
  viemChain: Chain
}

export interface CustomEvmChainRow {
  id: string
  name: string
  slug: string
  symbol: string
  chainType: string
  backendChainId: string | null
  evmChainId: number | null
  nativeDecimals: number
  rpcUrl: string | null
  rpcUrlFallback: string | null
  explorerBase: string | null
  tokens?: Array<{ tokenType: string; priceSymbol: string }>
}

const REFRESH_MS = 30_000

let snapshot = new Map<string, CustomEvmChain>()
let loadedAt = 0
let inflight: Promise<void> | null = null

export function isBuiltinGasChain(key: string): boolean {
  return BUILTIN_GAS_CHAIN_KEYS.has(key.toUpperCase())
}

/** Split "a, b c" style RPC lists into valid, de-duplicated http(s) URLs. */
export function parseRpcList(...values: Array<string | null | undefined>): string[] {
  const out: string[] = []
  for (const v of values) {
    if (!v) continue
    for (const part of v.split(/[\s,]+/)) {
      const u = part.trim()
      if (/^https?:\/\/\S+$/i.test(u) && !out.includes(u)) out.push(u)
    }
  }
  return out
}

/**
 * Turn a config row into a runtime chain, or null when the row is not a complete
 * custom EVM chain. Pure — exported for tests and for the admin "test chain" check.
 */
export function toCustomEvmChain(row: CustomEvmChainRow): CustomEvmChain | null {
  if (row.chainType !== 'EVM') return null
  const key = row.backendChainId?.trim().toUpperCase()
  if (!key || isBuiltinGasChain(key)) return null
  if (!row.evmChainId || row.evmChainId <= 0) return null
  const rpcUrls = parseRpcList(row.rpcUrl, row.rpcUrlFallback)
  if (rpcUrls.length === 0) return null

  const decimals = Number.isInteger(row.nativeDecimals) && row.nativeDecimals > 0 && row.nativeDecimals <= 36 ? row.nativeDecimals : 18
  const native = row.tokens?.find((t) => t.tokenType === 'native')
  const explorerBase = row.explorerBase ? row.explorerBase.replace(/\/+$/, '') : null

  const viemChain = defineChain({
    id: row.evmChainId,
    name: row.name,
    nativeCurrency: { name: row.symbol, symbol: row.symbol, decimals },
    rpcUrls: { default: { http: rpcUrls } },
    ...(explorerBase ? { blockExplorers: { default: { name: `${row.name} explorer`, url: explorerBase } } } : {}),
  })

  return {
    key,
    configId: row.id,
    name: row.name,
    symbol: row.symbol,
    priceSymbol: (native?.priceSymbol || row.symbol).toUpperCase(),
    decimals,
    evmChainId: row.evmChainId,
    rpcUrls,
    explorerBase,
    viemChain,
  }
}

async function load(): Promise<void> {
  const rows = await db.gasChainConfig.findMany({
    // Not filtered on isActive: in-flight orders on a chain an admin just paused must
    // still confirm, and balances must still be readable.
    where: { chainType: 'EVM', evmChainId: { not: null }, backendChainId: { not: null } },
    select: {
      id: true, name: true, slug: true, symbol: true, chainType: true, backendChainId: true,
      evmChainId: true, nativeDecimals: true, rpcUrl: true, rpcUrlFallback: true, explorerBase: true,
      tokens: { select: { tokenType: true, priceSymbol: true }, orderBy: { displayOrder: 'asc' } },
    },
  })
  const next = new Map<string, CustomEvmChain>()
  for (const row of rows) {
    const c = toCustomEvmChain(row)
    if (c) next.set(c.key, c)
  }
  snapshot = next
  loadedAt = Date.now()
}

/** Load (or refresh, when stale) the registry. Never throws: keeps the last snapshot on DB error. */
export async function ensureCustomEvmChainsLoaded(force = false): Promise<void> {
  if (!force && loadedAt > 0 && Date.now() - loadedAt < REFRESH_MS) return
  if (!inflight) {
    inflight = load()
      .catch((err) => logger.warn({ err }, 'custom EVM chain registry refresh failed — keeping last snapshot'))
      .finally(() => { inflight = null })
  }
  await inflight
}

/** Drop the cache so the next lookup reloads (call after an admin edits a chain). */
export function invalidateCustomEvmChains(): void {
  loadedAt = 0
}

/** Sync lookup from the last snapshot (kicks a background refresh when stale). */
export function getCustomEvmChainSync(key: string | null | undefined): CustomEvmChain | null {
  if (!key) return null
  if (Date.now() - loadedAt >= REFRESH_MS) void ensureCustomEvmChainsLoaded()
  return snapshot.get(key.toUpperCase()) ?? null
}

export async function getCustomEvmChain(key: string | null | undefined): Promise<CustomEvmChain | null> {
  if (!key || isBuiltinGasChain(key)) return null
  await ensureCustomEvmChainsLoaded()
  return snapshot.get(key.toUpperCase()) ?? null
}

export function isCustomEvmChainSync(key: string | null | undefined): boolean {
  return getCustomEvmChainSync(key) !== null
}

/** Every loaded custom chain (for monitors and admin listings). */
export async function listCustomEvmChains(): Promise<CustomEvmChain[]> {
  await ensureCustomEvmChainsLoaded()
  return [...snapshot.values()]
}

/** Test hook: replace the snapshot without a DB. */
export function __setCustomEvmChainsForTest(chains: CustomEvmChain[]): void {
  snapshot = new Map(chains.map((c) => [c.key, c]))
  loadedAt = Date.now()
}

// Feed each custom chain's RPC list into the shared failover (getWorkingRpcUrl etc.).
setRuntimeRpcProvider((chain) => getCustomEvmChainSync(chain)?.rpcUrls ?? null)
