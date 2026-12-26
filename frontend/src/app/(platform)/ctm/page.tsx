'use client'
import { useState, useCallback, useEffect } from 'react'
import Link from 'next/link'
import { ctmApi, marketplaceApi } from '@/lib/api'
import type { RecentTrade, MarketRateToken } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { ALL_PAYMENT_METHODS } from '@/lib/pkPaymentMethods'
import { CtmAdCard } from '@/components/ctm/CtmAdCard'
import type { CtmListing as Listing } from '@/components/ctm/CtmListingRow'
import { AdList } from '@/components/listings/AdList'
import { AdLayoutSwitch } from '@/components/listings/AdLayoutSwitch'
import { MerchantProfileModal } from '@/components/ctm/MerchantProfileModal'
import { MarketInsightWidget } from '@/components/ctm/MarketInsightWidget'
import { TokenSelect } from '@/components/ctm/TokenSelect'
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, ChevronDown, Search, X, TrendingUp, LayoutGrid, Sparkles, Plus } from 'lucide-react'
import { checkAlerts, requestAndNotify } from '@/lib/priceAlerts'
import { toast } from '@/lib/toast'
import { TickerBanner } from '@/components/shared/TickerBanner'
import { tradeTickerItem } from '@/components/shared/tickerItems'

const PAYMENT_METHODS = ALL_PAYMENT_METHODS
const PAGE_SIZE = 20

interface CtmToken {
  id: string
  slug: string
  name: string
  symbol: string
  logoUrl?: string
}

interface CtmStats {
  activeListings: number
  todayTrades: number
  totalTrades: number
  totalTokens: number
}

// ─── Stats Strip ─────────────────────────────────────────────────────────────

function CtmStatsStrip({ stats, total }: { stats: CtmStats; total: number }) {
  return (
    // Mobile: even 2-col grid so the four stats line up in clean rows/columns
    // (active listings ↔ trades completed, tokens listed ↔ Featured Tokens).
    // Desktop (sm+): single inline row with dividers.
    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 mb-4 text-xs text-text-muted sm:flex sm:flex-wrap sm:items-center">
      <span className="flex items-center gap-1">
        <TrendingUp size={11} className="text-primary flex-shrink-0" />
        <span className="font-semibold text-text-primary">{total}</span> active listings
      </span>
      <span className="w-px h-3 bg-border hidden sm:block" />
      <span className="flex items-center gap-1">
        <CheckCircle2 size={11} className="text-success flex-shrink-0" />
        <span className="font-semibold text-success">{stats.totalTrades}</span> trades completed
      </span>
      <span className="w-px h-3 bg-border hidden sm:block" />
      <span className="flex items-center gap-1">
        <LayoutGrid size={11} className="text-primary flex-shrink-0" />
        <span className="font-semibold text-text-primary">{stats.totalTokens}</span> tokens listed
      </span>
      <span className="w-px h-3 bg-border hidden sm:block" />
      <Link
        href="/ctm/tokens"
        className="flex items-center gap-1 text-primary hover:underline hover:text-primary/80 transition-colors cursor-pointer"
      >
        <Sparkles size={11} className="flex-shrink-0" />
        <span className="font-medium">Featured Tokens</span>
      </Link>
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function CtmHomePage() {
  // Default to 'buy' so the segmented toggle always has an active state (one of
  // the two is highlighted), mirroring the USDT Marketplace. Never resets to ''.
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [tokenId, setTokenId] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('')
  // Seller search: debounced input so we don't refetch on every keystroke.
  const [sellerInput, setSellerInput] = useState('')
  const [seller, setSeller] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setSeller(sellerInput.trim()), 350)
    return () => clearTimeout(t)
  }, [sellerInput])
  const [minAmount, setMinAmount] = useState('')
  const [maxAmount, setMaxAmount] = useState('')
  const [page, setPage] = useState(1)

  const [listings, setListings] = useState<Listing[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [recentTrades, setRecentTrades] = useState<RecentTrade[]>([])
  const [ctmStats, setCtmStats] = useState<CtmStats | null>(null)
  const [tokens, setTokens] = useState<CtmToken[]>([])
  const [rateMap, setRateMap] = useState<Record<string, MarketRateToken>>({})
  // Platform USDT rate (PKR per USDT), for each listing's USDT estimate.
  const [usdtPkr, setUsdtPkr] = useState<number | null>(null)
  const [profileUserId, setProfileUserId] = useState<string | null>(null)

  const fetchListings = useCallback(async (p = 1, append = false) => {
    try {
      const params: Record<string, string | number | undefined> = { page: p, limit: PAGE_SIZE }
      // The toggle is the VIEWER's intent but listings are stored by the MAKER's
      // side: "Buy Tokens" must show maker SELL listings (cards the viewer can
      // buy from), and "Sell Tokens" the maker BUY listings.
      if (side) params.side = side === 'buy' ? 'sell' : 'buy'
      if (tokenId) params.tokenId = tokenId
      if (paymentMethod) params.paymentMethod = paymentMethod
      if (seller) params.seller = seller
      // PKR filters map to the listing service's minPricePkr/maxPricePkr if supported;
      // the listings endpoint accepts minAmount/maxAmount as price filters
      if (minAmount) params.minAmount = minAmount
      if (maxAmount) params.maxAmount = maxAmount

      const res = await ctmApi.getListings(params)
      const data = res as { listings: Listing[]; total: number }
      setListings((prev) => append ? [...prev, ...data.listings] : data.listings)
      setTotal(data.total)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load listings')
    } finally {
      setLoading(false)
    }
  }, [side, tokenId, paymentMethod, seller, minAmount, maxAmount])

  useEffect(() => {
    setLoading(true)
    setPage(1)
    fetchListings(1, false)
  }, [fetchListings])

  const pollFn = useCallback(async () => {
    try {
      const params: Record<string, string | number | undefined> = { page: 1, limit: PAGE_SIZE }
      // Same viewer-intent → maker-side inversion as fetchListings above.
      if (side) params.side = side === 'buy' ? 'sell' : 'buy'
      if (tokenId) params.tokenId = tokenId
      if (paymentMethod) params.paymentMethod = paymentMethod
      if (seller) params.seller = seller
      if (minAmount) params.minAmount = minAmount
      if (maxAmount) params.maxAmount = maxAmount
      const res = await ctmApi.getListings(params)
      const data = res as { listings: Listing[]; total: number }
      setListings(data.listings)
      setTotal(data.total)
    } catch { /* silently fail */ }
  }, [side, tokenId, paymentMethod, seller, minAmount, maxAmount])

  usePolling(pollFn, 30_000, !loading)

  const fetchMeta = useCallback(async () => {
    try {
      const [statsRes, tradesRes, tokensRes, ratesRes] = await Promise.allSettled([
        ctmApi.getStats(),
        ctmApi.getRecentTrades(),
        ctmApi.getTokens({ limit: 50 }),
        marketplaceApi.getMarketRatesSummary(),
      ])
      if (statsRes.status === 'fulfilled') setCtmStats(statsRes.value)
      if (tradesRes.status === 'fulfilled') setRecentTrades(tradesRes.value)
      if (tokensRes.status === 'fulfilled') setTokens((tokensRes.value as { tokens: CtmToken[] }).tokens ?? [])
      if (ratesRes.status === 'fulfilled') {
        const map: Record<string, MarketRateToken> = {}
        for (const t of ratesRes.value.communityTokens) map[t.symbol] = t
        setRateMap(map)
        setUsdtPkr(ratesRes.value.usdt.ratePkr ?? ratesRes.value.usdt.sellRatePkr)
        // Evaluate any CTM price alerts the user set in Settings against each
        // token's current PKR rate (mirrors the USDT alert check on the
        // marketplace page — fires while the user is browsing the CTM market).
        // Alerts track a token's general PKR level, not a buy/sell direction —
        // blend both sides when available, else whichever side has data.
        for (const t of ratesRes.value.communityTokens) {
          const pkrRate = t.buyPricePkr !== null && t.sellPricePkr !== null
            ? (t.buyPricePkr + t.sellPricePkr) / 2
            : t.buyPricePkr ?? t.sellPricePkr
          if (pkrRate == null) continue
          const triggered = checkAlerts(t.slug, pkrRate)
          for (const a of triggered) {
            const msg = `${t.symbol} is now PKR ${pkrRate.toLocaleString()} — your ${a.direction} PKR ${a.targetPkr.toLocaleString()} alert triggered.`
            await requestAndNotify('RupChain Price Alert', msg)
            toast.success(`Price alert: ${t.symbol} ${a.direction === 'above' ? '↑' : '↓'} PKR ${a.targetPkr.toLocaleString()}`, msg)
          }
        }
      }
    } catch { /* silently fail */ }
  }, [])

  usePolling(fetchMeta, 60_000, true)

  const clearFilters = () => {
    setSide('buy')
    setTokenId('')
    setPaymentMethod('')
    setSellerInput('')
    setSeller('')
    setSearchOpen(false)
    setMinAmount('')
    setMaxAmount('')
    setPage(1)
  }

  const hasMore = listings.length < total

  return (
    <div className="max-w-5xl mx-auto px-4 pt-4 pb-8">

      {/* Page header */}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-3">
        <h1 className="min-w-0 flex-1 text-xl sm:text-2xl font-bold text-text-primary">Community Token Market</h1>
        {/* Search toggle — find a trusted seller/buyer by name */}
        <button
          type="button"
          onClick={() => setSearchOpen((v) => !v)}
          aria-label="Search by seller name"
          aria-expanded={searchOpen}
          className={`w-11 h-11 sm:w-10 sm:h-10 flex-shrink-0 flex items-center justify-center rounded-lg border transition-colors ${
            searchOpen || seller ? 'border-primary text-primary bg-primary/5' : 'border-border text-text-muted hover:text-text-primary'
          }`}
        >
          <Search size={16} />
        </button>
        <Link href="/ctm/listings/create" className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-primary text-white px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-primary-hover transition-colors">
          <Plus size={16} strokeWidth={2} aria-hidden />Create listing
        </Link>
      </div>

      {/* Seller search field (revealed by the header search icon) */}
      {(searchOpen || seller) && (
        <div className="relative mb-4">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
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
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary"
            >
              <X size={15} />
            </button>
          )}
        </div>
      )}

      {/* Stats strip */}
      {ctmStats && <CtmStatsStrip stats={ctmStats} total={total} />}

      {/* Recent trades ticker */}
      <TickerBanner
        items={recentTrades.map((t) => ({ key: t.id, node: tradeTickerItem(t, { amountFormat: 'grouped' }) }))}
      />

      {/* Filters — mobile: compact 2-col grid that uses the full width with no
          dead gaps; desktop (sm+): single inline wrap row. */}
      <div className="relative grid grid-cols-2 gap-2 mb-6 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
        {/* Buy / Sell toggle (full width on mobile) */}
        <div className="col-span-2 flex bg-surface border border-border rounded-lg overflow-hidden w-full sm:w-auto sm:flex-shrink-0">
          {([
            { value: 'buy' as const, label: 'Buy Tokens' },
            { value: 'sell' as const, label: 'Sell Tokens' },
          ]).map((opt) => (
            <button
              key={opt.value}
              onClick={() => { setSide(opt.value); setPage(1) }}
              className={`flex-1 sm:flex-none px-4 py-2 text-sm font-medium transition-colors inline-flex items-center justify-center gap-1.5 ${
                side === opt.value
                  ? (opt.value === 'buy' ? 'bg-green-600 text-white' : 'bg-red-600 text-white')
                  : 'text-text-secondary hover:bg-surface-alt'
              }`}
            >
              {opt.value === 'buy' ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
              {opt.label}
            </button>
          ))}
        </div>

        {/* All Tokens */}
        <TokenSelect
          tokens={tokens}
          value={tokenId}
          onChange={(id) => { setTokenId(id); setPage(1) }}
          allLabel="All Tokens"
          compact
          className="w-full sm:w-auto sm:min-w-44"
        />

        {/* Payment methods */}
        <div className="relative w-full sm:w-auto">
          <select
            value={paymentMethod}
            onChange={(e) => { setPaymentMethod(e.target.value); setPage(1) }}
            className="w-full sm:w-auto appearance-none border border-border rounded-lg pl-3 pr-8 py-2 text-sm bg-surface focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-text-primary cursor-pointer"
          >
            <option value="">All payment methods</option>
            {PAYMENT_METHODS.map((pm) => <option key={pm} value={pm}>{pm}</option>)}
          </select>
          <ChevronDown size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
        </div>

        <input
          type="number"
          placeholder="Min PKR"
          value={minAmount}
          onChange={(e) => setMinAmount(e.target.value)}
          className="w-full sm:w-28 px-3 py-2 text-sm border border-border rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-text-primary"
        />
        <input
          type="number"
          placeholder="Max PKR"
          value={maxAmount}
          onChange={(e) => setMaxAmount(e.target.value)}
          className="w-full sm:w-28 px-3 py-2 text-sm border border-border rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary text-text-primary"
        />

        <button
          onClick={clearFilters}
          className="w-full sm:w-auto border border-border rounded-lg px-3 py-2 text-sm bg-surface hover:bg-surface-alt text-text-secondary hover:text-text-primary transition-colors"
        >
          Clear
        </button>
        <AdLayoutSwitch />
      </div>

      {/* Market insight for the selected token — mirrors the create-listing
          insight so a browsing user immediately sees price movement (e.g. "▼ 12%
          last 1h") the moment they filter to a token. */}
      {tokenId && (() => {
        const t = tokens.find((tk) => tk.id === tokenId)
        return t ? (
          <div className="mb-4">
            <MarketInsightWidget tokenId={t.id} tokenSymbol={t.symbol} side={side} />
            <div className="mt-1 text-right">
              <Link href={`/ctm/tokens/${t.slug}`} className="text-xs text-primary hover:underline">
                View {t.symbol} insights →
              </Link>
            </div>
          </div>
        ) : null
      })()}

      {/* Listings */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="bg-surface shadow-card border border-border rounded-xl h-24 animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="text-center py-16">
          <p className="text-danger text-sm mb-3">{error}</p>
          <button onClick={() => fetchListings(1, false)} className="text-sm text-primary underline hover:no-underline">Try again</button>
        </div>
      ) : listings.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-text-muted text-sm">No listings found. Try adjusting your filters or check back soon.</p>
          <Link href="/ctm/listings/create" className="mt-4 inline-block bg-primary text-white px-4 py-2 rounded-xl text-sm font-semibold hover:bg-primary/90 transition-colors">
            Create a Listing
          </Link>
        </div>
      ) : (
        <AdList legacyClassName="space-y-2">
          {listings.map((l) => (
            <CtmAdCard key={l.id} listing={l} marketRate={rateMap[l.token.symbol]} usdtPkr={usdtPkr} onViewMerchant={setProfileUserId} />
          ))}
        </AdList>
      )}

      {/* Load more */}
      {hasMore && !loading && (
        <div className="flex justify-center mt-8">
          <button
            onClick={() => { const next = page + 1; setPage(next); fetchListings(next, true) }}
            className="border border-border rounded-lg px-4 py-2 text-sm bg-surface hover:bg-surface-alt text-text-secondary transition-colors"
          >
            Load more
          </button>
        </div>
      )}

      {profileUserId && (
        <MerchantProfileModal userId={profileUserId} joinedAt={listings.find((l) => l.merchantProfile.user.id === profileUserId)?.merchantProfile.user.createdAt} onClose={() => setProfileUserId(null)} />
      )}

    </div>
  )
}
