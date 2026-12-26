'use client'
import { useState, useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { marketplaceApi } from '@/lib/api'
import type { MarketplaceAd } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { Button } from '@/components/ui/Button'
import { ErrorState } from '@/components/ui/ErrorState'
import { ALL_PAYMENT_METHODS } from '@/lib/pkPaymentMethods'
import { ArrowDownLeft, ArrowUpRight, ChevronDown, CheckCircle2, TrendingUp, Coins, History, Search, X, Plus } from 'lucide-react'
import type { RecentTrade } from '@/lib/api'
import { toast } from '@/lib/toast'
import { swrGet, swrSet } from '@/lib/swrCache'
import { DEFAULT_MARKET_FILTERS, marketAdsCacheKey } from '@/lib/prefetch'
import { checkAlerts, requestAndNotify } from '@/lib/priceAlerts'
import { TickerBanner } from '@/components/shared/TickerBanner'
import { AdList } from '@/components/listings/AdList'
import { AdLayoutSwitch } from '@/components/listings/AdLayoutSwitch'
import { UsdtAdCard } from '@/components/marketplace/UsdtAdCard'
import { ListingsLiveStatus } from '@/components/marketplace/ListingsLiveStatus'
import { listLive, changedAdIds, mergePolledPage } from '@/lib/listLive'
import { tradeTickerItem } from '@/components/shared/tickerItems'
import { plural } from '@/lib/fmt'

const NETWORKS = [
  { value: '', label: 'All Networks' },
  { value: 'BEP20', label: 'BNB Chain (BEP20)' },
  { value: 'Aptos', label: 'Aptos' },
]
const PAYMENT_METHODS = ALL_PAYMENT_METHODS
const PAGE_SIZE = 20

interface Filters {
  side: 'buy' | 'sell'
  network: string
  paymentMethod: string
  minAmount: string
  maxAmount: string
  seller: string
}


// ─── Marketplace Stats Strip ──────────────────────────────────────────────────

interface MarketStats {
  totalListings: number
  totalTrades: number
  usdtRate: number | null
  rateSource?: 'recent_trades' | 'active_listings' | 'last_known' | 'fx_spot' | 'none'
}

const RATE_SOURCE_LABEL: Record<NonNullable<MarketStats['rateSource']>, string> = {
  recent_trades: 'based on recent trades',
  active_listings: 'based on active listings',
  last_known: 'last listed rate',
  fx_spot: 'spot rate',
  none: '',
}

function MarketplaceStatsStrip({ stats }: { stats: MarketStats }) {
  return (
    // Mobile: 2-col grid so each stat has its icon aligned in a column (the
    // rate row spans full width with its own coin icon, lined up under the
    // active-listings icon). Desktop (sm+): single inline row with dividers.
    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 mb-4 text-xs text-text-secondary sm:flex sm:flex-wrap sm:items-center">
      <span className="flex items-center gap-1">
        <TrendingUp size={11} className="text-primary flex-shrink-0" />
        <span className="font-semibold text-text-primary">{stats.totalListings}</span> active listings
      </span>
      <span className="w-px h-3 bg-border hidden sm:block" />
      <span className="flex items-center gap-1">
        <CheckCircle2 size={11} className="text-success flex-shrink-0" />
        <span className="font-semibold text-success">{stats.totalTrades}</span> trades completed
      </span>
      {stats.usdtRate !== null && (
        <>
          <span className="w-px h-3 bg-border hidden sm:block" />
          {/* Mobile: the rate sits in the LEFT column (row 2, under "active
              listings" — icons line up), and its "based on recent trades"
              caption sits in the RIGHT column (row 2, under "trades
              completed"). Desktop (sm+): both flow inline in the single row. */}
          <span className="col-start-1 flex items-center gap-x-1 sm:col-auto">
            <Coins size={11} className="text-primary flex-shrink-0" />
            1 USDT = <span className="font-semibold text-text-primary">PKR {stats.usdtRate.toLocaleString()}</span>
          </span>
          {stats.rateSource && RATE_SOURCE_LABEL[stats.rateSource] && (
            // gap-1 + leading icon so it lines up vertically under the "trades
            // completed" check icon in the right mobile column (icons in a column).
            <span className="col-start-2 flex items-center gap-1 text-text-secondary sm:col-auto sm:ml-1">
              <History size={11} className="text-text-secondary flex-shrink-0" />
              {stats.rateSource === 'fx_spot'
                // The bank rate is the last fallback; its free source requires this link where it is shown.
                ? <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer" className="hover:underline">Rates By Exchange Rate API</a>
                : RATE_SOURCE_LABEL[stats.rateSource]}
            </span>
          )}
        </>
      )}
    </div>
  )
}

const DEFAULT_FILTERS: Filters = { ...DEFAULT_MARKET_FILTERS }

// First page of listings per filter set, so reopening the marketplace (or
// switching back to a filter already seen) paints instantly while the fetch
// below refreshes it.
interface AdsCache { ads: MarketplaceAd[]; total: number }
const adsCacheKey = (f: Filters) => marketAdsCacheKey(f)

export default function MarketplacePage() {
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS)
  const [initialAds] = useState(() => swrGet<AdsCache>(adsCacheKey(DEFAULT_FILTERS)))
  // Seller search: debounced input so we don't refetch on every keystroke.
  const [sellerInput, setSellerInput] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => (f.seller === sellerInput.trim() ? f : { ...f, seller: sellerInput.trim() }))
    }, 350)
    return () => clearTimeout(t)
  }, [sellerInput])
  const [ads, setAds] = useState<MarketplaceAd[]>(initialAds?.ads ?? [])
  const [total, setTotal] = useState(initialAds?.total ?? 0)
  const [page, setPage] = useState(1)

  // Honour ?side=buy|sell from deep links (e.g. homepage Top Offers → View Market)
  useEffect(() => {
    const side = new URLSearchParams(window.location.search).get('side')
    if (side === 'buy' || side === 'sell') {
      setFilters((f) => (f.side === side ? f : { ...f, side }))
    }
  }, [])
  const [loading, setLoading] = useState(!initialAds)
  const [error, setError] = useState<string | null>(null)
  const [recentTrades, setRecentTrades] = useState<RecentTrade[]>([])
  const [marketStats, setMarketStats] = useState<MarketStats | null>(null)

  // Live-update discipline: when we last got a good response, whether the latest
  // refresh failed, whether the browser is offline, and which rows just changed.
  const [lastOkAt, setLastOkAt] = useState<number | null>(null)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const [offline, setOffline] = useState(false)
  const [now, setNow] = useState<number | null>(null)
  const [retrying, setRetrying] = useState(false)
  const [flashIds, setFlashIds] = useState<ReadonlySet<string>>(new Set())
  const adsRef = useRef(ads)
  adsRef.current = ads
  const keyRef = useRef(adsCacheKey(filters))
  keyRef.current = adsCacheKey(filters)
  // Filter key the rows on screen belong to. Rows from another filter are never kept on a failure.
  const shownKeyRef = useRef<string | null>(initialAds ? adsCacheKey(filters) : null)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setNow(Date.now())
    setOffline(typeof navigator !== 'undefined' && navigator.onLine === false)
    const tick = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(tick)
  }, [])
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current) }, [])

  const fetchAds = useCallback(async (p = 1, append = false) => {
    try {
      const params: Record<string, string | number | undefined> = {
        type: filters.side === 'buy' ? 'sell' : 'buy',
        coin: 'USDT',
        page: p,
        limit: PAGE_SIZE,
      }
      if (filters.network) params.network = filters.network
      if (filters.paymentMethod) params.paymentMethod = filters.paymentMethod
      if (filters.minAmount) params.minAmount = filters.minAmount
      if (filters.maxAmount) params.maxAmount = filters.maxAmount
      if (filters.seller) params.seller = filters.seller

      const key = adsCacheKey(filters)
      const res = await marketplaceApi.getAds(params)
      if (key !== keyRef.current) return // filters changed while this was in flight
      setAds((prev) => (append ? [...prev, ...res.ads] : res.ads))
      if (!append) setPage(1)
      setTotal(res.total)
      setError(null)
      setRefreshFailed(false)
      setLastOkAt(Date.now())
      shownKeyRef.current = key
      if (!append) swrSet<AdsCache>(key, { ads: res.ads, total: res.total })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load listings'
      if (append) toast.error(msg)
      else if (shownKeyRef.current === adsCacheKey(filters) && adsRef.current.length > 0) setRefreshFailed(true) // keep the rows we have
      else setError(msg)
    } finally {
      setLoading(false)
    }
  }, [filters])

  useEffect(() => {
    const hit = swrGet<AdsCache>(adsCacheKey(filters))
    setError(null)
    if (hit) {
      setAds(hit.ads)
      setTotal(hit.total)
      setLoading(false)
      shownKeyRef.current = adsCacheKey(filters)
    } else {
      setLoading(true)
    }
    setPage(1)
    fetchAds(1, false)
  }, [fetchAds, filters])

  const pollFn = useCallback(async () => {
    try {
      const params: Record<string, string | number | undefined> = {
        type: filters.side === 'buy' ? 'sell' : 'buy',
        coin: 'USDT',
        page: 1,
        limit: PAGE_SIZE,
      }
      if (filters.network) params.network = filters.network
      if (filters.paymentMethod) params.paymentMethod = filters.paymentMethod
      if (filters.minAmount) params.minAmount = filters.minAmount
      if (filters.maxAmount) params.maxAmount = filters.maxAmount
      if (filters.seller) params.seller = filters.seller
      const key = adsCacheKey(filters)
      const res = await marketplaceApi.getAds(params)
      if (key !== keyRef.current) return // filters changed while this poll was in flight
      const changed = changedAdIds(adsRef.current, res.ads)
      setAds((prev) => mergePolledPage(prev, res.ads, PAGE_SIZE))
      setTotal(res.total)
      setError(null)
      setRefreshFailed(false)
      setLastOkAt(Date.now())
      shownKeyRef.current = key
      if (changed.size > 0) {
        // Brief, muted highlight on rows whose price or amount really changed.
        setFlashIds(changed)
        if (flashTimer.current) clearTimeout(flashTimer.current)
        flashTimer.current = setTimeout(() => setFlashIds(new Set()), 700)
      }
    } catch {
      // No toast per failed poll: the persistent status banner covers it without spamming.
      if (adsRef.current.length > 0) setRefreshFailed(true)
    }
  }, [filters])

  usePolling(pollFn, 30_000, !loading)

  useEffect(() => {
    // Refresh through the poll path, which keeps rows added by "Load more". Replacing the list
    // with page 1 here would leave the page counter ahead of the rows and skip results.
    const onFocus = () => { void pollFn() }
    const onOffline = () => setOffline(true)
    const onOnline = () => { setOffline(false); void pollFn() }
    window.addEventListener('focus', onFocus)
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [pollFn])

  const live = listLive({ lastOkAt, now: now ?? 0, failed: refreshFailed, offline })
  const retryNow = useCallback(async () => {
    setRetrying(true)
    try { await pollFn() } finally { setRetrying(false) }
  }, [pollFn])

  // Fetch recent trades and market stats once on mount, then poll every 60s
  const fetchMeta = useCallback(async () => {
    try {
      const [tradesRes, statsRes, rateRes] = await Promise.allSettled([
        marketplaceApi.getRecentTrades(),
        marketplaceApi.getStats(),
        marketplaceApi.getUsdtReferenceRate(),
      ])
      if (tradesRes.status === 'fulfilled') setRecentTrades(tradesRes.value)
      if (statsRes.status === 'fulfilled') {
        const s = statsRes.value as { totalTrades: number; todayTrades?: number }
        const rate = rateRes.status === 'fulfilled' ? rateRes.value.rate : null
        const rateSource = rateRes.status === 'fulfilled' ? rateRes.value.source : undefined
        setMarketStats({
          totalListings: total,
          totalTrades: s.totalTrades ?? 0,
          usdtRate: rate,
          ...(rateSource ? { rateSource } : {}),
        })
        if (rate) {
          // Check price alerts and fire notifications for any that triggered
          const triggered = checkAlerts('USDT', rate)
          for (const a of triggered) {
            const msg = `USDT is now PKR ${rate.toLocaleString()} — your ${a.direction} PKR ${a.targetPkr.toLocaleString()} alert triggered.`
            await requestAndNotify('RupChain Price Alert', msg)
            toast.success(`Price alert: USDT ${a.direction === 'above' ? '↑' : '↓'} PKR ${a.targetPkr.toLocaleString()}`, msg)
          }
        }
      }
    } catch { /* stats are non-critical — suppress */ }
  }, [total])

  usePolling(fetchMeta, 60_000, true)

  const hasMore = ads.length < total

  return (
    <div className="max-w-5xl mx-auto px-4 pt-4 pb-8">

      {/* Page header — title on top, full-width Create Listing below on mobile
          (mirrors the CTM market header). Price alerts moved to Settings →
          Notifications. */}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-3">
        <h1 className="min-w-0 flex-1 text-xl sm:text-2xl font-bold text-text-primary">USDT Marketplace</h1>
        {/* Search toggle — find a trusted seller/buyer by name */}
        <button
          type="button"
          onClick={() => setSearchOpen((v) => !v)}
          aria-label="Search by seller name"
          aria-expanded={searchOpen}
          className={`w-11 h-11 sm:w-10 sm:h-10 flex-shrink-0 flex items-center justify-center rounded-lg border transition-colors ${
            searchOpen || filters.seller ? 'border-primary text-primary bg-primary/5' : 'border-border text-text-secondary hover:text-text-primary'
          }`}
        >
          <Search size={16} />
        </button>
        <Link href="/create-ad" className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-primary text-white px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-primary-hover transition-colors">
          <Plus size={16} strokeWidth={2} aria-hidden />Create listing
        </Link>
      </div>

      {/* Seller search field (revealed by the header search icon) */}
      {(searchOpen || filters.seller) && (
        <div className="relative mb-4">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary pointer-events-none" />
          <input
            autoFocus
            type="text"
            value={sellerInput}
            onChange={(e) => setSellerInput(e.target.value)}
            placeholder="Search by seller or buyer name / username…"
            className="w-full border border-border rounded-lg pl-9 pr-9 py-2.5 text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
          {sellerInput && (
            <button
              type="button"
              onClick={() => { setSellerInput(''); setSearchOpen(false) }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-secondary hover:text-text-primary"
            >
              <X size={15} />
            </button>
          )}
        </div>
      )}

      {/* Stats strip */}
      {marketStats && <MarketplaceStatsStrip stats={{ ...marketStats, totalListings: total }} />}

      {/* Spacing before the ticker. (The USDT price chart was removed — the
          Market page already shows prices in more detail.) */}
      <div className="mt-4" />

      {/* Recent trades ticker */}
      <TickerBanner
        items={recentTrades.map((t) => ({ key: t.id, node: tradeTickerItem(t, { amountFormat: 'fixed2' }) }))}
      />

      {/* Filters — 2-col grid on phones (no ragged wrap), flex row on sm+ */}
      <div className="relative grid grid-cols-2 gap-2 mb-6 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
        {/* Side toggle */}
        <div className="col-span-2 flex bg-surface border border-border rounded-lg overflow-hidden sm:flex-shrink-0">
          {(['buy', 'sell'] as const).map((s) => (
            <button
              key={s}
              onClick={() => { setFilters((f) => ({ ...f, side: s })); setPage(1) }}
              aria-pressed={filters.side === s}
              className={`flex-1 sm:flex-none px-4 py-2 min-h-11 sm:min-h-0 text-sm font-medium transition-colors inline-flex items-center justify-center gap-1.5 ${
                filters.side === s
                  ? (s === 'buy' ? 'bg-green-700 text-white' : 'bg-red-700 text-white')
                  : 'text-text-secondary hover:bg-surface'
              }`}
            >
              {s === 'buy' ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
              {s === 'buy' ? 'Buy USDT' : 'Sell USDT'}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-auto">
          <select
            aria-label="Network"
            value={filters.network}
            onChange={(e) => { setFilters((f) => ({ ...f, network: e.target.value })); setPage(1) }}
            className="w-full sm:w-auto appearance-none border border-border rounded-lg pl-3 pr-8 py-2 min-h-11 sm:min-h-0 text-sm bg-surface focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-text-primary cursor-pointer"
          >
            {NETWORKS.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
          </select>
          <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-secondary pointer-events-none" />
        </div>

        <div className="relative w-full sm:w-auto">
          <select
            aria-label="Payment method"
            value={filters.paymentMethod}
            onChange={(e) => { setFilters((f) => ({ ...f, paymentMethod: e.target.value })); setPage(1) }}
            className="w-full sm:w-auto appearance-none border border-border rounded-lg pl-3 pr-8 py-2 min-h-11 sm:min-h-0 text-sm bg-surface focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-text-primary cursor-pointer"
          >
            <option value="">All payment methods</option>
            {PAYMENT_METHODS.map((pm) => <option key={pm} value={pm}>{pm}</option>)}
          </select>
          <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-secondary pointer-events-none" />
        </div>

        <input
          type="number"
          aria-label="Minimum order amount in USDT" placeholder="Min USDT"
          value={filters.minAmount}
          onChange={(e) => setFilters((f) => ({ ...f, minAmount: e.target.value }))}
          className="w-full sm:w-28 px-3 py-2 min-h-11 sm:min-h-0 text-sm border border-border rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-text-primary"
        />
        <input
          type="number"
          aria-label="Maximum order amount in USDT" placeholder="Max USDT"
          value={filters.maxAmount}
          onChange={(e) => setFilters((f) => ({ ...f, maxAmount: e.target.value }))}
          className="w-full sm:w-28 px-3 py-2 min-h-11 sm:min-h-0 text-sm border border-border rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-text-primary"
        />

        <button
          onClick={() => { setFilters({ side: 'buy', network: '', paymentMethod: '', minAmount: '', maxAmount: '', seller: '' }); setSellerInput(''); setSearchOpen(false) }}
          className="sm:w-auto border border-border rounded-lg px-3 py-2 min-h-11 sm:min-h-0 text-sm bg-surface hover:bg-surface-alt text-text-secondary hover:text-text-primary transition-colors"
        >
          Clear
        </button>
        <AdLayoutSwitch />
      </div>

      {/* Freshness / offline / failed-refresh banner (silent when everything is healthy) */}
      {now !== null && !loading && ads.length > 0 && !error && (
        <ListingsLiveStatus live={live} onRetry={retryNow} retrying={retrying} />
      )}

      {/* Listing cards */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="bg-surface shadow-card border border-border rounded-xl h-24 animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <ErrorState title={error} onRetry={() => fetchAds(1, false)} />
      ) : ads.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-text-secondary text-sm">
            {filters.side === 'buy' ? 'No sellers found. Try adjusting your filters or check back soon.' : 'No buyers found. You can create a sell listing so buyers find you.'}
          </p>
          {filters.side === 'sell' && (
            <Link href="/create-ad" className="mt-4 inline-block bg-primary text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors">
              Create a Listing
            </Link>
          )}
        </div>
      ) : (
        <AdList legacyClassName="space-y-3">
          {ads.map((ad) => <UsdtAdCard key={ad.id} ad={ad} flash={flashIds.has(ad.id)} />)}
        </AdList>
      )}

      {/* Load more */}
      {hasMore && !loading && (
        <div className="flex justify-center mt-8">
          <Button variant="secondary" onClick={() => { const next = page + 1; setPage(next); fetchAds(next, true) }}>
            Load more listings
          </Button>
        </div>
      )}
      {!hasMore && ads.length > 0 && (
        <p className="text-center text-xs text-text-secondary mt-8">All {total} {plural(total, 'listing')} loaded.</p>
      )}

    </div>
  )
}
