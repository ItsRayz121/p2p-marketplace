'use client'

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeftRight, Coins, Fuel, RefreshCw } from 'lucide-react'
import { Hint } from '@/components/ui/Hint'
import { api } from '@/lib/api'
import { rateFreshness } from '@/lib/rateFreshness'

/** True when the rate snapshot on screen is old enough that it may no longer match live listings. */
const StaleContext = createContext(false)

// ─── Types (mirror backend MarketRatesSummary) ──────────────────────────────────

interface MarketRateUsdt {
  buyRatePkr: number | null
  sellRatePkr: number | null
  buyListingCount: number
  sellListingCount: number
}

interface MarketRateToken {
  symbol: string
  name: string
  slug: string
  buyRateUsdt: number | null
  sellRateUsdt: number | null
  buyPricePkr: number | null
  sellPricePkr: number | null
  buyListingCount: number
  sellListingCount: number
}

interface MarketRatesSummary {
  usdt: MarketRateUsdt
  communityTokens: MarketRateToken[]
  gasFees: MarketRateToken[]
  updatedAt: string
}

type TabKey = 'usdt' | 'ctm' | 'gas'

// ─── Formatting helpers ──────────────────────────────────────────────────────────

/** PKR with thousands separators, up to 2 decimals. */
function fmtPkr(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

/** USDT with sensible decimals — more precision for sub-dollar values. */
function fmtUsdt(n: number): string {
  const max = n !== 0 && Math.abs(n) < 1 ? 6 : 2
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: max })
}

/** Token / gas amount with up to 6 decimals, trailing zeros trimmed. */
function fmtToken(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: 6 })
}

function parseAmount(v: string): number | null {
  if (v.trim() === '') return null
  const n = parseFloat(v)
  return isNaN(n) || n < 0 ? null : n
}

// ─── Shared UI primitives ────────────────────────────────────────────────────────

const INPUT_CLS =
  'w-full min-h-11 sm:min-h-0 px-3 py-2.5 bg-white/10 border border-white/10 rounded-lg text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-teal/50'

const SELECT_CLS =
  'w-full min-h-11 sm:min-h-0 px-3 py-2.5 bg-white/10 border border-white/10 rounded-lg text-sm text-white focus:outline-none focus:ring-2 focus:ring-brand-teal/50 appearance-none cursor-pointer'

const HINT_CLS = 'text-slate-400 hover:text-white'

/**
 * One row of the calculator on the same three-column grid as the tabs above it: a label box under the
 * first tab, then the choices sharing the other two columns equally.
 */
function ChoiceRow({
  label,
  htmlFor,
  groupLabel = label,
  units,
  value,
  onChange,
  renderLabel,
}: {
  label: string
  /** Ties the label box to an input when the row also names a field. */
  htmlFor?: string
  /** Accessible name for the button group (read by screen readers). */
  groupLabel?: string
  units: string[]
  value: string
  onChange: (u: string) => void
  /** Optional display label per unit — lets the GAS unit render as the token symbol (TRX, ETH…). */
  renderLabel?: (u: string) => string
}) {
  const box = 'flex min-h-11 items-center rounded-lg border border-white/10 bg-white/5 px-3 text-xs font-medium text-slate-300 sm:min-h-10'
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {htmlFor ? <label htmlFor={htmlFor} className={box}>{label}</label> : <span className={box}>{label}</span>}
      <div role="group" aria-label={groupLabel} className={`col-span-2 grid gap-1.5 ${units.length === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {units.map((u) => (
          <button
            key={u}
            type="button"
            onClick={() => onChange(u)}
            aria-pressed={value === u}
            className={`min-h-11 min-w-0 truncate rounded-lg border px-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal/70 sm:min-h-10 ${
              value === u ? 'border-brand-teal bg-brand-teal text-brand-navy' : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            {renderLabel ? renderLabel(u) : u}
          </button>
        ))}
      </div>
    </div>
  )
}

/**
 * The estimate box. It is NOT a live region itself: that would announce every
 * keystroke ("1", "12", "123"…). Instead a visually hidden status line repeats
 * the result once the user pauses typing, so screen readers hear one settled value.
 */
function AnnouncedOutput({ className, children }: { className: string; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [announce, setAnnounce] = useState('')
  useEffect(() => {
    const id = setTimeout(() => {
      const text = Array.from(box.current?.children ?? [])
        .map((row) => Array.from(row.children).map((c) => c.textContent).join(' '))
        .join('. ')
      // Stay silent until there is an actual number to report.
      setAnnounce((prev) => (/\d/.test(text) ? text : prev === '' ? prev : ''))
    }, 800)
    return () => clearTimeout(id)
  })
  return (
    <>
      <div ref={box} className={className}>
        {children}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {announce}
      </p>
    </>
  )
}

function OutputRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-slate-400">{label}</span>
      <span className="text-sm font-semibold text-white tabular-nums">{value}</span>
    </div>
  )
}

function EmptyRate() {
  return (
    <div className="rounded-lg border border-white/10 bg-white/5 px-4 py-6 text-center">
      <p className="text-sm text-slate-300">No active market rate available yet.</p>
      <p className="mt-1 text-xs text-slate-400">Check back once traders post listings.</p>
    </div>
  )
}

// ─── USDT Marketplace calculator ──────────────────────────────────────────────────

function UsdtCalculator({ usdt }: { usdt: MarketRateUsdt }) {
  const [amount, setAmount] = useState('')
  const [from, setFrom] = useState<'USDT' | 'PKR'>('USDT')
  // Buy = you're buying USDT (paying PKR); Sell = you're selling USDT (receiving
  // PKR). These carry a real spread, so the rate must match the chosen side.
  // `usdt.sellRatePkr` comes from ads where the MAKER sells USDT — i.e. exactly
  // the ads a USDT BUYER trades against on the marketplace's "Buy USDT" tab
  // (and vice versa for `buyRatePkr` / "Sell USDT") — see marketplace.service.ts.
  const [side, setSide] = useState<'Buy' | 'Sell'>('Buy')
  const inputId = useId()

  const rate = side === 'Buy' ? usdt.sellRatePkr : usdt.buyRatePkr // PKR per USDT
  const listingCount = side === 'Buy' ? usdt.sellListingCount : usdt.buyListingCount
  // `rate` already reflects getUsdtSideRates' own fallback (same-side median →
  // other-side median → FX spot), so it can be a valid, usable number even when
  // this side's OWN listing count is 0 — don't re-gate on listingCount here or
  // the fallback becomes unreachable and the calculator hides itself needlessly.
  const hasRate = rate !== null && rate > 0

  const out = useMemo(() => {
    if (!hasRate || rate === null) return null
    const n = parseAmount(amount)
    if (n === null) return null
    return from === 'USDT'
      ? { usdt: n, pkr: n * rate }
      : { usdt: n / rate, pkr: n }
  }, [amount, from, rate, hasRate])

  return (
    <div className="space-y-3">
      <ChoiceRow label="I want to" units={['Buy', 'Sell']} value={side} onChange={(u) => setSide(u as 'Buy' | 'Sell')} />

      {!hasRate ? (
        <EmptyRate />
      ) : (
        <>
          <div className="space-y-3">
            <ChoiceRow label="You enter" htmlFor={inputId} groupLabel="Amount unit" units={['USDT', 'PKR']} value={from} onChange={(u) => setFrom(u as 'USDT' | 'PKR')} />
            <input
              id={inputId}
              type="number"
              inputMode="decimal"
              min="0"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder={from === 'USDT' ? 'e.g. 100' : 'e.g. 50,000'}
              className={INPUT_CLS}
            />
          </div>

          <AnnouncedOutput className="rounded-lg border border-white/10 bg-white/5 p-3 space-y-2">
            <OutputRow
              label={from === 'USDT' ? 'Estimated PKR' : 'Estimated USDT'}
              value={
                out
                  ? from === 'USDT'
                    ? `PKR ${fmtPkr(out.pkr)}`
                    : `${fmtUsdt(out.usdt)} USDT`
                  : '—'
              }
            />
          </AnnouncedOutput>

          <RateFooter
            lines={[`1 USDT ≈ PKR ${fmtPkr(rate as number)} (${side.toLowerCase()})`]}
            depth={listingCount > 0
              ? `Based on latest ${listingCount} active ${side.toLowerCase()} listing${listingCount === 1 ? '' : 's'}`
              : 'Based on the platform’s nearest available rate (no direct listings right now)'}
            note="Final trade rate may vary by listing."
          />
        </>
      )}
    </div>
  )
}

// ─── Community Tokens calculator ──────────────────────────────────────────────────

function CtmCalculator({ tokens }: { tokens: MarketRateToken[] }) {
  const [symbol, setSymbol] = useState(tokens[0]?.symbol ?? '')
  const [amount, setAmount] = useState('')
  // Buy Tokens / Sell Tokens — mirrors the CTM marketplace tabs. A token's buy
  // and sell listings carry a real spread, so the estimate must match the
  // chosen side. `sellRateUsdt`/`sellPricePkr` come from listings where the
  // MAKER sells the token — exactly what the "Buy Tokens" tab shows a taker
  // (and vice versa for `buyRateUsdt`/`buyPricePkr` / "Sell Tokens").
  const [side, setSide] = useState<'Buy Tokens' | 'Sell Tokens'>('Buy Tokens')
  const selectId = useId()
  const inputId = useId()

  const token = tokens.find((t) => t.symbol === symbol) ?? tokens[0]
  const rateUsdt = token ? (side === 'Buy Tokens' ? token.sellRateUsdt : token.buyRateUsdt) : null
  const pricePkr = token ? (side === 'Buy Tokens' ? token.sellPricePkr : token.buyPricePkr) : null
  const listingCount = token ? (side === 'Buy Tokens' ? token.sellListingCount : token.buyListingCount) : 0

  const out = useMemo(() => {
    if (!token) return null
    const n = parseAmount(amount)
    if (n === null) return null
    return {
      usdt: rateUsdt !== null ? n * rateUsdt : null,
      pkr: pricePkr !== null ? n * pricePkr : null,
    }
  }, [amount, token, rateUsdt, pricePkr])

  if (tokens.length === 0 || !token) return <EmptyRate />

  return (
    <div className="space-y-3">
      <ChoiceRow
        label="I want to"
        units={['Buy Tokens', 'Sell Tokens']}
        value={side}
        onChange={(u) => setSide(u as 'Buy Tokens' | 'Sell Tokens')}
        renderLabel={(u) => u.split(' ')[0]!}
      />

      <div>
        <label htmlFor={selectId} className="mb-1.5 block text-xs font-medium text-slate-400">Community token</label>
        <select id={selectId} value={symbol} onChange={(e) => setSymbol(e.target.value)} className={SELECT_CLS}>
          {tokens.map((t) => (
            <option key={t.symbol} value={t.symbol} className="bg-slate-900">
              {t.symbol} — {t.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-slate-400">Amount ({token.symbol})</label>
        <input
          id={inputId}
          type="number"
          inputMode="decimal"
          min="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder={`e.g. 55 ${token.symbol}`}
          className={INPUT_CLS}
        />
      </div>

      <AnnouncedOutput className="rounded-lg border border-white/10 bg-white/5 p-3 space-y-2">
        <OutputRow
          label="Estimated USDT"
          value={out && out.usdt !== null ? `${fmtUsdt(out.usdt)} USDT` : '—'}
        />
        <OutputRow
          label="Estimated PKR"
          value={out && out.pkr !== null ? `PKR ${fmtPkr(out.pkr)}` : '—'}
        />
      </AnnouncedOutput>

      <RateFooter
        lines={[
          rateUsdt !== null ? `1 ${token.symbol} ≈ ${fmtUsdt(rateUsdt)} USDT` : null,
          pricePkr !== null ? `1 ${token.symbol} ≈ PKR ${fmtPkr(pricePkr)}` : null,
        ]}
        depth={`Based on latest ${listingCount} active listing${listingCount === 1 ? '' : 's'}`}
        note="Final trade rate may vary by listing."
      />
    </div>
  )
}

// ─── Crypto Gas Fees calculator ────────────────────────────────────────────────────

function GasCalculator({ options }: { options: MarketRateToken[] }) {
  const [symbol, setSymbol] = useState(options[0]?.symbol ?? '')
  const [amount, setAmount] = useState('')
  const [unit, setUnit] = useState<'GAS' | 'USDT' | 'PKR'>('GAS')
  const selectId = useId()
  const inputId = useId()

  const opt = options.find((o) => o.symbol === symbol) ?? options[0]
  // Gas is always a purchase (platform-run service, one direction only), so it
  // only ever populates the buy-side fields (see marketplace.service.ts).
  const usdtRate = opt?.buyRateUsdt ?? null // USDT per gas token
  const pkrRate = opt?.buyPricePkr ?? null // PKR per gas token

  const out = useMemo(() => {
    if (!opt || usdtRate === null || usdtRate <= 0) return null
    const n = parseAmount(amount)
    if (n === null) return null
    let gas: number
    if (unit === 'GAS') gas = n
    else if (unit === 'USDT') gas = n / usdtRate
    else {
      if (pkrRate === null || pkrRate <= 0) return null
      gas = n / pkrRate
    }
    return {
      gas,
      usdt: gas * usdtRate,
      pkr: pkrRate !== null ? gas * pkrRate : null,
    }
  }, [amount, unit, opt, usdtRate, pkrRate])

  if (options.length === 0 || !opt) return <EmptyRate />

  // Units offered: PKR only when a PKR rate is available.
  const units = pkrRate !== null ? ['GAS', 'USDT', 'PKR'] : ['GAS', 'USDT']

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={selectId} className="mb-1.5 block text-xs font-medium text-slate-400">Gas option</label>
        <select id={selectId} value={symbol} onChange={(e) => setSymbol(e.target.value)} className={SELECT_CLS}>
          {options.map((o) => (
            <option key={o.symbol} value={o.symbol} className="bg-slate-900">
              {o.name} ({o.symbol})
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-3">
        <ChoiceRow
          label="You enter"
          htmlFor={inputId}
          groupLabel="Amount unit"
          units={units}
          value={unit}
          onChange={(u) => setUnit(u as 'GAS' | 'USDT' | 'PKR')}
          // Show the actual gas-token symbol (TRX, ETH…) instead of the generic
          // "GAS" so the row reads e.g. "TRX · USDT · PKR".
          renderLabel={(u) => (u === 'GAS' ? opt.symbol : u)}
        />
        <input
          id={inputId}
          type="number"
          inputMode="decimal"
          min="0"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder={unit === 'GAS' ? `e.g. 0.05 ${opt.symbol}` : unit === 'USDT' ? 'e.g. 2' : 'e.g. 500'}
          className={INPUT_CLS}
        />
      </div>

      <AnnouncedOutput className="rounded-lg border border-white/10 bg-white/5 p-3 space-y-2">
        {unit !== 'GAS' && (
          <OutputRow label={`Estimated ${opt.symbol}`} value={out ? `${fmtToken(out.gas)} ${opt.symbol}` : '—'} />
        )}
        {unit !== 'USDT' && (
          <OutputRow label="Estimated USDT" value={out ? `${fmtUsdt(out.usdt)} USDT` : '—'} />
        )}
        {unit !== 'PKR' && (
          <OutputRow label="Estimated PKR" value={out && out.pkr !== null ? `PKR ${fmtPkr(out.pkr)}` : '—'} />
        )}
      </AnnouncedOutput>

      <RateFooter
        lines={[
          usdtRate !== null ? `1 ${opt.symbol} ≈ ${fmtUsdt(usdtRate)} USDT` : null,
          pkrRate !== null ? `1 ${opt.symbol} ≈ PKR ${fmtPkr(pkrRate)}` : null,
        ]}
        depth="Live RupChain gas rate"
        note="Final cost includes a network + platform fee."
      />
    </div>
  )
}

// ─── Rate / depth footer ───────────────────────────────────────────────────────────

function RateFooter({
  lines,
  depth,
  note,
}: {
  lines: (string | null)[]
  depth: string
  note: string
}) {
  const visible = lines.filter((l): l is string => !!l)
  const stale = useContext(StaleContext)
  return (
    <div className="space-y-1 pt-1">
      {visible.map((l, i) => (
        <div key={l} className="flex items-center gap-2">
          {/* Static on purpose: a pulsing dot reads as "live", but this is a snapshot. Amber once it's old. */}
          <span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${stale ? 'bg-amber-400' : 'bg-brand-teal'}`} />
          <p className="text-xs text-slate-300">
            Avg rate: <span className="font-semibold text-white">{l}</span>
          </p>
          {i === 0 && (
            <Hint label="About this rate" className={HINT_CLS}>
              <p>{depth}{/[.)]$/.test(depth) ? '' : '.'}</p>
              <p>{note}</p>
            </Hint>
          )}
        </div>
      ))}
    </div>
  )
}

// ─── Card shell ──────────────────────────────────────────────────────────────────

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-[#102233] p-5 shadow-[0_32px_64px_-32px_rgb(0_0_0/0.7)] sm:p-6">
      {children}
    </div>
  )
}

const TABS: { key: TabKey; label: string; short: string; Icon: typeof ArrowLeftRight }[] = [
  { key: 'ctm', label: 'Community Tokens', short: 'Tokens', Icon: Coins },
  { key: 'gas', label: 'Crypto Gas Fees', short: 'Gas', Icon: Fuel },
  { key: 'usdt', label: 'USDT Marketplace', short: 'USDT', Icon: ArrowLeftRight },
]

// ─── Main component ────────────────────────────────────────────────────────────────

export function RateCalculator() {
  const [tab, setTab] = useState<TabKey>('ctm')
  const [data, setData] = useState<MarketRatesSummary | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  // A refresh keeps the current snapshot (and what the user typed) on screen
  // instead of blanking the calculator back to a skeleton.
  const [refreshing, setRefreshing] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  // Ticks so the "x min ago" label and the stale warning stay honest without refetching.
  const [now, setNow] = useState(() => Date.now())
  const alive = useRef(true)
  // Only the most recently started request may update state, so a slow older
  // response can never overwrite a newer one (rapid refresh clicks, Retry, etc.).
  const latestReq = useRef(0)

  const load = useCallback(async (background: boolean) => {
    const req = ++latestReq.current
    if (background) setRefreshing(true)
    else setStatus('loading')
    try {
      const res = await api.get<MarketRatesSummary>('/marketplace/rates/summary')
      if (!alive.current || req !== latestReq.current) return
      setData(res)
      setStatus('ready')
      setRefreshFailed(false)
      setNow(Date.now())
    } catch {
      if (!alive.current || req !== latestReq.current) return
      if (background) setRefreshFailed(true)
      else setStatus('error')
    } finally {
      if (alive.current && req === latestReq.current) setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    alive.current = true
    void load(false)
    return () => {
      alive.current = false
    }
  }, [load])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  const fresh = status === 'ready' ? rateFreshness(data?.updatedAt, now) : null
  const stale = refreshFailed || (fresh?.stale ?? false)

  return (
    <Shell>
      <div className="mb-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-1.5 text-base font-semibold text-white">
              Market rate calculator
              <Hint label="About these rates" className={HINT_CLS}>Averages across active RupChain listings.</Hint>
            </h2>
            {status === 'ready' && data && (
              <p className={`mt-1 text-[11px] ${stale ? 'text-amber-300' : 'text-slate-400'}`}>
                {fresh ? (
                  <>
                    Rates as of{' '}
                    <time dateTime={data.updatedAt}>
                      {new Date(data.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                    </time>{' '}
                    ({fresh.ago})
                  </>
                ) : (
                  'Rate time unavailable'
                )}
                {stale && ' · may be out of date'}
              </p>
            )}
          </div>
          {status === 'ready' && data && (
            <button
              type="button"
              // aria-disabled (not disabled) so keyboard focus is not dropped while the request runs.
              onClick={() => {
                if (!refreshing) void load(true)
              }}
              aria-disabled={refreshing}
              aria-busy={refreshing}
              aria-label="Refresh rates"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal/70 aria-disabled:opacity-60 sm:h-9 sm:w-9"
            >
              <RefreshCw size={14} aria-hidden className={refreshing ? 'animate-spin' : ''} />
            </button>
          )}
        </div>
        {refreshFailed && (
          <p role="alert" className="mt-1 text-[11px] text-amber-300">
            Couldn&apos;t refresh. Showing the last rates we loaded.
          </p>
        )}
      </div>

      {/* Tabs */}
      <div role="group" aria-label="Calculator type" className="mb-3 grid grid-cols-3 gap-1.5">
        {TABS.map(({ key, label, short, Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal/70 sm:min-h-0 ${
              tab === key
                ? 'bg-brand-teal text-brand-navy'
                : 'bg-white/5 text-slate-300 hover:bg-white/10 border border-white/10'
            }`}
            aria-pressed={tab === key}
          >
            <Icon size={14} aria-hidden />
            {/* The panel is ~29rem wide even on desktop, so the short label is the one that fits; the full name stays for screen readers. */}
            <span aria-hidden>{short}</span>
            <span className="sr-only">{label}</span>
          </button>
        ))}
      </div>

      {/* Body */}
      {status === 'loading' && (
        <div className="space-y-3 animate-pulse" role="status" aria-busy="true" aria-label="Loading rates">
          <div className="h-10 rounded-lg bg-white/10" />
          <div className="h-16 rounded-lg bg-white/5" />
          <div className="h-3 w-2/3 rounded bg-white/10" />
        </div>
      )}

      {status === 'error' && (
        <div role="alert" className="rounded-lg border border-white/10 bg-white/5 px-4 py-6 text-center">
          <p className="text-sm text-slate-300">Couldn&apos;t load live rates.</p>
          <button
            type="button"
            onClick={() => void load(false)}
            className="mt-3 inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal/70"
          >
            <RefreshCw size={13} aria-hidden /> Retry
          </button>
        </div>
      )}

      {status === 'ready' && data && (
        <StaleContext.Provider value={stale}>
          {tab === 'usdt' && <UsdtCalculator usdt={data.usdt} />}
          {tab === 'ctm' && <CtmCalculator tokens={data.communityTokens} />}
          {tab === 'gas' && <GasCalculator options={data.gasFees} />}
        </StaleContext.Provider>
      )}
    </Shell>
  )
}
