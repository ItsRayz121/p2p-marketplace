import Link from 'next/link'
import type { DisplayRates, MarketRow } from '@/lib/api'
import { CtmPriceChart } from '@/components/ctm/CtmPriceChart'
import { LocalPriceTable } from '@/components/markets/LocalPriceTable'
import { fetchAllTimeHistory, fetchTokenForArticle } from '@/lib/marketsFetch'
import { fmtLocal } from '@/lib/localPrices'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** A live price table or all-time chart inside an article. Renders nothing if the token is gone. */
export async function ArticleLiveBlock({ type, slug, rows, fx }: {
  type: 'price' | 'chart'; slug: string; rows: MarketRow[]; fx: DisplayRates | null
}) {
  const row = rows.find((r) => r.slug === slug)
  if (!row) return null
  if (type === 'price') return <LocalPriceTable row={row} fx={fx} />

  const token = await fetchTokenForArticle(slug)
  if (!token) return null
  const history = await fetchAllTimeHistory(token.id)
  const real = history?.candles.filter((c) => c.n > 0) ?? []
  const first = real[0], last = real[real.length - 1]
  if (!history || !first || !last) {
    return <div className="rounded-xl border border-border bg-surface p-5 text-sm text-text-secondary">No completed {row.symbol} trades on RupChain yet. The chart starts with the first one.</div>
  }
  const rate = history.usdtPkrRate
  const price = (pkr: number) => (rate ? `${fmtLocal(pkr / rate)} USDT` : `PKR ${fmtLocal(pkr)}`)
  const facts = [
    [history.droppedOutliers ? 'Earliest shown' : 'First trade', price(first.o)], ['Highest', price(Math.max(...real.map((c) => c.h)))],
    ['Lowest', price(Math.min(...real.map((c) => c.l)))], ['Latest trade', price(last.c)],
  ]
  return (
    <div className="space-y-3">
      <CtmPriceChart tokenId={token.id} tokenSymbol={row.symbol} />
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-surface px-3 py-2">
            <dt className="text-xs text-text-muted">{label}</dt>
            <dd className="text-sm font-bold tabular-nums text-text-primary">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-text-muted">
        {history.tradeCount} completed {history.tradeCount === 1 ? 'trade' : 'trades'} since {day(history.droppedOutliers ? first.t : history.from)}
        {rate ? ', converted at today’s USDT rate' : ''}.{' '}
        {history.droppedOutliers > 0 && `${history.droppedOutliers} with a price far from the rest left out. `}
        <Link href={`/markets/${slug}`} className="text-primary underline">See the {row.symbol} market</Link>
      </p>
    </div>
  )
}
