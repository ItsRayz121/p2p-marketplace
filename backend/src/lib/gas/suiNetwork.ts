/**
 * Everything that talks to the SUI network, over GraphQL. SUI removed JSON-RPC from its nodes in 2026, so
 * balances, sending and confirmation all go through SUI_GRAPHQL_URL. Encoding lives in suiTx.ts.
 */
import { randomInt } from 'crypto'
import { env } from '../env'
import { logger } from '../logger'
import {
  encodeSuiTransfer, planSuiSpend, suiDigest, SUI_COIN_TYPE, SUI_GAS_BUDGET_MIST,
  type SuiCoinRef, type SuiFunds,
} from './suiTx'

/** The network answered and said no (bad input, expired, …). Asking again gives the same answer. */
export class SuiRejectedError extends Error {
  override name = 'SuiRejectedError'
}

/** One GraphQL call. Network trouble is retried twice: every query is read-only, and executing the same signed bytes twice pays once. */
export async function suiGraphql<T>(query: string, variables: Record<string, unknown> = {}, timeoutMs = 10_000): Promise<T> {
  let lastErr: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 500 * attempt))
    try {
      const res = await fetch(env.SUI_GRAPHQL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) throw new Error(`SUI GraphQL HTTP ${res.status}`)
      const json = (await res.json()) as {
        data?: T | null
        errors?: Array<{ message?: string; extensions?: { chain?: string[] } }>
      }
      const first = json.errors?.[0]
      if (first) throw new SuiRejectedError(`SUI GraphQL: ${[first.message, ...(first.extensions?.chain ?? [])].join(' ')}`)
      if (!json.data) throw new Error('SUI GraphQL: no data')
      return json.data
    } catch (err) {
      if (err instanceof SuiRejectedError) throw err
      lastErr = err
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('SUI GraphQL failed')
}

/** Everything the address holds of a coin type: Coin objects plus its address balance, in base units. */
export async function getSuiCoinBalance(owner: string, coinType: string = SUI_COIN_TYPE): Promise<bigint> {
  const data = await suiGraphql<{ address?: { balance?: { totalBalance?: string } | null } | null }>(
    'query($a: SuiAddress!, $t: String!) { address(address: $a) { balance(coinType: $t) { totalBalance } } }',
    { a: owner, t: coinType },
  )
  return BigInt(data.address?.balance?.totalBalance ?? '0')
}

export async function getSuiCoinDecimals(coinType: string): Promise<number | null> {
  const data = await suiGraphql<{ coinMetadata?: { decimals?: number | null } | null }>(
    'query($t: String!) { coinMetadata(coinType: $t) { decimals } }',
    { t: coinType },
  )
  return data.coinMetadata?.decimals ?? null
}

export async function getSuiReferenceGasPrice(): Promise<bigint> {
  const data = await suiGraphql<{ epoch: { referenceGasPrice: string } }>('{ epoch { referenceGasPrice } }')
  return BigInt(data.epoch.referenceGasPrice)
}

export type SuiTxState = 'success' | 'reverted' | 'not_found'

export async function getSuiTxState(digest: string): Promise<SuiTxState> {
  const data = await suiGraphql<{ transaction?: { effects?: { status?: string | null } | null } | null }>(
    'query($d: String!) { transaction(digest: $d) { effects { status } } }',
    { d: digest },
  )
  const status = data.transaction?.effects?.status
  if (!status) return 'not_found'
  return status === 'SUCCESS' ? 'success' : 'reverted'
}

interface CoinPage {
  address?: {
    balance?: { addressBalance?: string | null } | null
    objects?: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null }
      nodes: Array<{ address: string; version: number; digest: string; contents: { json: { balance: string } } }>
    } | null
  } | null
}

/** Coin objects and address balance of one type. Stops reading once the coins cover `need`, so dust sent to the wallet cannot slow a payout. */
async function loadFunds(owner: string, coinType: string, need: bigint): Promise<SuiFunds> {
  const coins: SuiCoinRef[] = []
  let addressBalance = 0n
  let covered = 0n
  let after: string | null = null
  for (let page = 0; page < 20; page++) {
    const data: CoinPage = await suiGraphql<CoinPage>(
      `query($a: SuiAddress!, $t: String!, $o: String!, $after: String) {
        address(address: $a) {
          balance(coinType: $t) { addressBalance }
          objects(first: 50, after: $after, filter: { type: $o }) {
            pageInfo { hasNextPage endCursor }
            nodes { address version digest contents { json } }
          }
        }
      }`,
      { a: owner, t: coinType, o: `0x2::coin::Coin<${coinType}>`, after },
    )
    addressBalance = BigInt(data.address?.balance?.addressBalance ?? '0')
    for (const n of data.address?.objects?.nodes ?? []) {
      const balance = BigInt(n.contents.json.balance)
      covered += balance
      coins.push({ objectId: n.address, version: String(n.version), digest: n.digest, balance })
    }
    const info = data.address?.objects?.pageInfo
    if (!info?.hasNextPage || covered >= need) break
    after = info.endCursor
  }
  return { coins, addressBalance }
}

const EPOCH_MS = 24 * 60 * 60_000
const EPOCH_END_MARGIN_MS = 2 * 60_000

export interface SuiTransferRequest { sender: string; to: string; coinType: string; amount: bigint }

/**
 * Build a transfer and have the network run it without committing. Needs no key and moves nothing. Throws
 * when it would fail, so a payout that cannot succeed is never signed.
 */
export async function prepareSuiTransfer({ sender, to, coinType, amount }: SuiTransferRequest): Promise<{ bytes: Uint8Array; digest: string }> {
  const native = coinType === SUI_COIN_TYPE
  const [net, sui, token] = await Promise.all([
    suiGraphql<{ chainIdentifier: string; epoch: { epochId: number; startTimestamp: string; referenceGasPrice: string } }>(
      '{ chainIdentifier epoch { epochId startTimestamp referenceGasPrice } }',
    ),
    loadFunds(sender, SUI_COIN_TYPE, native ? amount + SUI_GAS_BUDGET_MIST : SUI_GAS_BUDGET_MIST),
    native ? undefined : loadFunds(sender, coinType, amount),
  ])

  // Valid for the current epoch only, so an unseen payout is provably dead a day later. Right at the end
  // of an epoch it gets the next one too, or it could expire while being sent.
  const { epochId, startTimestamp, referenceGasPrice } = net.epoch
  const endingSoon = Date.now() > new Date(startTimestamp).getTime() + EPOCH_MS - EPOCH_END_MARGIN_MS

  const bytes = encodeSuiTransfer({
    sender, to, coinType, amount,
    plan: planSuiSpend({ amount, native, sui, ...(token ? { token } : {}) }),
    gasPrice: BigInt(referenceGasPrice),
    validity: { minEpoch: epochId, maxEpoch: endingSoon ? epochId + 1 : epochId, chain: net.chainIdentifier, nonce: randomInt(2 ** 32) },
  })
  const digest = suiDigest(bytes)

  const sim = await suiGraphql<{ simulateTransaction: { effects: { digest: string; status: string; executionError: { message: string } | null } } }>(
    'query($t: JSON!) { simulateTransaction(transaction: $t) { effects { digest status executionError { message } } } }',
    { t: { bcs: { value: Buffer.from(bytes).toString('base64') } } },
  )
  const effects = sim.simulateTransaction.effects
  if (effects.status !== 'SUCCESS') throw new Error(`SUI transfer would fail: ${effects.executionError?.message ?? effects.status}`)
  // The digest is how the payout is tracked, so the network must agree on it.
  if (effects.digest !== digest) throw new Error(`SUI digest mismatch: computed ${digest}, network says ${effects.digest}`)
  return { bytes, digest }
}

// One SUI payout at a time: two at once would pick the same coin, and one of them would be refused.
let sendQueue: Promise<unknown> = Promise.resolve()

const INDEX_WAIT_MS = 20_000

/**
 * Send one transfer. `journal` stores the digest BEFORE anything is broadcast. An error thrown before that
 * means nothing was sent; after it the digest is always returned and the caller checks what happened.
 */
export function sendSuiTransfer(
  request: SuiTransferRequest,
  sign: (bytes: Uint8Array) => Promise<{ signature: string }>,
  journal?: (digest: string) => Promise<void>,
): Promise<string> {
  const run = async (): Promise<string> => {
    const { bytes, digest } = await prepareSuiTransfer(request)
    const { signature } = await sign(bytes)
    if (journal) await journal(digest)
    try {
      await suiGraphql(
        'mutation($t: Base64!, $s: [Base64!]!) { executeTransaction(transactionDataBcs: $t, signatures: $s) { effects { status } } }',
        { t: Buffer.from(bytes).toString('base64'), s: [signature] },
        30_000,
      )
      // Reads lag a little behind. The next payout must see the coins this one changed.
      const until = Date.now() + INDEX_WAIT_MS
      while (Date.now() < until && (await getSuiTxState(digest)) === 'not_found') await new Promise((r) => setTimeout(r, 1_000))
    } catch (err) {
      logger.warn({ err, txHash: digest }, 'SUI send returned an error: outcome unknown, digest journaled for verification')
    }
    return digest
  }
  const result = sendQueue.then(run)
  sendQueue = result.catch(() => {})
  return result
}
