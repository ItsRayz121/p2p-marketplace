/**
 * EVM payouts from the hot wallet to the owner's external wallet: chain table, network-fee
 * quote, and one send path shared by native coins (ETH, BNB, POL, AVAX) and tokens (USDT, USDC).
 *
 * Send order: lock -> refuse if an earlier tx is still pending -> re-read the balance -> sign
 * locally -> journal the hash -> broadcast once. The lock is released after the broadcast; the
 * receipt is awaited by the caller, so a slow chain cannot outlive the lock or the HTTP request.
 */

import {
  createPublicClient, createWalletClient, encodeFunctionData, http, keccak256, parseUnits,
  type Chain,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { arbitrum, avalanche, base, bsc, mainnet, opBNB, optimism, polygon } from 'viem/chains'
import { env } from '../env'
import { AppError } from '../errors'
import { logger as log } from '../logger'
import { getTransactionCount, getTransactionReceipt } from '../evmRpc'
import { withHotWalletLock } from '../hotWalletLock'
import { decryptGasSeed, deriveEvmPrivateKeyHex, HOT_WALLET_INDEX } from './gasWalletService'
import { getWorkingRpcUrlOrPrimary } from './rpcFallback'
import { db } from '../prisma'
import type { GasChainId } from './gas.chains'

interface PayoutChain { chain: Chain; rpc: string; symbol: string; opStack?: boolean }

export const EVM_PAYOUT: Record<string, PayoutChain> = {
  BSC:   { chain: bsc,       rpc: env.BSC_RPC_URL,       symbol: 'BNB' },
  OPBNB: { chain: opBNB,     rpc: env.OPBNB_RPC_URL,     symbol: 'BNB', opStack: true },
  ETH:   { chain: mainnet,   rpc: env.ETHEREUM_RPC_URL,  symbol: 'ETH' },
  BASE:  { chain: base,      rpc: env.BASE_RPC_URL,      symbol: 'ETH', opStack: true },
  ARB:   { chain: arbitrum,  rpc: env.ARBITRUM_RPC_URL,  symbol: 'ETH' },
  OP:    { chain: optimism,  rpc: env.OPTIMISM_RPC_URL,  symbol: 'ETH', opStack: true },
  MATIC: { chain: polygon,   rpc: env.POLYGON_RPC_URL,   symbol: 'POL' },
  AVAX:  { chain: avalanche, rpc: env.AVALANCHE_RPC_URL, symbol: 'AVAX' },
}

const ERC20_ABI = [
  { name: 'balanceOf', type: 'function', inputs: [{ name: 'account', type: 'address' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
  { name: 'transfer',  type: 'function', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [{ name: '', type: 'bool' }], stateMutability: 'nonpayable' },
] as const

// OP-stack chains also charge for posting the tx to L1. Same predeploy address on every OP-stack chain.
const GAS_PRICE_ORACLE = '0x420000000000000000000000000000000000000F' as const
const GAS_PRICE_ORACLE_ABI = [
  { name: 'getL1Fee', type: 'function', inputs: [{ name: '_data', type: 'bytes' }], outputs: [{ name: '', type: 'uint256' }], stateMutability: 'view' },
] as const
// A native transfer is ~110 bytes; non-zero filler bytes make the estimate err on the high side.
const SAMPLE_TX = `0x${'ab'.repeat(160)}` as `0x${string}`

/** Number -> base units without exponent notation (parseUnits rejects "1e-7"). */
export function toBaseUnits(amount: number, decimals: number): bigint {
  return parseUnits(amount.toFixed(Math.min(decimals, 12)), decimals)
}

/** Requested units capped at `max`. Balances shown as floats can round a hair above the real one. */
export function capUnits(requested: bigint, max: bigint): bigint {
  return requested > max ? max : requested
}

async function clientFor(chainKey: string) {
  const m = EVM_PAYOUT[chainKey]
  if (!m) throw new Error(`Withdrawal not supported for EVM chain "${chainKey}".`)
  const rpc = await getWorkingRpcUrlOrPrimary((chainKey === 'ETH' ? 'ETHEREUM' : chainKey) as GasChainId, m.rpc)
  // No hidden retries: everything inside the hot-wallet lock has to finish well within its TTL.
  return { m, rpc, pub: createPublicClient({ chain: m.chain, transport: http(rpc, { timeout: 10_000, retryCount: 1 }) }) }
}
type Pub = Awaited<ReturnType<typeof clientFor>>['pub']

interface FeeQuote { gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; reserve: bigint }

/**
 * Highest fee one native transfer can cost: up to 2x the current gas price, plus the L1 fee on
 * OP-stack chains. EIP-1559 only charges the real price; the unused headroom stays in the wallet.
 */
async function quoteNativeFee(pub: Pub, m: PayoutChain, from: `0x${string}`, to: `0x${string}`): Promise<FeeQuote> {
  const [estimated, current, tip, l1Fee] = await Promise.all([
    // A contract wallet (Safe etc.) needs more than the 21,000 a plain address costs.
    pub.estimateGas({ account: from, to, value: 1n }),
    pub.getGasPrice(),
    pub.estimateMaxPriorityFeePerGas(),
    m.opStack
      ? pub.readContract({ address: GAS_PRICE_ORACLE, abi: GAS_PRICE_ORACLE_ABI, functionName: 'getL1Fee', args: [SAMPLE_TX] })
      : Promise.resolve(0n),
  ])
  const gas = estimated * 12n / 10n
  const maxFeePerGas = current * 2n
  return { gas, maxFeePerGas, maxPriorityFeePerGas: capUnits(tip, maxFeePerGas), reserve: gas * maxFeePerGas + l1Fee * 2n }
}

/** Live native balance and the part of it that must stay behind to pay the network fee. */
export async function readNativeBalance(chainKey: string, owner: string, destination: string | null): Promise<{ balance: bigint; feeReserve: bigint }> {
  const { m, pub } = await clientFor(chainKey)
  const from = owner as `0x${string}`
  const balance = await pub.getBalance({ address: from })
  if (balance === 0n) return { balance, feeReserve: 0n }
  const { reserve } = await quoteNativeFee(pub, m, from, (destination ?? owner) as `0x${string}`)
  return { balance, feeReserve: reserve }
}

const RECEIPT_POLL_MS = 3_000
const RECEIPT_TIMEOUT_MS = 10 * 60_000

/**
 * True once mined, false on revert. The money is already on its way, so a failed read only means
 * "ask again": giving up early would leave a sent withdrawal out of the ledger.
 */
export async function waitForReceipt(rpc: string, chainKey: string, txHash: string, timeoutMs = RECEIPT_TIMEOUT_MS, pollMs = RECEIPT_POLL_MS): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  let lastErr: unknown
  while (Date.now() < deadline) {
    try {
      const receipt = await getTransactionReceipt(rpc, chainKey, txHash)
      if (receipt) return receipt.status === '0x1'
    } catch (err) {
      lastErr = err
    }
    await new Promise((r) => setTimeout(r, pollMs))
  }
  throw new Error(`No receipt for ${txHash} on ${chainKey}`, { cause: lastErr })
}

const LOCK_BUDGET_MS = 90_000
const CHAIN_NETWORK_LABEL: Record<string, string> = { BSC: 'BEP20', ETH: 'ERC20', MATIC: 'POLYGON', ARB: 'ARBITRUM', OP: 'OPTIMISM', BASE: 'BASE' }

/**
 * A gas delivery or user withdrawal still on its way may not show up in a load-balanced RPC's
 * pending nonce yet. Sending now could take the same nonce and knock the customer's tx out.
 */
async function assertNoSendInFlight(chainKey: string): Promise<void> {
  const network = CHAIN_NETWORK_LABEL[chainKey]
  const since = new Date(Date.now() - 30 * 60_000)
  const [orders, withdrawals] = await Promise.all([
    db.gasFeeOrder.count({ where: { chain: chainKey, status: 'sending' } }),
    network ? db.withdrawal.count({ where: { network, status: 'sent', updatedAt: { gte: since } } }) : Promise.resolve(0),
  ])
  if (orders + withdrawals > 0) {
    throw new AppError('HOT_WALLET_BUSY', `A customer transaction on ${chainKey} is still being sent from the hot wallet. Try again in a few minutes.`, 409)
  }
}

export interface EvmPayoutInput {
  chain: string
  destination: `0x${string}`
  /** Omit for the chain's native coin. */
  token?: { contract: `0x${string}`; decimals: number }
  /** Base units. */
  amount: bigint
  /** Base units that must still be in the wallet afterwards (users, unpaid orders, reserve). */
  keep: bigint
  /** Runs after signing and BEFORE the broadcast, so a hash always exists for anything sent. */
  onSigned: (txHash: string, amount: bigint) => Promise<void>
}

export interface EvmPayoutSent {
  txHash: `0x${string}`
  hotWalletAddress: string
  amount: bigint
  balanceBefore: bigint
  /** Resolves true on success, false on revert. Rejects if no receipt arrives in time. */
  confirmation: Promise<boolean>
}

export async function sendEvmPayout(input: EvmPayoutInput): Promise<EvmPayoutSent> {
  const chainKey = input.chain.toUpperCase()
  const { m, rpc, pub } = await clientFor(chainKey)

  const seed = decryptGasSeed()
  try {
    const account = privateKeyToAccount(deriveEvmPrivateKeyHex(seed, HOT_WALLET_INDEX))
    if (account.address.toLowerCase() === input.destination.toLowerCase()) {
      throw new AppError('INVALID_DESTINATION', 'The withdrawal destination is the hot wallet itself. Set a different wallet.', 400)
    }
    const wallet = createWalletClient({ chain: m.chain, transport: http(rpc, { timeout: 10_000, retryCount: 1 }), account })

    const sent = await withHotWalletLock(chainKey, async () => {
      const lockedAt = Date.now()
      await assertNoSendInFlight(chainKey)
      const [mined, nonce] = await Promise.all([
        getTransactionCount(rpc, chainKey, account.address, 'latest'),
        getTransactionCount(rpc, chainKey, account.address, 'pending'),
      ])
      // The balance still includes whatever a pending tx is about to spend, so a second
      // withdrawal now could send money that is already committed.
      if (nonce > mined) {
        throw new AppError('HOT_WALLET_BUSY', `The hot wallet still has an unconfirmed ${chainKey} transaction. Wait for it to confirm, then try again.`, 409)
      }

      const native = input.token ? null : await quoteNativeFee(pub, m, account.address, input.destination)
      const balanceBefore = input.token
        ? await pub.readContract({ address: input.token.contract, abi: ERC20_ABI, functionName: 'balanceOf', args: [account.address] })
        : await pub.getBalance({ address: account.address })

      const spendable = balanceBefore - input.keep - (native?.reserve ?? 0n)
      const amount = capUnits(input.amount, spendable)
      if (amount <= 0n) {
        throw new AppError('INSUFFICIENT_HOT_WALLET_BALANCE', 'Nothing is left to withdraw after user funds, open orders and the network fee.', 400)
      }

      const tx = input.token
        ? { to: input.token.contract, data: encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [input.destination, amount] }) }
        : { to: input.destination, value: amount, gas: native!.gas, maxFeePerGas: native!.maxFeePerGas, maxPriorityFeePerGas: native!.maxPriorityFeePerGas }
      const prepared = await wallet.prepareTransactionRequest({ account, chain: m.chain, nonce, ...tx } as never)
      const serialized = await wallet.signTransaction(prepared as never) as `0x${string}`
      const txHash = keccak256(serialized)

      await input.onSigned(txHash, amount)
      // The lock expires after 120s. Past this point another sender could reuse the same nonce.
      if (Date.now() - lockedAt > LOCK_BUDGET_MS) {
        throw new AppError('RPC_TOO_SLOW', 'The network was too slow to answer, so nothing was sent. Try again in a minute.', 503)
      }
      try {
        await pub.sendRawTransaction({ serializedTransaction: serialized })
      } catch (err) {
        // The node may have accepted it before the error. Only call it failed if nobody knows the tx.
        const known = await pub.getTransaction({ hash: txHash }).then(() => true, () => false)
        log.warn({ err, txHash, chain: chainKey, known }, 'evmPayout: broadcast returned an error')
        if (!known) {
          throw new AppError('BROADCAST_FAILED', `The network did not accept the transaction. Check ${txHash} on the block explorer before trying again.`, 502)
        }
      }
      return { txHash, amount, balanceBefore }
    })

    return {
      ...sent,
      hotWalletAddress: account.address,
      confirmation: waitForReceipt(rpc, chainKey, sent.txHash),
    }
  } finally {
    seed.fill(0)
  }
}
