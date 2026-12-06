/**
 * Readiness check for an EVM gas chain added in the admin panel.
 *
 * Runs live against the chain's RPCs and answers one question for the admin:
 * "if a user pays for gas on this chain right now, will it be delivered?"
 * Blocking items stop activation (the PATCH guard) — warnings are shown only.
 *
 * Read-only: never signs or sends anything.
 */

import { createPublicClient, formatUnits, http } from 'viem'
import { db } from '../prisma'
import { redis } from '../redis'
import { getEvmHotWalletAddress, gasWalletIsConfigured, HOT_WALLET_INDEX } from './gasWalletService'
import { isBuiltinGasChain, parseRpcList, toCustomEvmChain, type CustomEvmChainRow } from './customEvmChains'

export interface ChainCheckItem {
  key: string
  label: string
  ok: boolean
  /** true = must pass before the chain can be activated. */
  blocking: boolean
  detail: string
}

export interface CustomEvmCheckResult {
  /** All blocking items passed. */
  ok: boolean
  chainKey: string | null
  symbol: string
  hotWalletAddress: string | null
  nativeBalance: number | null
  items: ChainCheckItem[]
}

export interface CustomEvmCheckRow extends CustomEvmChainRow {
  tokens: Array<{
    tokenType: string
    priceSymbol: string
    symbol: string
    contractAddress: string | null
    isActive: boolean
    deliveryLive: boolean
  }>
}

/** EIP-155 ids of the built-in EVM gas chains — an admin chain may not reuse them. */
export const BUILTIN_EVM_CHAIN_IDS: ReadonlyMap<number, string> = new Map([
  [1, 'Ethereum'], [56, 'BNB Smart Chain'], [204, 'opBNB'], [8453, 'Base'],
  [42161, 'Arbitrum'], [10, 'Optimism'], [137, 'Polygon'], [43114, 'Avalanche'],
])

async function rpcCall<T>(url: string, method: string, params: unknown[] = []): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(8_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const json = (await res.json()) as { result?: T; error?: { message?: string } }
  if (json.error) throw new Error(json.error.message ?? 'RPC error')
  if (json.result === undefined) throw new Error('empty RPC response')
  return json.result
}

function shortHost(url: string): string {
  try { return new URL(url).host } catch { return url }
}

export async function checkCustomEvmChain(row: CustomEvmCheckRow): Promise<CustomEvmCheckResult> {
  const items: ChainCheckItem[] = []
  const add = (i: ChainCheckItem) => { items.push(i) }
  const key = row.backendChainId?.trim().toUpperCase() || null

  // ── 1. Configuration ────────────────────────────────────────────────────────
  const missing: string[] = []
  if (row.chainType !== 'EVM') missing.push('Chain type must be EVM')
  if (!row.evmChainId || row.evmChainId <= 0) missing.push('EVM chain ID is not set')
  if (parseRpcList(row.rpcUrl, row.rpcUrlFallback).length === 0) missing.push('No RPC URL')
  if (key && isBuiltinGasChain(key)) missing.push(`${key} is a built-in chain — it uses its own delivery code`)
  if (row.evmChainId && BUILTIN_EVM_CHAIN_IDS.has(row.evmChainId)) {
    missing.push(`Chain ID ${row.evmChainId} is ${BUILTIN_EVM_CHAIN_IDS.get(row.evmChainId)}, which is already built in`)
  }
  const chain = missing.length === 0 ? toCustomEvmChain({ ...row, backendChainId: key ?? row.slug }) : null
  add({
    key: 'config', label: 'Chain settings', blocking: true, ok: !!chain,
    detail: chain ? `EVM chain ID ${chain.evmChainId}, native coin ${chain.symbol} (${chain.decimals} decimals)` : missing.join(' · ') || 'Incomplete settings',
  })
  if (!chain) {
    return { ok: false, chainKey: key, symbol: row.symbol, hotWalletAddress: null, nativeBalance: null, items }
  }

  // ── 2. RPC endpoints: reachable AND on the right network ────────────────────
  // A wrong chain id would send real coins on a different network, so any endpoint
  // answering a different id blocks activation, not just a dead one.
  let workingRpc: string | null = null
  let wrongNetwork = false
  for (const url of chain.rpcUrls) {
    const started = Date.now()
    try {
      const idHex = await rpcCall<string>(url, 'eth_chainId')
      const got = Number(BigInt(idHex))
      const ms = Date.now() - started
      if (got !== chain.evmChainId) {
        wrongNetwork = true
        add({ key: `rpc:${url}`, label: `RPC ${shortHost(url)}`, blocking: true, ok: false, detail: `Answers chain ID ${got}, expected ${chain.evmChainId}. Wrong network — fix the URL or the chain ID.` })
      } else {
        workingRpc ??= url
        add({ key: `rpc:${url}`, label: `RPC ${shortHost(url)}`, blocking: false, ok: true, detail: `Chain ID ${got} matches · ${ms} ms` })
      }
    } catch (e) {
      add({ key: `rpc:${url}`, label: `RPC ${shortHost(url)}`, blocking: false, ok: false, detail: `Unreachable: ${e instanceof Error ? e.message.slice(0, 120) : 'error'}` })
    }
  }
  add({
    key: 'rpc', label: 'At least one working RPC on the right network', blocking: true,
    ok: !!workingRpc && !wrongNetwork,
    detail: wrongNetwork ? 'An RPC answered for a different network' : workingRpc ? `Using ${shortHost(workingRpc)}` : 'No RPC answered',
  })

  // ── 3. Hot wallet ──────────────────────────────────────────────────────────
  const derived = gasWalletIsConfigured() ? getEvmHotWalletAddress(HOT_WALLET_INDEX) : null
  const walletRow = key ? await db.gasHotWallet.findFirst({ where: { chain: key, isActive: true }, orderBy: { hdIndex: 'asc' } }) : null
  const hotWalletAddress = walletRow?.address ?? derived
  add({
    key: 'hot_wallet', label: 'Hot wallet', blocking: true, ok: !!walletRow,
    detail: walletRow
      ? `Active: ${walletRow.address}`
      : derived ? `Not created yet. Press "Set up hot wallet" — it will use ${derived} (same address as the other EVM chains).`
      : 'Gas wallet keys are not configured on the server (GAS_MASTER_KEY / GAS_SEED_CIPHERTEXT).',
  })

  // ── 4. Native balance ──────────────────────────────────────────────────────
  let nativeBalance: number | null = null
  if (workingRpc && hotWalletAddress) {
    try {
      const client = createPublicClient({ chain: chain.viemChain, transport: http(workingRpc, { timeout: 8_000 }) })
      nativeBalance = Number(formatUnits(await client.getBalance({ address: hotWalletAddress as `0x${string}` }), chain.decimals))
      add({
        key: 'balance', label: `${chain.symbol} balance`, blocking: true, ok: nativeBalance > 0,
        detail: nativeBalance > 0
          ? `${nativeBalance} ${chain.symbol} in ${hotWalletAddress}`
          : `Empty. Send ${chain.symbol} on ${chain.name} to ${hotWalletAddress}, then test again.`,
      })
    } catch (e) {
      add({ key: 'balance', label: `${chain.symbol} balance`, blocking: true, ok: false, detail: `Could not read balance: ${e instanceof Error ? e.message.slice(0, 120) : 'error'}` })
    }
  }

  // ── 5. Network fee (informational) ─────────────────────────────────────────
  if (workingRpc) {
    try {
      const gasPrice = BigInt(await rpcCall<string>(workingRpc, 'eth_gasPrice'))
      const fee = Number(formatUnits(gasPrice * 21_000n, chain.decimals))
      add({ key: 'fee', label: 'Network fee per transfer', blocking: false, ok: true, detail: `≈ ${fee.toPrecision(3)} ${chain.symbol} (21,000 gas)` })
    } catch {
      add({ key: 'fee', label: 'Network fee per transfer', blocking: false, ok: false, detail: 'Could not read gas price (delivery may still work)' })
    }
  }

  // ── 6. Native coin listed + priced ─────────────────────────────────────────
  const native = row.tokens.find((t) => t.tokenType === 'native' && t.isActive)
  add({
    key: 'native_token', label: `${chain.symbol} listed for sale`, blocking: true, ok: !!native,
    detail: native ? `Coin "${native.symbol}" is set up` : `Add a coin of type "native" (symbol ${chain.symbol}) under this chain.`,
  })
  if (native) {
    const sym = native.priceSymbol.toUpperCase()
    let usd = 0
    try {
      const raw = await redis.get(`rate:${sym}`)
      usd = raw ? Number((JSON.parse(raw) as { usdPrice?: number }).usdPrice ?? 0) : 0
    } catch { /* treated as missing */ }
    add({
      key: 'price', label: `${sym} price`, blocking: true, ok: usd > 0,
      detail: usd > 0
        ? `$${usd} per ${sym}`
        : `No price yet. Set the CoinGecko ID on the coin (or the chain). Prices refresh every 5 minutes.`,
    })
  }

  // ── 7. Tokens (USDT etc.) on this chain — warnings only ─────────────────────
  for (const t of row.tokens.filter((x) => x.tokenType !== 'native' && x.isActive && x.contractAddress)) {
    if (!workingRpc || !hotWalletAddress) break
    try {
      const client = createPublicClient({ chain: chain.viemChain, transport: http(workingRpc, { timeout: 8_000 }) })
      const abi = [
        { name: 'balanceOf', type: 'function', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
        { name: 'decimals', type: 'function', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
      ] as const
      const address = t.contractAddress as `0x${string}`
      const decimals = Number(await client.readContract({ address, abi, functionName: 'decimals' }))
      const bal = Number(formatUnits(await client.readContract({ address, abi, functionName: 'balanceOf', args: [hotWalletAddress as `0x${string}`] }), decimals))
      const live = t.deliveryLive ? 'delivery on' : 'delivery off — turn it on when funded'
      add({
        key: `token:${t.symbol}`, label: `${t.symbol} token`, blocking: false, ok: bal > 0,
        detail: `${bal} ${t.symbol} in the hot wallet (${decimals} decimals) · ${live}`,
      })
    } catch (e) {
      add({ key: `token:${t.symbol}`, label: `${t.symbol} token`, blocking: false, ok: false, detail: `Contract not readable on this chain: ${e instanceof Error ? e.message.slice(0, 120) : 'error'}` })
    }
  }

  const ok = items.filter((i) => i.blocking).every((i) => i.ok)
  return { ok, chainKey: chain.key, symbol: chain.symbol, hotWalletAddress, nativeBalance, items }
}
