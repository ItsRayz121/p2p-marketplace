/**
 * Pure TRON transaction-status rules (no I/O, unit-testable).
 *
 * Why this exists: the old lookup used TronGrid `/v1/transactions/{id}`, which returns 404 for
 * transactions that are already mined and SUCCESSFUL (a 6.3 TRX payout was reported "not seen
 * on-chain" while sitting in block 87852368). Worse, "not found" for a non-EVM chain is what the
 * attempt rules treat as proof of death after 15 minutes, which would have let an admin resend and
 * pay the customer twice. The full-node `/wallet/*` endpoints are the authoritative source.
 */

export type TronObserved = 'success' | 'reverted' | 'mempool' | 'not_found'

export interface TronNodeAnswer {
  /** POST /wallet/gettransactioninfobyid — `{}` until the tx is in a block. */
  info: { blockNumber?: number; result?: string; receipt?: { result?: string; net_fee?: number } } | null
  /** POST /wallet/gettransactionbyid — `{}` unless the node knows the tx (mined or pending). */
  tx: { ret?: Array<{ contractRet?: string }>; txID?: string; raw_data?: unknown } | null
}

const isEmpty = (o: object | null | undefined): boolean => !o || Object.keys(o).length === 0

/** Classify what ONE full node says about a tx. */
export function classifyTronNodeAnswer(a: TronNodeAnswer): TronObserved {
  const contractRet = a.tx?.ret?.[0]?.contractRet
  const inBlock = !isEmpty(a.info) && typeof a.info?.blockNumber === 'number'

  if (inBlock) {
    // Mined. The contract result is authoritative; fall back to the receipt for older node builds.
    if (contractRet) return contractRet === 'SUCCESS' ? 'success' : 'reverted'
    const receiptResult = a.info?.receipt?.result
    if (a.info?.result === 'FAILED') return 'reverted'
    if (receiptResult && receiptResult !== 'SUCCESS') return 'reverted'
    return 'success'
  }
  if (contractRet) return contractRet === 'SUCCESS' ? 'success' : 'reverted'
  if (!isEmpty(a.tx) && a.tx?.raw_data) return 'mempool' // known to the node, not yet in a block
  return 'not_found'
}

/**
 * Combine several independent sources. A definitive answer (mined success / revert) from ANY source
 * wins; "not found" is only ever reported when at least one source was reachable and NONE saw the tx.
 * `null` = that source was unreachable (HTTP error / timeout) and must not count as "not found".
 */
export function mergeTronObservations(obs: Array<TronObserved | null>): TronObserved | 'unreachable' {
  const reachable = obs.filter((o): o is TronObserved => o !== null)
  if (reachable.length === 0) return 'unreachable'
  if (reachable.includes('success')) return 'success'
  if (reachable.includes('reverted')) return 'reverted'
  if (reachable.includes('mempool')) return 'mempool'
  return 'not_found'
}

/** Tronscan `/api/transaction-info` (independent backup index). Empty object = unknown tx. */
export function classifyTronscan(body: { contractRet?: string; block?: number; confirmed?: boolean } | null): TronObserved {
  if (!body || isEmpty(body)) return 'not_found'
  if (body.contractRet) return body.contractRet === 'SUCCESS' ? 'success' : 'reverted'
  return 'not_found'
}
