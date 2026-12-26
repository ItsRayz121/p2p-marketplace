'use client'

import type { PortfolioSummaryResponse } from '@/lib/portfolio/types'
import { computeFigures, type Figure } from '@/lib/portfolio/engine/figures'
import { formatDecimal, formatSigned, isNegative } from '@/lib/portfolio/format'
import { InfoTip } from './InfoTip'

function Metric({ label, tip, className = '', children }: { label: string; tip: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`bg-surface shadow-card rounded-2xl border border-border px-4 py-3 ${className}`}>
      <p className="text-xs font-medium text-text-muted">{label}<InfoTip about={label} text={tip} /></p>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">{children}</div>
    </div>
  )
}

/** The amount of a figure, or a dash when nothing could be measured. Never 0 for an unknown. */
function Amount({ f, cur, signed }: { f: Figure; cur: string; signed: boolean }) {
  if (f.state === 'unavailable' || f.amount === null) return <span className="text-lg font-semibold text-text-muted">—</span>
  const negative = signed && isNegative(f.amount)
  const positive = signed && !negative && !/^[+-]?0+(\.0+)?$/.test(f.amount)
  return (
    <span className={`text-xl font-bold break-words ${negative ? 'text-danger' : positive ? 'text-success' : 'text-text-primary'}`}>
      {cur} {signed ? formatSigned(f.amount) : formatDecimal(f.amount)}
    </span>
  )
}

function MiniStat({ label, f, cur }: { label: string; f: Figure; cur: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums"><Amount f={f} cur={cur} signed /></dd>
    </div>
  )
}

/**
 * Headline numbers for the tracked portfolio: value, total profit/loss and tokens held. A figure is a
 * number for the part that could be measured (the tips say so) and a dash when nothing could; an unknown
 * is never printed as 0. The sales / holding split sits behind "Breakdown".
 */
export function PortfolioHeadline({ data, trackedHeld }: {
  data: PortfolioSummaryResponse
  /** Active tokens with a recorded balance above zero. */
  trackedHeld: number
}) {
  const s = data.summary
  const cur = data.currency
  const asOf = new Date(data.asOf).toLocaleString()
  // Tokens with a record that has no exchange rate stay in `positions` (their cost is unknown, so their profit is partial).
  const base = computeFigures(s.positions)
  // The states come from the positions; the amounts are the server's own totals so there is one source of truth.
  const withAmount = (f: Figure, amount: string): Figure => (f.state === 'unavailable' || f.total === 0 ? f : { ...f, amount })
  const fig = {
    value: withAmount(base.value, s.pricedValue),
    unrealized: withAmount(base.unrealized, s.knownUnrealized),
    realized: withAmount(base.realized, s.knownRealized),
    total: withAmount(base.total, s.knownTotalPnl),
  }

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <Metric className="col-span-2 sm:col-span-1" label="Portfolio Value" tip="Quantity times the current price, for tokens that have a price. An estimate, not an amount you could sell for.">
          <Amount f={fig.value} cur={cur} signed={false} />
        </Metric>
        <Metric label="Total Profit / Loss" tip="Profit from sales plus holding profit/loss. Only the parts with a recorded cost are counted; a missing cost is never treated as zero.">
          <Amount f={fig.total} cur={cur} signed />
        </Metric>
        <Metric label="Assets Held" tip="Tokens with a balance above zero according to your records, including USDT. Tokens you hold none of, and archived tokens, are not counted. The same in PKR and USDT.">
          <span className="text-xl font-bold text-text-primary">{trackedHeld}</span>
        </Metric>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
        <details className="group">
          <summary className="cursor-pointer select-none font-medium text-primary hover:underline">Breakdown</summary>
          <dl className="mt-2 grid w-[calc(100vw-2rem)] max-w-xl grid-cols-2 gap-3 rounded-2xl border border-border bg-surface px-4 py-3">
            <MiniStat label="Profit from Sales" f={fig.realized} cur={cur} />
            <MiniStat label="Holding Profit / Loss" f={fig.unrealized} cur={cur} />
          </dl>
        </details>
        <span>
          <InfoTip about="these numbers" text={`In ${cur}, as of ${asOf}.${data.tracking ? ` Tracking since ${new Date(data.tracking.startedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}.` : ''} Based on your transactions and prices (RupChain trades use the latest platform trade price). Missing values are never counted as zero.${data.fx.usdtPkr !== null ? ` Current prices use today's RupChain rate of ${formatDecimal(data.fx.usdtPkr)} PKR per USDT; each entry keeps the rate recorded with it.` : ''} Method: FIFO. Not verified ownership, an exit price, or tax advice. Separate from your RupChain wallet balance.`} />
        </span>
      </div>

    </div>
  )
}
