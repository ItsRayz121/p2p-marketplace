'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react'
import { marketsApi, type MarketRow, type MarketsOverview, type ReferenceItem } from '@/lib/api'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { Hint } from '@/components/ui/Hint'
import { Sparkline } from '@/components/ui/Sparkline'
import { fmtMarketPkr as fmtPkr, fmtMarketUsdt as fmtUsdt } from '@/lib/marketsFmt'
import { globalChange24h, globalChangeLabel, globalChartLabel } from '@/lib/marketsGlobal'
import { activityParts, filterGroupOf, filterRows, sortRows, sourceLabel, type KindFilter, type SortDir, type SortKey } from '@/lib/marketsMeta'
import { rateFreshness } from '@/lib/rateFreshness'

// Live-updating market list. Renders the server-fetched snapshot immediately
// (so Google and first paint see real prices), then polls the same endpoint
// client-side so prices/changes/sparklines refresh without a reload — the
// backend's own 45s Redis cache is the real rate limit, this just re-reads it.
const POLL_MS = 45_000
// Global reference prices are cached for 15 min server-side, so re-reading more often than this is pointless.
const REFERENCE_POLL_MS = 5 * 60_000

const FILTERS: { key: KindFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'tokens', label: 'Tokens' },
  { key: 'gas', label: 'Gas' },
]

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'default', label: 'Default order' },
  { key: 'volume', label: 'Volume' },
  { key: 'price', label: 'Last price' },
  { key: 'change', label: '24h change' },
]

/** True when `incoming` is a valid snapshot time strictly older than `current` (never move the list backwards). */
function isOlderSnapshot(incoming: string, current: string): boolean {
  const a = Date.parse(incoming)
  const b = Date.parse(current)
  return !Number.isNaN(a) && !Number.isNaN(b) && a < b
}

/** Clock time in the viewer's own timezone. Only ever called after mount, so server and client HTML cannot disagree. */
function clockTime(ts: number | string): string | null {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return null
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function ChangeChip({ pct }: { pct: number | null | undefined }) {
  if (pct === null || pct === undefined) {
    return <span className="text-xs font-medium text-text-muted">—</span>
  }
  const up = pct > 0, down = pct < 0
  return (
    <span className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs font-semibold ${
      up ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : down ? 'bg-red-500/10 text-red-700 dark:text-red-300' : 'bg-surface-alt text-text-muted'
    }`}>
      {up ? '▲' : down ? '▼' : '—'} {Math.abs(pct).toFixed(2)}%
    </span>
  )
}

/** 24h change cell. Local RupChain change is shown exactly as before; only an externally priced row
 *  with no local change falls back to the GLOBAL 24h change, labelled as such. */
function ChangeCell({ row, reference }: { row: MarketRow; reference: ReferenceItem | null }) {
  const global = globalChange24h(row, reference)
  if (global === null || reference?.status !== 'ok') return <ChangeChip pct={row.changePercent24h} />
  return (
    <span className="inline-flex flex-col items-end gap-0.5" title={globalChangeLabel(reference)}>
      <ChangeChip pct={global} />
      <span className="text-[11px] text-text-secondary">Global · 24h</span>
    </span>
  )
}

const CONTROL_CLS =
  'min-h-11 sm:min-h-9 rounded-lg border border-border bg-surface px-3 text-sm text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40'

export function MarketsTable({ initial }: { initial: MarketsOverview }) {
  const [overview, setOverview] = useState<MarketsOverview>(initial)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<KindFilter>('all')
  const [sortKey, setSortKey] = useState<SortKey>('default')
  const [sortDir, setSortDir] = useState<SortDir>('desc')
  const [reference, setReference] = useState<Record<string, ReferenceItem>>({})
  // Clock-dependent text is rendered only after mount: the server renders this page once and caches it,
  // so any time formatted there would be in the server's timezone and mismatch the viewer's.
  const [now, setNow] = useState<number | null>(null)
  // When the last client re-check SUCCEEDED (distinct from the snapshot's own generation time).
  const [checkedAt, setCheckedAt] = useState<number | null>(null)
  const [pollFailed, setPollFailed] = useState(false)
  const [interacted, setInteracted] = useState(false)
  const [announce, setAnnounce] = useState('')
  const latestReq = useRef(0)
  const searchRef = useRef<HTMLInputElement>(null)

  // Global 7-day reference prices for every non-USDT row. Purely additive: if this fails the table is unchanged.
  const refSlugs = useMemo(() => overview.rows.filter((r) => r.kind !== 'usdt').map((r) => r.slug).join(','), [overview.rows])
  useEffect(() => {
    if (!refSlugs) return
    let alive = true
    const load = () => {
      marketsApi.getReference(refSlugs.split(','))
        .then((d) => { if (alive) setReference(Object.fromEntries(d.items.map((i) => [i.slug.toLowerCase(), i]))) })
        .catch(() => { /* reference data is optional */ })
    }
    load()
    const id = setInterval(load, REFERENCE_POLL_MS)
    return () => { alive = false; clearInterval(id) }
  }, [refSlugs])

  useEffect(() => {
    let alive = true
    let ctrl: AbortController | null = null
    const tick = () => {
      // Only the newest request may update state, so a slow older response cannot overwrite a newer one.
      const req = ++latestReq.current
      ctrl?.abort()
      ctrl = new AbortController()
      // The signal forces a real network request (see marketsApi.getOverview): a cache hit must never
      // count as a successful re-check, or a dead network would look fresh.
      marketsApi.getOverview({ signal: ctrl.signal })
        .then((d) => {
          if (!d || !Array.isArray(d.rows)) throw new Error('malformed overview')
          if (!alive || req !== latestReq.current) return
          setOverview((prev) => (isOlderSnapshot(d.updatedAt, prev.updatedAt) ? prev : d))
          setCheckedAt(Date.now())
          setPollFailed(false)
        })
        // Keep showing the last good snapshot, but say so. A failure never touches checkedAt or the snapshot time.
        .catch(() => { if (alive && req === latestReq.current) setPollFailed(true) })
    }
    const id = setInterval(tick, POLL_MS)
    return () => { alive = false; clearInterval(id); ctrl?.abort() }
  }, [])

  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  const counts = useMemo(() => {
    const tokens = overview.rows.filter((r) => filterGroupOf(r) === 'tokens').length
    return { all: overview.rows.length, tokens, gas: overview.rows.length - tokens }
  }, [overview.rows])

  const rows = useMemo(
    () => sortRows(filterRows(overview.rows, filter, query), sortKey, sortDir),
    [overview.rows, filter, query, sortKey, sortDir],
  )

  // One settled "x of y shown" announcement after the user pauses, never per keystroke or per poll.
  useEffect(() => {
    if (!interacted) return
    const id = setTimeout(() => setAnnounce(`Showing ${rows.length} of ${overview.rows.length} markets`), 800)
    return () => clearTimeout(id)
  }, [interacted, rows.length, overview.rows.length])

  const fresh = now !== null ? rateFreshness(overview.updatedAt, now) : null
  const snapshotClock = now !== null ? clockTime(overview.updatedAt) : null
  const checkedClock = checkedAt !== null ? clockTime(checkedAt) : null
  const warning: 'failed' | 'stale' | null = pollFailed ? 'failed' : fresh?.stale ? 'stale' : null
  const warningText = warning === 'failed'
    ? 'Couldn’t refresh. Showing the last prices we loaded, which may be out of date.'
    : warning === 'stale' ? 'These prices may be out of date.' : null
  const filtering = query.trim() !== '' || filter !== 'all'

  const touch = () => setInteracted(true)
  const clearAll = () => {
    touch()
    setQuery('')
    setFilter('all')
    searchRef.current?.focus()
  }

  return (
    <div>
      {/* Phones: search on the first line, filters and sort together on the second. */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-auto sm:min-w-[12rem] sm:max-w-xs sm:flex-1">
          <label htmlFor="markets-search" className="sr-only">Search tokens by name or symbol</label>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden />
          <input
            id="markets-search"
            ref={searchRef}
            type="search"
            value={query}
            onChange={(e) => { touch(); setQuery(e.target.value) }}
            placeholder="Search token or symbol"
            autoComplete="off"
            className={`${CONTROL_CLS} w-full pl-9 pr-11 [&::-webkit-search-cancel-button]:hidden`}
          />
          {query !== '' && (
            <button
              type="button"
              onClick={() => { touch(); setQuery(''); searchRef.current?.focus() }}
              aria-label="Clear search"
              className="absolute right-0 top-1/2 inline-flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-lg text-text-muted hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:h-9 sm:w-9"
            >
              <X size={15} aria-hidden />
            </button>
          )}
        </div>

        <div className="flex w-full min-w-0 items-center gap-1.5 sm:w-auto sm:gap-2">
        <div role="group" aria-label="Filter by type" className="flex shrink-0 gap-1 sm:gap-1.5">
          {FILTERS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => { touch(); setFilter(key) }}
              className={`min-h-11 min-w-11 whitespace-nowrap rounded-lg border px-2 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 sm:min-h-9 sm:px-3 ${
                filter === key ? 'border-primary bg-primary text-white' : 'border-border bg-surface text-text-primary hover:bg-surface-alt'
              }`}
            >
              {label} <span className={`hidden sm:inline ${filter === key ? 'text-white/90' : 'text-text-secondary'}`}>{counts[key]}</span>
            </button>
          ))}
        </div>

          <label htmlFor="markets-sort" className="sr-only">Sort</label>
          <select
            id="markets-sort"
            value={sortKey}
            onChange={(e) => { touch(); setSortKey(e.target.value as SortKey) }}
            className={`${CONTROL_CLS} min-w-0 flex-1 truncate px-2 sm:flex-none sm:px-3`}
          >
            {SORTS.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
          {sortKey !== 'default' && (
            <button
              type="button"
              onClick={() => { touch(); setSortDir((d) => (d === 'desc' ? 'asc' : 'desc')) }}
              aria-label={`Order: ${sortDir === 'desc' ? 'highest' : 'lowest'} first. Activate to reverse.`}
              title={sortDir === 'desc' ? 'High first' : 'Low first'}
              className={`${CONTROL_CLS} inline-flex shrink-0 items-center gap-1 px-2.5 text-xs font-medium sm:px-3`}
            >
              {sortDir === 'desc' ? <ArrowDown size={14} aria-hidden /> : <ArrowUp size={14} aria-hidden />}
              <span className="hidden sm:inline">{sortDir === 'desc' ? 'High first' : 'Low first'}</span>
            </button>
          )}
          {/* When the prices were taken. Turns into a warning sign when they are old or a refresh failed. */}
          {now !== null && (
            <Hint kind={warning ? 'issue' : 'help'} label={warning ? 'Prices may be out of date' : 'When these prices were updated'}>
              <p>
                {fresh && snapshotClock ? (
                  <>
                    Price snapshot <time dateTime={overview.updatedAt}>{snapshotClock}</time> ({fresh.ago})
                    {checkedClock && <> · last checked {checkedClock}</>}
                  </>
                ) : (
                  'Snapshot time unavailable'
                )}
              </p>
              {warningText && <p className="font-medium text-amber-700 dark:text-amber-300">{warningText}</p>}
            </Hint>
          )}
        </div>
      </div>

      {/* Screen readers still hear when the prices go stale; on screen it is the icon above. */}
      <div role="status" className="sr-only">{warningText}</div>
      <p role="status" className="sr-only">{announce}</p>

      {/* Column headers — desktop only, cards carry their own labels on mobile */}
      <div className="hidden md:grid grid-cols-[1.6fr_1fr_0.9fr_0.9fr_1fr] gap-3 px-4 py-2 text-[11px] font-semibold text-text-muted">
        <span>Token</span>
        <span className="text-right">Last price</span>
        <span className="text-right">24h change</span>
        <span className="text-right">Buy / Sell avg</span>
        <span className="text-right">Trend</span>
      </div>

      <div className="space-y-2">
        {rows.map((row) => <MarketRowCard key={row.slug} row={row} reference={reference[row.slug.toLowerCase()] ?? null} now={now} />)}
        {rows.length === 0 && (
          <div className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-text-muted">
            {overview.rows.length === 0 ? (
              'No markets are available right now.'
            ) : (
              <>
                <p>
                  No {filter === 'gas' ? 'gas tokens' : filter === 'tokens' ? 'tokens' : 'markets'}
                  {query.trim() !== '' && <> match “{query.trim()}”</>}
                  {query.trim() === '' && ' to show'}.
                </p>
                {filtering && (
                  <button
                    type="button"
                    onClick={clearAll}
                    className="mt-3 inline-flex min-h-11 items-center rounded-lg border border-border bg-surface px-4 text-sm font-medium text-text-primary hover:bg-surface-alt focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                  >
                    Clear search and filters
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/** Trend cell: RupChain's own trade trend if it has one, otherwise the global 7-day reference — each clearly labelled. */
function TrendCell({ row, reference, size }: { row: MarketRow; reference: ReferenceItem | null; size: string }) {
  if (row.sparkline.length >= 2) {
    return (
      <span className="flex flex-col items-end gap-0.5">
        <Sparkline points={row.sparkline} className={size} />
        <span className="text-[11px] text-text-secondary">RupChain trades</span>
      </span>
    )
  }
  if (reference?.status === 'ok') {
    const pct = reference.change7dPct
    const label = globalChartLabel(reference)
    return (
      <span className="flex flex-col items-end gap-0.5" title={label}>
        {/* Draws the provider's real 7-day series; minSpanPct keeps a near-flat series from looking dramatic. */}
        <Sparkline points={reference.points} className={size} minSpanPct={0.005} />
        <span className="text-[11px] text-text-secondary" aria-label={label}>
          Global · 7D{pct !== null && <span className={pct > 0 ? ' text-emerald-700 dark:text-emerald-400' : pct < 0 ? ' text-red-700 dark:text-red-400' : ''}> {pct > 0 ? '▲ +' : pct < 0 ? '▼ −' : ''}{Math.abs(pct).toFixed(1)}%</span>}
        </span>
      </span>
    )
  }
  return <span className="text-xs text-text-muted" title={reference?.status === 'unsupported' || reference?.status === 'unavailable' ? 'Market data unavailable' : undefined}>—</span>
}

function MarketRowCard({ row, reference, now }: { row: MarketRow; reference: ReferenceItem | null; now: number | null }) {
  // Relative times need the clock, which only exists after mount (see MarketsTable).
  const activity = now !== null ? activityParts(row, now) : []
  const hasTrend = row.sparkline.length >= 2 || reference?.status === 'ok'
  return (
    <Link
      href={`/markets/${row.slug}`}
      className="block rounded-xl border border-border bg-surface px-4 py-3 transition-colors hover:border-primary/40 hover:bg-primary/5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 md:grid md:grid-cols-[1.6fr_1fr_0.9fr_0.9fr_1fr] md:items-center md:gap-3"
    >
      {/* Token identity (+ 24h change top-right on mobile; md:contents keeps the desktop grid cells intact) */}
      <div className="flex items-start justify-between gap-3 md:contents">
        <div className="flex min-w-0 items-center gap-2.5">
          <EntityLogo type="token" slug={row.symbol} logoUrl={row.logoUrl} size="lg" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-text-primary">{row.symbol}</span>
              {row.lowData && (
                <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">Low data</span>
              )}
            </div>
            <p className="truncate text-xs text-text-muted">{row.name}</p>
          </div>
        </div>
        <div className="shrink-0 md:hidden"><ChangeCell row={row} reference={reference} /></div>
      </div>

      {/* Mobile: price on the left; labelled buy/sell averages aligned on the right */}
      <div className="mt-2.5 flex items-end justify-between gap-3 md:hidden">
        <div>
          <div className="font-bold text-text-primary tabular-nums">${fmtUsdt(row.lastPriceUsdt)}</div>
          <div className="text-xs text-text-muted tabular-nums">PKR {fmtPkr(row.lastPricePkr)}</div>
        </div>
        {(row.buyPricePkr !== null || row.sellPricePkr !== null) && (
          <dl className="grid grid-cols-[auto_auto] gap-x-2 text-xs tabular-nums">
            <dt className="text-text-secondary">Buy avg</dt>
            <dd className="text-right text-emerald-700 dark:text-emerald-400">PKR {row.buyPricePkr !== null ? fmtPkr(row.buyPricePkr) : '—'}</dd>
            <dt className="text-text-secondary">Sell avg</dt>
            <dd className="text-right text-blue-700 dark:text-blue-400">PKR {row.sellPricePkr !== null ? fmtPkr(row.sellPricePkr) : '—'}</dd>
          </dl>
        )}
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-3 text-[11px] text-text-secondary md:hidden">
        <span>Price: {sourceLabel(row.dataSource)}</span>
        {hasTrend && <TrendCell row={row} reference={reference} size="h-6 w-16" />}
      </div>
      {activity.length > 0 && (
        <p className="mt-1 text-[11px] text-text-secondary md:hidden">{activity.join(' · ')}</p>
      )}

      {/* Desktop columns */}
      <span className="hidden md:block text-right tabular-nums">
        <span className="block font-bold text-text-primary">${fmtUsdt(row.lastPriceUsdt)}</span>
        <span className="block text-xs text-text-muted">PKR {fmtPkr(row.lastPricePkr)}</span>
      </span>
      <span className="hidden md:flex justify-end"><ChangeCell row={row} reference={reference} /></span>
      <span className="hidden md:block text-right text-xs text-text-muted tabular-nums">
        <span className="text-emerald-700 dark:text-emerald-400">{row.buyPricePkr !== null ? fmtPkr(row.buyPricePkr) : '—'}</span>
        {' / '}
        <span className="text-blue-600 dark:text-blue-400">{row.sellPricePkr !== null ? fmtPkr(row.sellPricePkr) : '—'}</span>
      </span>
      <span className="hidden md:flex justify-end">
        <TrendCell row={row} reference={reference} size="h-7 w-24" />
      </span>
    </Link>
  )
}
