/**
 * Platform payout — sends platform-owned funds from the shared hot wallet to an
 * EXTERNAL operator-controlled wallet (real withdrawal, not an internal move).
 *
 * Safety contract:
 *   - Caller MUST verify `amount <= safe-withdrawable` (see gas.revenue.ts)
 *     BEFORE calling this function.
 *   - Sends are serialized through the per-chain hot-wallet lock so a payout can
 *     never collide on a nonce with an in-flight gas delivery from the same wallet.
 *   - EVM payouts return once broadcast; `confirmation` resolves when the receipt arrives.
 *   - Private key bytes are zeroed immediately after signing.
 *   - TRON payout is not automated — throws a clear error (sweep TRC20 manually).
 */

import { env } from './env'
import { decryptGasSeed, getEvmHotWalletAddress } from './gas/gasWalletService'
import { getAptosHotWalletAddress } from './gas/aptosWalletService'
import { getHotWalletTokenBalance } from './gas/gas.tokenBalance'
import { resolveTokenContract, chainFamily, type WithdrawableResult } from './gas/gas.revenue'
import { EVM_PAYOUT, sendEvmPayout, toBaseUnits } from './gas/evmPayout'
import { formatUnits } from 'viem'
import { withHotWalletLock } from './hotWalletLock'
import { logger as log } from './logger'

export interface PayoutResult {
  txHash: string
  destination: string
  hotWalletAddress: string
  tokenSymbol: string
  chain: string
  amount: number
  hotWalletBalanceBefore: number
  /** Resolves true once mined successfully, false on revert. Rejects if the chain never answers. */
  confirmation: Promise<boolean>
}

/** Called with the tx hash before an EVM broadcast (Aptos: right after submit). */
export type OnPayoutSigned = (txHash: string, amount: number) => Promise<void>

async function withdrawEvm(
  chain: string,
  symbol: string,
  amount: number,
  keep: number,
  destination: string,
  token: { contract: `0x${string}`; decimals: number } | null,
  onSigned: OnPayoutSigned,
): Promise<PayoutResult> {
  const decimals = token?.decimals ?? 18
  const sent = await sendEvmPayout({
    chain,
    destination: destination as `0x${string}`,
    ...(token ? { token } : {}),
    amount: toBaseUnits(amount, decimals),
    keep: toBaseUnits(keep, decimals),
    onSigned: (hash, units) => onSigned(hash, Number(formatUnits(units, decimals))),
  })
  return {
    txHash: sent.txHash, destination, hotWalletAddress: sent.hotWalletAddress, tokenSymbol: symbol,
    chain: chain.toUpperCase(), amount: Number(formatUnits(sent.amount, decimals)),
    hotWalletBalanceBefore: Number(formatUnits(sent.balanceBefore, decimals)),
    confirmation: sent.confirmation,
  }
}

async function withdrawAptos(
  tokenSymbol: string,
  amount: number,
  destination: string,
  contract: string,
  decimals: number,
  keep: number,
  onSigned: OnPayoutSigned,
): Promise<PayoutResult> {
  const { Aptos, AptosConfig, Account, Ed25519PrivateKey } = await import('@aptos-labs/ts-sdk')
  const { deriveAptosPrivateKeyForDelivery } = await import('./gas/aptosWalletService')

  const owner = getAptosHotWalletAddress()
  if (!owner) throw new Error('Aptos hot wallet not configured.')

  const config = new AptosConfig({
    fullnode: env.APTOS_FULLNODE_URL,
    indexer:  env.APTOS_INDEXER_URL,
    ...(env.APTOS_API_KEY ? { clientConfig: { API_KEY: env.APTOS_API_KEY } } : {}),
  })
  const aptos = new Aptos(config)

  // Same lock as Aptos deliveries, user withdrawals and sweeps (sequence numbers). The balance is
  // re-read inside it, so two admins cannot both spend the same headroom.
  return withHotWalletLock('aptos', async () => {
  const { balance: hotWalletBalanceBefore } = await getHotWalletTokenBalance('APT', contract, owner, decimals)
  const sendAmount = Math.min(amount, hotWalletBalanceBefore - keep)
  const scaled = BigInt(Math.floor(Number(Math.max(0, sendAmount).toFixed(decimals)) * 10 ** decimals))
  if (scaled <= 0n) throw new Error('Nothing is left to withdraw on Aptos after user funds.')

  const seed = decryptGasSeed()
  let privKey: Buffer | null = null
  try {
    privKey = deriveAptosPrivateKeyForDelivery(seed)
    const account = Account.fromPrivateKey({ privateKey: new Ed25519PrivateKey(new Uint8Array(privKey)) })
    const txn = await aptos.transaction.build.simple({
      sender: account.accountAddress,
      data: {
        function: '0x1::primary_fungible_store::transfer',
        typeArguments: ['0x1::fungible_asset::Metadata'],
        functionArguments: [contract, destination, scaled],
      },
    })
    const pending = await aptos.signAndSubmitTransaction({ signer: account, transaction: txn })
    // Already submitted: a failed audit write must not make a sent withdrawal look failed.
    await onSigned(pending.hash, sendAmount).catch((err) => log.error({ err, txHash: pending.hash }, 'treasury.sweep: Aptos withdrawal sent, audit write failed'))
    await aptos.waitForTransaction({ transactionHash: pending.hash })
    log.info({ txHash: pending.hash, tokenSymbol, amount: sendAmount, destination }, 'treasury.sweep: Aptos external withdrawal confirmed')
    return { txHash: pending.hash, destination, hotWalletAddress: owner, tokenSymbol, chain: 'APT', amount: sendAmount, hotWalletBalanceBefore, confirmation: Promise.resolve(true) }
  } finally {
    seed.fill(0)
    if (privKey) privKey.fill(0)
  }
  })
}

/** Amount that must stay in the wallet. The network fee is worked out again at send time. */
function keepBack(w: WithdrawableResult): number {
  return w.userLiability + w.pendingOut + w.buffer + w.openOrders
}

/**
 * Send `amount` of `w.token` from the hot wallet to `destination` (external wallet). `w` comes
 * from getWithdrawable / getNativeWithdrawable and the caller has capped `amount` at `w.available`.
 */
export async function withdrawFromHotWallet(
  w: WithdrawableResult,
  amount: number,
  destination: string,
  onSigned: OnPayoutSigned,
): Promise<PayoutResult> {
  const { chain, token } = w
  if (w.isNative) {
    if (!EVM_PAYOUT[chain]) throw new Error(`Withdrawal not supported for chain "${chain}".`)
    return withdrawEvm(chain, token, amount, keepBack(w), destination, null, onSigned)
  }

  const family = chainFamily(chain)
  if (family === 'tron') {
    throw new Error('TRON withdrawal is not automated. Sweep TRC20 manually from the hot wallet using your wallet app.')
  }
  if (!family) throw new Error(`Withdrawal not supported for chain "${chain}".`)

  const contract = await resolveTokenContract(chain, token)
  if (!contract) throw new Error(`No on-chain contract found for ${token} on ${chain}.`)

  const owner = family === 'aptos' ? getAptosHotWalletAddress() : getEvmHotWalletAddress()
  if (!owner) throw new Error(`Hot wallet address unavailable for ${chain}.`)

  // Authoritative decimals from the live token read (same source delivery uses).
  const { decimals } = await getHotWalletTokenBalance(chain, contract, owner)

  if (family === 'aptos') return withdrawAptos(token, amount, destination, contract, decimals, keepBack(w), onSigned)
  return withdrawEvm(chain, token, amount, keepBack(w), destination, { contract: contract as `0x${string}`, decimals }, onSigned)
}
