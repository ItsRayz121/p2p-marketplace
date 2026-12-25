import type { DisplayRates, MarketRow } from '@/lib/api'
import { fmtLocal, localPrices } from '@/lib/localPrices'

const SOURCE: Record<MarketRow['dataSource'], string> = {
  completed_trades: 'Based on the latest completed trade on RupChain',
  active_listings: 'Based on offers open on RupChain now. No completed trade yet.',
  live_market: 'Based on the external market price.',
  none: '',
}

/** One token's price in USDT and local currencies. Server-rendered so search engines read real numbers. */
export function LocalPriceTable({ row, fx }: { row: MarketRow; fx: DisplayRates | null }) {
  if (row.lastPriceUsdt === null && row.lastPricePkr === null) {
    return (
      <div className="rounded-xl border border-border bg-surface p-5 text-sm text-text-secondary">
        No {row.symbol} trades or open offers on RupChain yet, so there is no price to show.
      </div>
    )
  }
  const prices = localPrices(row, fx)
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <table className="w-full text-sm">
        <caption className="px-4 pt-4 pb-2 text-left text-sm font-bold text-text-primary">1 {row.symbol} in your currency</caption>
        <tbody>
          {row.lastPriceUsdt !== null && row.symbol !== 'USDT' && (
            <tr className="border-t border-border bg-primary/5">
              <th scope="row" className="px-4 py-2.5 text-left font-semibold text-text-primary">USDT <span className="font-normal text-text-muted">· any country</span></th>
              <td className="px-4 py-2.5 text-right font-bold tabular-nums text-text-primary">{fmtLocal(row.lastPriceUsdt)}</td>
            </tr>
          )}
          {prices.map((p) => (
            <tr key={p.code} className="border-t border-border">
              <th scope="row" className="px-4 py-2.5 text-left font-semibold text-text-primary">{p.code} <span className="font-normal text-text-muted">· {p.country}</span></th>
              <td className="px-4 py-2.5 text-right tabular-nums text-text-primary">≈ {fmtLocal(p.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-border px-4 py-3 text-xs text-text-muted">
        {SOURCE[row.dataSource]}{row.dataSource === 'completed_trades' && `${row.lastTradedAt ? `, ${new Date(row.lastTradedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}` : ''}.`} Local prices are estimates; USDT can cost more or less than the bank rate where you live.{' '}
        {/* The free rate source requires this link wherever its rates are shown; a paid key removes the need. */}
        {fx && <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer" className="underline">Rates By Exchange Rate API</a>}
      </p>
    </div>
  )
}
