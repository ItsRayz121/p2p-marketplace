'use client'

import { useEffect, useRef, useState } from 'react'
import type { Currency, PerformanceResponse } from '@/lib/portfolio/types'
import { PERIOD_LABEL, resolvePeriod, type PeriodPreset } from '@/lib/portfolio/periods'
import { formatDecimal, formatSigned } from '@/lib/portfolio/format'
import { InfoTip } from './InfoTip'
import { LineChart } from './LineChart'

const PRESETS: PeriodPreset[] = ['7d', '30d', '90d', '1y', 'all', 'custom']

interface Props {
  currency: Currency
  load: (range: { currency: Currency; from?: string; to?: string }) => Promise<PerformanceResponse>
  /** Changes whenever the underlying numbers change, so the section reloads. */
  refreshKey: string
}

const isZero = (s: string) => /^-?0+(\.0+)?$/.test(s)

function Row({ label, tip, value }: { label: string; tip: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2.5">
      <dt className="text-sm text-text-muted">{label}<InfoTip about={label} text={tip} /></dt>
      <dd className="min-w-0 break-words text-right text-sm font-semibold tabular-nums text-text-primary">{value}</dd>
    </div>
  )
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** Period results and charts. Everything shown comes from the user's own entries and prices. */
export function PerformanceSection({ currency, load, refreshKey }: Props) {
  const [preset, setPreset] = useState<PeriodPreset>('all')
  const [custom, setCustom] = useState({ from: '', to: '' })
  const [data, setData] = useState<PerformanceResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const seq = useRef(0)

  const resolved = resolvePeriod(preset, new Date(), custom)
  const rangeError = 'error' in resolved ? resolved.error : null
  const fromIso = 'error' in resolved ? undefined : resolved.from?.toISOString()
  const toIso = 'error' in resolved ? undefined : resolved.to.toISOString()

  useEffect(() => {
    if (rangeError) { setLoading(false); return }
    const mine = ++seq.current
    setLoading(true)
    setError(null)
    load({ currency, from: fromIso, to: toIso })
      .then((d) => { if (mine === seq.current) setData(d) })
      .catch((e) => { if (mine === seq.current) setError(e instanceof Error ? e.message : 'Could not load results for this period.') })
      .finally(() => { if (mine === seq.current) setLoading(false) })
    // `to` is "now" for presets and changes every render, so depend on the preset/custom inputs instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset, custom.from, custom.to, currency, refreshKey])

  const cur = data?.currency ?? currency
  const p = data?.period

  // Only what is known is drawn: a chart or figure with nothing behind it is left out rather than explained.
  const pts = data?.points ?? []
  const hasChart = pts.some((q) => q.value !== null)
  const hasCost = pts.some((q) => q.costBasis !== null && !isZero(q.costBasis))
  const realizedKnown = p ? p.realizedComplete || !isZero(p.realized) : false
  const hasMoves = p ? !isZero(p.moneyIn) || !isZero(p.moneyOut) || hasCost : false
  const hasDetails = p ? hasMoves || p.gain !== null || p.returnPct !== null : false
  const nothing = Boolean(data && p) && !hasChart && !hasDetails
  if (nothing && preset === 'all' && !error) return null

  return (
    <section aria-labelledby="performance-heading" className="space-y-3">
      <h3 id="performance-heading" className="text-sm font-semibold text-text-primary">Performance</h3>

      <div role="radiogroup" aria-label="Period" className="flex flex-wrap gap-1.5">
        {PRESETS.map((id) => (
          <button
            key={id} type="button" role="radio" aria-checked={preset === id} onClick={() => setPreset(id)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border ${preset === id ? 'bg-primary text-white border-primary' : 'bg-surface text-text-secondary border-border hover:bg-surface-hover'}`}
          >
            {id === 'all' && data?.tracking ? 'Since start' : PERIOD_LABEL[id]}
          </button>
        ))}
      </div>

      {preset === 'custom' && (
        <div className="flex flex-wrap gap-3 items-end">
          <label className="text-xs text-text-secondary flex flex-col gap-1">
            From
            <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-text-primary" />
          </label>
          <label className="text-xs text-text-secondary flex flex-col gap-1">
            To
            <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="rounded-lg border border-border bg-surface px-2 py-1.5 text-sm text-text-primary" />
          </label>
        </div>
      )}

      {rangeError ? (
        <p role="alert" className="text-sm text-danger">{rangeError}</p>
      ) : error ? (
        <p role="alert" className="text-sm text-danger">{error}</p>
      ) : loading && !data ? (
        <p role="status" className="text-sm text-text-muted">Loading results…</p>
      ) : data && p ? (
        <div className="space-y-3" aria-busy={loading}>
          <p className="text-xs text-text-muted">
            {day(data.from)} to {day(data.to)}
          </p>

          {nothing && <p className="text-sm text-text-muted">Nothing recorded in this period.</p>}
          {hasChart && (
            <LineChart
              collapsible
              title="Portfolio Value Over Time"
              description="Value of what you held. A date is blank when a token you held had no price then; nothing is estimated. The latest point uses today's price."
              currency={cur}
              emptyMessage=""
              singleNote="The chart fills in as new values are recorded."
              series={[{ name: 'Marked value', marker: 'circle', className: 'stroke-primary fill-primary', points: pts.map((q) => ({ t: q.t, v: q.value })) }]}
            />
          )}

          {hasDetails && (
            <details className="group rounded-xl border border-border bg-surface">
              <summary className="cursor-pointer select-none px-4 py-3 text-sm font-medium text-text-primary">Period details</summary>
              <div className="space-y-3 px-4 pb-4">
                <dl className="divide-y divide-border">
                  {p.gain !== null && (
                    <Row
                      label={data.tracking && preset === 'all' ? 'Change since start' : 'Change'}
                      tip={`How much the value of what you hold changed, after taking out money you put in and took out. Value went from ${formatDecimal(p.valueStart ?? '0')} to ${formatDecimal(p.valueEnd ?? '0')}.`}
                      value={`${cur} ${formatSigned(p.gain)}`}
                    />
                  )}
                  {p.returnPct !== null && (
                    <Row
                      label="Return"
                      tip="An approximate return that weights money added or removed by how long it was invested (Modified Dietz). Not a time-weighted return and not tax advice."
                      value={`${p.returnPct}%`}
                    />
                  )}
                  {hasMoves && realizedKnown && (
                    <Row
                      label="Profit from sales"
                      tip="Profit or loss on units you sold in this period (FIFO). Sales whose cost is not recorded are left out."
                      value={`${cur} ${formatSigned(p.realized)}`}
                    />
                  )}
                  {hasMoves && <Row label="Bought" tip="Everything you paid for purchases in this period, including fees." value={`${cur} ${formatDecimal(p.moneyIn)}`} />}
                  {hasMoves && <Row label="Sold" tip="What you received from sales in this period, after fees." value={`${cur} ${formatDecimal(p.moneyOut)}`} />}
                </dl>
                {hasCost && (
                  <LineChart
                    title="Cost and Realized Profit Over Time"
                    description="Remaining cost of what you held, and cumulative realized profit or loss, on each sampled date."
                    currency={cur}
                    emptyMessage=""
                    series={[
                      { name: 'Remaining cost', marker: 'circle', className: 'stroke-primary fill-primary', points: pts.map((q) => ({ t: q.t, v: q.costBasis })) },
                      { name: 'Realized profit/loss', marker: 'square', dash: '6 4', className: 'stroke-text-secondary fill-text-secondary', points: pts.map((q) => ({ t: q.t, v: q.realized })) },
                    ]}
                  />
                )}
              </div>
            </details>
          )}
        </div>
      ) : null}
    </section>
  )
}
