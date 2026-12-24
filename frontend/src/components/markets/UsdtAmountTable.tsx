import type { MarketRow } from '@/lib/api'
import { fmtLocal } from '@/lib/localPrices'

const AMOUNTS = [1, 10, 50, 100, 500, 1000]

/** "100 usdt to pkr" and friends, answered in the page's HTML at the RupChain price. */
export function UsdtAmountTable({ row }: { row: Pick<MarketRow, 'lastPricePkr'> }) {
  const price = row.lastPricePkr
  if (price === null) return null
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <table className="w-full text-sm">
        <caption className="px-4 pt-4 pb-2 text-left text-sm font-bold text-text-primary">USDT to PKR</caption>
        <tbody>
          {AMOUNTS.map((n) => (
            <tr key={n} className="border-t border-border">
              <th scope="row" className="px-4 py-2.5 text-left font-semibold text-text-primary">{n.toLocaleString('en-US')} USDT</th>
              <td className="px-4 py-2.5 text-right tabular-nums text-text-primary">PKR {fmtLocal(n * price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
