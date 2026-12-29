'use client'
import { useState, useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { ctmApi, marketplaceApi } from '@/lib/api'
import type { RecentTrade, MarketRateToken } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { ALL_PAYMENT_METHODS } from '@/lib/pkPaymentMethods'
import { CtmAdCard } from '@/components/ctm/CtmAdCard'
import type { CtmListing as Listing } from '@/components/ctm/CtmListingRow'
import { AdList } from '@/components/listings/AdList'
import { AmountFilter, MarketFilterBar, MarketHeader, MarketStat, MarketStatsRow, SelectFilter, SideTabs } from '@/components/listings/MarketControls'
import { MerchantProfileModal } from '@/components/ctm/MerchantProfileModal'
import { MarketInsightWidget } from '@/components/ctm/MarketInsightWidget'
import { TokenSelect } from '@/components/ctm/TokenSelect'
import { CheckCircle2, Search, X, TrendingUp, LayoutGrid, Sparkles } from 'lucide-react'
import { checkAlerts, requestAndNotify } from '@/lib/priceAlerts'
import { toast } from '@/lib/toast'
import { mergePolledPage } from '@/lib/listLive'
import { TickerBanner } from '@/components/shared/TickerBanner'
import { tradeTickerItem } from '@/components/shared/tickerItems'

const PAYMENT_METHODS = ALL_PAYMENT_METHODS.map((pm) => ({ value: pm, label: pm }))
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
    <MarketStatsRow>
      <MarketStat icon={TrendingUp} value={total} label="active" />
      <MarketStat icon={CheckCircle2} value={stats.totalTrades} label="trades" />
      <MarketStat icon={LayoutGrid} value={stats.totalTokens} label="tokens" />
      <Link href="/ctm/tokens" aria-label="Featured tokens" className="relative rounded font-bold text-primary after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-[''] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40">
        <MarketStat icon={Sparkles} label="Featured" />
      </Link>
    </MarketStatsRow>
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

  const filterKey = [side, tokenId, paymentMethod, seller, minAmount, maxAmount].join('|')
  const filterKeyRef = useRef(filterKey)
  filterKeyRef.current = filterKey

  const fetchListings = useCallback(async (p = 1, append = false) => {
    const key = [side, tokenId, paymentMethod, seller, minAmount, maxAmount].join('|')
    try {
      const params: Record<string, string | number | undefined> = { page: p, limit: PAGE_SIZE }
      // The toggle is the VIEWER's intent but listings are stored by the MAKER's
      // side: "Buy Tokens" must show maker SELL listings (cards the viewer can
      // buy from), and "Sell Tokens" the maker BUY listings.
      if (side) params.side = side === 'buy' ? 'sell' : 'buy'
      if (tokenId) params.tokenId = tokenId
      if (paymentMethod) params.paymentMethod = paymentMethod
      if (seller) params.seller = seller
      // PKR range, matched against each listing's own order limits.
      if (minAmount) params.minAmount = minAmount
      if (maxAmount) params.maxAmount = maxAmount

      const res = await ctmApi.getListings(params)
      if (key !== filterKeyRef.current) return // filters changed while this was in flight
      const data = res as { listings: Listing[]; total: number }
      setPage(p)
      setListings((prev) => append ? [...prev, ...data.listings] : data.listings)
      setTotal(data.total)
      setError(null) // or an earlier failure would hide every later result
    } catch (err) {
      if (key !== filterKeyRef.current) return
      const msg = err instanceof Error ? err.message : 'Failed to load listings'
      if (append) toast.error(msg) // keep the rows already on screen
      else setError(msg)
    } finally {
      if (key === filterKeyRef.current) setLoading(false)
    }
  }, [side, tokenId, paymentMethod, seller, minAmount, maxAmount])

  useEffect(() => {
    setLoading(true)
    setPage(1)
    fetchListings(1, false)
  }, [fetchListings])

  const pollFn = useCallback(async () => {
    const key = [side, tokenId, paymentMethod, seller, minAmount, maxAmount].join('|')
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
      if (key !== filterKeyRef.current) return // filters changed while this poll was in flight
      const data = res as { listings: Listing[]; total: number }
      setListings((prev) => mergePolledPage(prev, data.listings, PAGE_SIZE))
      setTotal(data.total)
      setError(null)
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

  // Buy/Sell is a tab, not a filter, so it stays where it is.
  const clearFilters = () => {
    setTokenId('')
    setPaymentMethod('')
    setSellerInput('')
    setSeller('')
    setSearchOpen(false)
    setMinAmount('')
    setMaxAmount('')
  }

  const hasMore = listings.length < total

  return (
    <div className="max-w-5xl mx-auto px-4 pt-4 pb-8">

      <MarketHeader
        title="Community Token Market"
        createHref="/ctm/listings/create"
        searchOpen={searchOpen}
        searching={searchOpen || !!seller}
        onToggleSearch={() => setSearchOpen((v) => !v)}
      />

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
        plain
        className=""
        items={recentTrades.map((t) => ({ key: t.id, node: tradeTickerItem(t, { amountFormat: 'grouped', nameFirst: true }) }))}
      />

      <div className="my-3 flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <SideTabs side={side} onChange={(s) => setSide(s)} />
        <MarketFilterBar
          active={!!(tokenId || paymentMethod || minAmount || maxAmount || seller)}
          onReset={clearFilters}
          first={<TokenSelect tokens={tokens} value={tokenId} onChange={(id) => setTokenId(id)} allLabel="All tokens" filterLabel="Token" />}
          payment={<SelectFilter label="Payment" allLabel="All payment methods" value={paymentMethod} options={PAYMENT_METHODS} onChange={(pm) => setPaymentMethod(pm)} />}
          amount={<AmountFilter unit="PKR" min={minAmount} max={maxAmount} onApply={(min, max) => { setMinAmount(min); setMaxAmount(max) }} />}
        />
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
            onClick={() => fetchListings(page + 1, true)}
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
