import type { RecentTrade } from '@/lib/api'
import { tradeTimeAgo } from '@/lib/timeAgo'

/** Formats an API decimal string; falls back to the raw text if it isn't a number. */
function amountText(raw: string, minDigits: number, maxDigits: number): string {
  const n = Number(raw)
  if (!Number.isFinite(n)) return raw
  return n.toLocaleString('en-US', { minimumFractionDigits: minDigits, maximumFractionDigits: maxDigits })
}

/** Renders one CTM/USDT trade entry: "1,000 USDT  Ali bought from Sara  5m ago". */
export function tradeTickerItem(
  t: RecentTrade,
  opts?: { amountFormat?: 'grouped' | 'fixed2'; /** "Ali bought 1,000 USDT from Sara" */ nameFirst?: boolean }
) {
  const amount = opts?.amountFormat === 'fixed2' ? amountText(t.amount, 2, 2) : amountText(t.amount, 0, 4)
  const buyer = t.buyerFullName || t.buyerUsername || 'A trader'
  const seller = t.sellerFullName || t.sellerUsername || 'a trader'
  const age = tradeTimeAgo(t.completedAt)
  if (opts?.nameFirst) {
    return (
      <>
        <span className="text-text-secondary">{buyer} bought <b className="font-semibold tabular-nums text-text-primary">{amount} {t.coin}</b> from {seller}</span>
        {age && <span className="tabular-nums text-text-muted">{age}</span>}
      </>
    )
  }
  return (
    <>
      <span className="font-semibold tabular-nums text-text-primary">{amount} {t.coin}</span>
      <span className="text-text-secondary">{buyer} bought from {seller}</span>
      {age && <span className="tabular-nums text-text-muted">{age}</span>}
    </>
  )
}

export interface GasTickerPurchase {
  id: string
  amount: string
  token: string
  chain?: string
  completedAt: string
  buyerUsername?: string
  buyerFullName?: string | null
}

/** Renders one gas-fee purchase entry: "0.05 BNB  gas for Ali  5m ago". */
export function gasTickerItem(p: GasTickerPurchase) {
  const age = tradeTimeAgo(p.completedAt)
  return (
    <>
      <span className="font-semibold tabular-nums text-text-primary">{amountText(p.amount, 0, 4)} {p.token}</span>
      <span className="text-text-secondary">gas for {p.buyerFullName || p.buyerUsername || 'a trader'}</span>
      {age && <span className="tabular-nums text-text-muted">{age}</span>}
    </>
  )
}
