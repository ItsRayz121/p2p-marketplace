/**
 * Checks once whether the transaction behind a wallet activity row really happened, and saves the answer
 * on the row so nobody has to press Verify and no page view asks the blockchain again.
 *
 * Runs on its own timer (every 5 minutes, a few rows each time), away from the gas delivery queue, and never through Alchemy, whose
 * monthly quota is for payments. The Verify button uses every endpoint, since a person asked for it.
 */
import type { GasLedgerEntry } from '@prisma/client'
import { db } from '../prisma'
import { logger } from '../logger'
import { isLookalike } from '../addressRisk'
import { getTransactionByHash, getTransactionReceiptWithLogs, parseErc20Transfers, type EvmReceiptWithLogs, type EvmTxBasic } from '../evmRpc'
import { getCustomEvmChainSync } from './customEvmChains'
import { evmEndpoints, getTxStatus } from './gas.confirmation'
import { getOwnWallets, normalizeAddress } from './gas.paymentGuards'
import { createAdminNotif } from '../../services/adminNotification.service'

export type LedgerCheckStatus =
  | 'verified'           // receiver and amount match
  | 'token_confirmed'    // the transaction succeeded; the amount was not compared
  | 'contract'           // sent through a contract (exchange payout), so receiver and amount are not in the transaction itself
  | 'mismatch_amount' | 'mismatch_receiver' | 'lookalike' | 'reverted' | 'not_found'
  | 'unknown'            // no node could tell

export interface LedgerCheck { status: LedgerCheckStatus | 'no_tx_hash'; note: string; retry?: boolean }

const BAD = new Set<string>(['mismatch_amount', 'mismatch_receiver', 'lookalike', 'reverted', 'not_found'])
const MAX_ATTEMPTS = 3
const PER_RUN = 10
const MINUTE = 60_000
/** Free nodes forget old transactions, so "not found" says nothing about an older row. */
const NODE_MEMORY_MS = 2 * 24 * 60 * MINUTE
/** Older rows are left to the Verify button. */
const AUTO_CHECK_MS = 30 * 24 * 60 * MINUTE
/** Exact names only: a fake token is recorded as FAKE-USDT and must not be compared with real USDT. */
const USDT_SYMBOLS = new Set(['USDT', 'BSC-USD'])

const USDT: Record<string, { address: string; decimals: number }> = {
  BSC: { address: '0x55d398326f99059ff775485246999027b3197955', decimals: 18 },
  ETHEREUM: { address: '0xdac17f958d2ee523a2206206994597c13d831ec7', decimals: 6 },
}

type Entry = Pick<GasLedgerEntry, 'id' | 'chain' | 'entryType' | 'txHash' | 'fromAddress' | 'toAddress' | 'nativeAmount' | 'nativeSymbol' | 'tokenSymbol' | 'tokenAmount' | 'sourceKey' | 'createdAt' | 'chainAttempts' | 'chainStatus'>

const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && normalizeAddress(a) === normalizeAddress(b)
const near = (got: number, want: number) => Math.abs(got - want) <= Math.max(1e-9, want * 0.001)

/** Pure: compares what the chain says with what we recorded. */
export function judgeEvm(entry: Entry, tx: EvmTxBasic, receipt: EvmReceiptWithLogs | null, chainKey: string, nativeDecimals = 18): LedgerCheck {
  if (receipt?.status === '0x0') return { status: 'reverted', note: 'The transaction failed on the blockchain, so nothing moved.' }
  if (!receipt) return { status: 'unknown', note: 'The transaction is not finished yet.', retry: true }
  if (entry.tokenSymbol) {
    const usdt = USDT_SYMBOLS.has(entry.tokenSymbol.toUpperCase()) ? USDT[chainKey] : undefined
    if (!usdt) return { status: 'token_confirmed', note: `The transaction succeeded. The ${entry.tokenSymbol} amount was not compared.` }
    const want = Math.abs(Number(entry.tokenAmount ?? 0))
    const toUs = parseErc20Transfers(receipt.logs, usdt.address).filter((t) => !entry.toAddress || same(t.to, entry.toAddress))
    const amounts = toUs.map((t) => Number(t.value) / 10 ** usdt.decimals)
    if (amounts.some((a) => near(a, want))) return { status: 'verified', note: `${want} ${entry.tokenSymbol} to ${entry.toAddress ?? 'the wallet'} is on the blockchain.` }
    if (amounts.length > 0) return { status: 'mismatch_amount', note: `The blockchain shows ${amounts.join(', ')} ${entry.tokenSymbol}. We recorded ${want}.` }
    return { status: 'mismatch_receiver', note: `This transaction sent no ${entry.tokenSymbol} to ${entry.toAddress}.` }
  }
  const want = Math.abs(Number(entry.nativeAmount))
  const got = Number(tx.value) / 10 ** nativeDecimals
  const toMatches = !entry.toAddress || same(tx.to, entry.toAddress)
  if (toMatches && near(got, want)) return { status: 'verified', note: `${want} ${entry.nativeSymbol} to ${tx.to} is on the blockchain.` }
  if (!toMatches && (receipt.logs.length > 0 || (tx.input && tx.input !== '0x'))) return { status: 'contract', note: `Sent through a contract (${tx.to}), as exchanges do. The transaction succeeded; check the amount in the explorer.` }
  if (!toMatches) return { status: 'mismatch_receiver', note: `The blockchain shows it went to ${tx.to}. We recorded ${entry.toAddress}.` }
  return { status: 'mismatch_amount', note: `The blockchain shows ${got} ${entry.nativeSymbol}. We recorded ${want}.` }
}

/** Address poisoning: a sender or receiver that only resembles a wallet we use. */
async function lookalikeOf(entry: Entry, sender: string | null): Promise<string | null> {
  const own = await getOwnWallets()
  for (const a of [entry.fromAddress, entry.toAddress, sender]) {
    const twin = a && [...own].find((w) => isLookalike(w, a))
    if (twin) return `${a} only looks like our wallet ${twin}. Do not copy it or send to it.`
  }
  return null
}

export async function checkLedgerEntry(entry: Entry, allEndpoints: boolean): Promise<LedgerCheck> {
  if (!entry.txHash) return { status: 'no_tx_hash', note: 'An internal record with no blockchain transaction.' }
  // Reversals carry the hash of the transaction that never happened.
  if (entry.sourceKey?.startsWith('gas-delivery-reversal-')) return { status: 'no_tx_hash', note: 'A correction in our books, not a transaction.' }
  // A withdrawal fee carries the hash of the withdrawal, but the fee itself never moved on the blockchain.
  if (entry.entryType === 'platform_fee') return { status: 'no_tx_hash', note: 'A fee we kept, recorded in our books. The transaction is the withdrawal it came from.' }

  const evm = await evmEndpoints(entry.chain)
  if (!evm) {
    const twin = await lookalikeOf(entry, null)
    if (twin) return { status: 'lookalike', note: twin }
    try {
      const { state } = await getTxStatus(entry.chain, entry.txHash)
      if (state === 'success') return { status: 'token_confirmed', note: 'The transaction succeeded on the blockchain. The amount was not compared.' }
      if (state === 'reverted') return { status: 'reverted', note: 'The transaction failed on the blockchain, so nothing moved.' }
      // TON can only look through the last few transactions of the wallet.
      if (state === 'not_found' && entry.chain !== 'TON') return { status: 'not_found', note: 'This transaction is not on the blockchain. The hash may be wrong.', retry: true }
      return { status: 'unknown', note: 'The network has no answer yet.', retry: true }
    } catch {
      return { status: 'unknown', note: `Could not reach the ${entry.chain} network.`, retry: true }
    }
  }

  const urls = (allEndpoints ? evm.urls : evm.urls.filter((u) => !/alchemy\.com/i.test(u))).slice(0, 4)
  let answered = 0
  for (const url of urls) {
    try {
      const tx = await getTransactionByHash(url, evm.key, entry.txHash)
      answered++
      if (!tx) continue
      const twin = await lookalikeOf(entry, tx.from)
      if (twin) return { status: 'lookalike', note: twin }
      return judgeEvm(entry, tx, await getTransactionReceiptWithLogs(url, evm.key, entry.txHash), evm.key, getCustomEvmChainSync(evm.key)?.decimals ?? 18)
    } catch { /* try the next endpoint */ }
  }
  return answered > 0
    ? { status: 'not_found', note: 'This transaction is not on the blockchain. The hash may be wrong.', retry: true }
    : { status: 'unknown', note: `Could not reach the ${entry.chain} network.`, retry: true }
}

/** Check one row and save the answer. */
export async function verifyLedgerEntry(entry: Entry, allEndpoints = false): Promise<LedgerCheck> {
  let result = await checkLedgerEntry(entry, allEndpoints)
  if (result.status === 'not_found' && Date.now() - entry.createdAt.getTime() > NODE_MEMORY_MS) {
    result = { ...result, status: 'unknown', note: 'No node still has this transaction. Old ones are often dropped, so check it in the explorer.' }
  }
  const attempts = entry.chainAttempts + (allEndpoints ? 0 : 1)
  // "No answer yet" from the Verify button is only shown, not saved: saving it would replace a good result
  // or stop the automatic check. It is saved on rows the automatic check no longer looks at.
  const autoIsDone = !entry.chainStatus && Date.now() - entry.createdAt.getTime() > AUTO_CHECK_MS
  const final = !result.retry || (allEndpoints ? autoIsDone : attempts >= MAX_ATTEMPTS)
  await db.gasLedgerEntry.update({
    where: { id: entry.id },
    data: { chainAttempts: attempts, ...(final ? { chainStatus: result.status, chainNote: result.note.slice(0, 400), chainCheckedAt: new Date() } : {}) },
  })
  if (final && !allEndpoints && BAD.has(result.status) && Date.now() - entry.createdAt.getTime() < NODE_MEMORY_MS) {
    await createAdminNotif({
      category: 'GAS',
      title: result.status === 'lookalike' ? 'Lookalike address in wallet activity' : 'Wallet activity does not match the blockchain',
      body: `${result.note}\n\nTransaction: ${entry.txHash}`,
      href: `/admin/gas/wallet-activity?search=${encodeURIComponent(entry.txHash ?? '')}`,
      metadata: { ledgerEntryId: entry.id, status: result.status },
      repeatKey: `ledger-check:${entry.id}`,
    })
  }
  return result
}

/** A few unchecked rows per run, new ones first. Rows older than 30 days are left to the Verify button. */
export async function runLedgerVerify(): Promise<number> {
  const now = Date.now()
  const rows = await db.gasLedgerEntry.findMany({
    where: {
      chainStatus: null, txHash: { not: null }, chainAttempts: { lt: MAX_ATTEMPTS },
      createdAt: { gte: new Date(now - AUTO_CHECK_MS), lte: new Date(now - 3 * MINUTE) },
    },
    orderBy: [{ chainAttempts: 'asc' }, { createdAt: 'desc' }],
    take: PER_RUN,
  })
  for (const row of rows) {
    try { await verifyLedgerEntry(row) } catch (err) { logger.warn({ err, id: row.id }, 'ledger check failed') }
  }
  return rows.length
}
