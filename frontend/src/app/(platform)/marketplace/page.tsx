'use client'
import { useState, useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { marketplaceApi } from '@/lib/api'
import type { MarketplaceAd } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { Button } from '@/components/ui/Button'
import { ErrorState } from '@/components/ui/ErrorState'
import { ALL_PAYMENT_METHODS } from '@/lib/pkPaymentMethods'
import { CheckCircle2, TrendingUp, Coins, Search, X } from 'lucide-react'
import type { RecentTrade } from '@/lib/api'
import { toast } from '@/lib/toast'
import { swrGet, swrSet } from '@/lib/swrCache'
import { DEFAULT_MARKET_FILTERS, marketAdsCacheKey } from '@/lib/prefetch'
import { checkAlerts, requestAndNotify } from '@/lib/priceAlerts'
import { TickerBanner } from '@/components/shared/TickerBanner'
import { AdList } from '@/components/listings/AdList'
import { AmountFilter, MarketFilterBar, MarketHeader, MarketStat, MarketStatsRow, SelectFilter, SideTabs } from '@/components/listings/MarketControls'
import { UsdtAdCard } from '@/components/marketplace/UsdtAdCard'
import { ListingsLiveStatus } from '@/components/marketplace/ListingsLiveStatus'
import { listLive, changedAdIds, mergePolledPage, addFailure, NO_FAILURES } from '@/lib/listLive'
import { tradeTickerItem } from '@/components/shared/tickerItems'

const NETWORKS = [
  { value: 'BEP20', label: 'BNB Chain (BEP20)', short: 'BEP20' },
  { value: 'Aptos', label: 'Aptos' },
]
const PAYMENT_METHODS = ALL_PAYMENT_METHODS.map((pm) => ({ value: pm, label: pm }))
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
  const source = stats.rateSource && RATE_SOURCE_LABEL[stats.rateSource]
  return (
    <>
      <MarketStatsRow>
        <MarketStat icon={TrendingUp} value={stats.totalListings} label="active" />
        <MarketStat icon={CheckCircle2} value={stats.totalTrades} label="trades" />
        {stats.usdtRate !== null && (
          <span title={source ? `Reference rate, ${source}` : 'Reference rate'} className="font-bold text-primary">
            <MarketStat icon={Coins} label={<span>Ref. 1 USDT ≈ PKR {stats.usdtRate.toLocaleString('en-US', { maximumFractionDigits: 2 })}{source && <span className="sr-only">, {source}</span>}</span>} />
          </span>
        )}
      </MarketStatsRow>
      {/* The bank rate is the last fallback; its free source requires this link where it is shown. */}
      {stats.usdtRate !== null && stats.rateSource === 'fx_spot' && (
        <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer" className="block pt-1 text-right text-[11px] text-text-muted hover:underline">Rates By Exchange Rate API</a>
      )}
    </>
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

  // Live-update discipline: when we last got a good response, how many
  // refreshes failed in a row, whether the browser is offline, and which rows just changed.
  const [lastOkAt, setLastOkAt] = useState<number | null>(null)
  const [failures, setFailures] = useState(NO_FAILURES)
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
      setPage(p) // only once it loaded, so a failed "Load more" can be tried again
      setTotal(res.total)
      setError(null)
      setFailures(NO_FAILURES)
      setLastOkAt(Date.now())
      shownKeyRef.current = key
      if (!append) swrSet<AdsCache>(key, { ads: res.ads, total: res.total })
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load listings'
      if (append) toast.error(msg)
      else if (shownKeyRef.current === adsCacheKey(filters) && adsRef.current.length > 0) setFailures((f) => addFailure(f, Date.now())) // keep the rows we have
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
      setFailures(NO_FAILURES)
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
      if (adsRef.current.length > 0) setFailures((f) => addFailure(f, Date.now()))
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

  const live = listLive({ lastOkAt, now: now ?? 0, failures: failures.count, offline })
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

      <MarketHeader
        title="USDT Marketplace"
        createHref="/create-ad"
        searchOpen={searchOpen}
        searching={searchOpen || !!filters.seller}
        onToggleSearch={() => setSearchOpen((v) => !v)}
      />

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

      {/* Recent trades ticker */}
      <TickerBanner
        plain
        className=""
        items={recentTrades.map((t) => ({ key: t.id, node: tradeTickerItem(t, { amountFormat: 'fixed2', nameFirst: true }) }))}
      />

      <div className="my-3 flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <SideTabs side={filters.side} onChange={(side) => { setFilters((f) => ({ ...f, side })); setPage(1) }} />
        <MarketFilterBar
          active={!!(filters.network || filters.paymentMethod || filters.minAmount || filters.maxAmount || filters.seller)}
          onReset={() => { setFilters((f) => ({ ...DEFAULT_FILTERS, side: f.side })); setSellerInput(''); setSearchOpen(false) }}
          first={<SelectFilter label="Network" allLabel="All networks" value={filters.network} options={NETWORKS} onChange={(network) => { setFilters((f) => ({ ...f, network })); setPage(1) }} />}
          payment={<SelectFilter label="Payment" allLabel="All payment methods" value={filters.paymentMethod} options={PAYMENT_METHODS} onChange={(paymentMethod) => { setFilters((f) => ({ ...f, paymentMethod })); setPage(1) }} />}
          amount={<AmountFilter unit="USDT" min={filters.minAmount} max={filters.maxAmount} onApply={(minAmount, maxAmount) => { setFilters((f) => ({ ...f, minAmount, maxAmount })); setPage(1) }} />}
        />
      </div>

      {/* Shown only when offline or when refreshing keeps failing */}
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
          <Button variant="secondary" onClick={() => fetchAds(page + 1, true)}>
            Load more listings
          </Button>
        </div>
      )}

    </div>
  )
}
