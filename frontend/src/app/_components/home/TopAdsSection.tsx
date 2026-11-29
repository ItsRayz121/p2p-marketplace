'use client'
import { useState, useEffect } from 'react'
import Link from 'next/link'
import { Badge } from '@/components/ui/Badge'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { BadgeChip } from '@/components/ui/TraderLevelCard'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { traderDisplayName } from '@/lib/traderName'
import { PK_MOBILE_METHODS, isOpaqueId } from '@/lib/pkPaymentMethods'
import { marketplaceApi, ctmApi, gasApi } from '@/lib/api'
import { trustSummary, offerState, fmtPkr, fmtAmount, coinLimitText, pkrLimitText, hasStock } from '@/lib/offerMeta'
import type { MarketplaceAd } from '@/lib/api'

function completionColor(pct: number) {
  // Darker than text-success/warning/danger: those are ~2.5:1 on white (fails WCAG AA).
  if (pct >= 90) return 'text-emerald-700 dark:text-emerald-400'
  if (pct >= 70) return 'text-amber-700 dark:text-amber-400'
  return 'text-red-700 dark:text-red-400'
}

/** Shorten long opaque strings (wallet addresses / UIDs) like `cmpj…6fkfvl`. */
function shortLabel(value: string): string {
  if (value.length <= 14) return value
  return `${value.slice(0, 4)}…${value.slice(-6)}`
}

function AdCard({ ad }: { ad: MarketplaceAd }) {
  const seller = ad.seller
  const trust = trustSummary(seller?.tradeStats)
  const sellerName = traderDisplayName({ fullName: seller?.fullName, merchantName: seller?.merchantName, username: seller?.username })
  // The ad's side is the trader's side. A trader "selling" USDT means the
  // visitor would buy from them, so the visitor-facing action mirrors that.
  const isTraderSelling = ad.side === 'sell'
  const ctaLabel = isTraderSelling ? `Buy ${ad.coin}` : `Sell ${ad.coin}`
  const state = offerState(ad)
  const price = fmtPkr(ad.price)
  const available = fmtAmount(ad.availableAmount, 3)
  const limit = coinLimitText(ad.minOrder, ad.maxOrder, ad.coin)
  const methods = (ad.paymentMethods ?? []).filter((pm) => pm && !isOpaqueId(pm))
  // Same colours as the marketplace list: green = you buy, blue = you sell.
  const accent = isTraderSelling ? 'border-l-emerald-500' : 'border-l-blue-500'
  const ctaColor = isTraderSelling ? 'bg-green-700 hover:bg-green-800' : 'bg-red-700 hover:bg-red-800'
  const ctaHref = `/marketplace/listings/${ad.id}`

  return (
    <div className={`min-w-0 bg-surface shadow-card border border-border border-l-4 ${accent} rounded-xl p-5 hover:shadow-card-md focus-within:border-primary/50 transition-[box-shadow,border-color] duration-150 motion-reduce:transition-none flex flex-col`}>
      <div className="flex items-center gap-2 mb-3">
        <UserAvatar name={sellerName} avatarUrl={seller?.avatarUrl} size="sm" />
        <div className="min-w-0 flex-1">
          {/* Name gets the whole line; the tier badge sits with the stats below so
              names are not cut short next to the side chip. */}
          <p className="text-sm font-semibold text-text-primary truncate" title={sellerName}>{sellerName}</p>
          <div className="flex items-center gap-2 text-xs mt-0.5 flex-wrap">
          {seller?.badge && <BadgeChip badge={seller.badge as TraderBadge} />}
          <p className="flex items-center gap-2 flex-wrap" aria-label={trust.spoken}>
            {trust.isNew ? (
              <span className="text-text-secondary">New trader</span>
            ) : (
              <>
                {trust.completionPct !== null && (
                  <span className={`font-bold ${completionColor(trust.completionPct)}`}>{trust.completionPct.toFixed(0)}%</span>
                )}
                {trust.rating !== null && (
                  <span className="text-text-secondary flex items-center gap-0.5">
                    <span className="text-gold" aria-hidden="true">★</span>{trust.rating.toFixed(1)}
                  </span>
                )}
                <span className="text-text-secondary">{trust.completedTrades} {trust.completedTrades === 1 ? 'trade' : 'trades'}</span>
              </>
            )}
          </p>
          </div>
        </div>
        <span className={`flex-shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${isTraderSelling ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-blue-50 text-blue-800 dark:bg-blue-500/10 dark:text-blue-300'}`}>
          {isTraderSelling ? 'Trader sells' : 'Trader buys'}
        </span>
      </div>

      {price ? (
        <p className="text-2xl font-semibold tabular-nums tracking-[-0.01em] text-text-primary">
          {price}
          <span className="text-sm font-normal text-text-secondary ml-1">/ {ad.coin}</span>
        </p>
      ) : (
        <p className="text-sm font-medium text-text-secondary">Price unavailable</p>
      )}
      <dl className="mt-1 space-y-0.5 text-xs text-text-secondary">
        {available && (
          <div className="flex gap-1">
            <dt>{isTraderSelling ? 'Available:' : 'Wanted:'}</dt>
            <dd className="font-medium text-text-primary">{available} {ad.coin}</dd>
          </div>
        )}
        {limit && (
          <div className="flex gap-1">
            <dt>Limit:</dt>
            <dd className="font-medium text-text-primary">{limit}</dd>
          </div>
        )}
      </dl>
      <div className="flex flex-wrap gap-1 mt-2 min-h-[1.5rem]">
        {methods.slice(0, 3).map((pm) => (
          <Badge key={pm} variant="default" size="sm">
            <EntityLogo
              type={PK_MOBILE_METHODS.includes(pm) ? 'payment_method' : 'bank'}
              slug={pm} size="xs" className="flex-shrink-0 mr-1"
            />
            {pm}
          </Badge>
        ))}
        {methods.length > 3 && <Badge variant="default" size="sm">+{methods.length - 3}</Badge>}
      </div>

      {state === 'open' ? (
        <Link
          href={ctaHref}
          aria-label={`${ctaLabel} from ${sellerName}${price ? ` at ${price}` : ''}`}
          className={`mt-3 w-full text-center px-4 py-2 min-h-11 sm:min-h-0 inline-flex items-center justify-center text-white text-sm font-semibold rounded-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${ctaColor}`}
        >
          {ctaLabel}
        </Link>
      ) : (
        <p
          className="mt-3 w-full text-center px-4 py-2 min-h-11 sm:min-h-0 inline-flex items-center justify-center text-sm font-semibold rounded-lg bg-surface-alt text-text-secondary dark:text-slate-200 border border-border"
        >
          {state === 'offline' ? 'Trader offline' : state === 'bond' ? 'Trader unavailable' : 'Sold out'}
        </p>
      )}
    </div>
  )
}

interface TopAds {
  buys: MarketplaceAd[]
  sells: MarketplaceAd[]
  usdt?: MarketplaceAd[]
  mode?: 'top' | 'latest' | 'pinned'
}

interface CtmTopListing {
  id: string
  token: { id: string; name: string; symbol: string; logoUrl?: string }
  side: 'buy' | 'sell'
  pricePerUnit: string
  availableAmount: string
  minOrderPkr?: string
  maxOrderPkr?: string
  paymentMethods: string[]
  merchantProfile: {
    user: { username: string; fullName?: string | null; avatarUrl?: string }
    merchant?: { businessName?: string | null; status?: string } | null
  }
}

function CtmListingCard({ listing }: { listing: CtmTopListing }) {
  const mp = listing.merchantProfile
  const sellerName = traderDisplayName({
    fullName: mp.user.fullName,
    merchantName: mp.merchant?.status === 'approved' ? mp.merchant?.businessName : null,
    username: mp.user.username,
  })
  const isTraderSelling = listing.side === 'sell'
  const symbol = listing.token.symbol
  const ctaLabel = isTraderSelling ? `Buy ${symbol}` : `Sell ${symbol}`
  const price = fmtPkr(listing.pricePerUnit)
  const available = fmtAmount(listing.availableAmount, 4)
  const limit = pkrLimitText(listing.minOrderPkr, listing.maxOrderPkr)
  const soldOut = !hasStock(listing.availableAmount)
  // Drop opaque wallet addresses / UIDs; show only real payment labels.
  const labels = (listing.paymentMethods ?? []).filter((pm) => pm && !isOpaqueId(pm)).slice(0, 3)
  const accent = isTraderSelling ? 'border-l-emerald-500' : 'border-l-blue-500'
  const ctaColor = isTraderSelling ? 'bg-green-700 hover:bg-green-800' : 'bg-red-700 hover:bg-red-800'
  return (
    <div className={`min-w-0 bg-surface shadow-card border border-border border-l-4 ${accent} rounded-xl p-5 hover:shadow-card-md focus-within:border-primary/50 transition-[box-shadow,border-color] duration-150 motion-reduce:transition-none`}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-2">
            <UserAvatar name={sellerName} avatarUrl={mp.user.avatarUrl ?? null} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-text-primary truncate">{sellerName}</p>
              <p className="text-xs text-text-secondary">{isTraderSelling ? 'Trader sells' : 'Trader buys'} {symbol}</p>
            </div>
          </div>
          {price ? (
            <p className="text-2xl font-semibold tabular-nums tracking-[-0.01em] text-text-primary">
              {price}
              <span className="text-sm font-normal text-text-secondary ml-1">/ {symbol}</span>
            </p>
          ) : (
            <p className="text-sm font-medium text-text-secondary">Price unavailable</p>
          )}
          <dl className="mt-1 space-y-0.5 text-xs text-text-secondary">
            {available && (
              <div className="flex gap-1">
                <dt>{isTraderSelling ? 'Available:' : 'Wanted:'}</dt>
                <dd className="font-medium text-text-primary">{available} {symbol}</dd>
              </div>
            )}
            {limit && (
              <div className="flex gap-1">
                <dt>Limit:</dt>
                <dd className="font-medium text-text-primary">{limit}</dd>
              </div>
            )}
          </dl>
          {labels.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {labels.map((pm) => (
                <Badge key={pm} variant="default" size="sm">{shortLabel(pm)}</Badge>
              ))}
            </div>
          )}
        </div>
        {soldOut ? (
          <p className="flex-shrink-0 px-4 py-2 min-h-11 sm:min-h-0 inline-flex items-center text-sm font-semibold rounded-lg bg-surface-alt text-text-secondary dark:text-slate-200 border border-border">
            Sold out
          </p>
        ) : (
          <Link
            href={`/ctm/listings/${listing.id}`}
            aria-label={`${ctaLabel} from ${sellerName}${price ? ` at ${price}` : ''}`}
            className={`flex-shrink-0 px-4 py-2 min-h-11 sm:min-h-0 inline-flex items-center text-white text-sm font-semibold rounded-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${ctaColor}`}
          >
            {ctaLabel}
          </Link>
        )}
      </div>
    </div>
  )
}

interface GasChainSummary {
  id: string
  slug: string
  name: string
  symbol: string
  logoUrl?: string | null
  platformFeeUsdt?: string | null
  isAvailable?: boolean
  isActive?: boolean
  orderable?: boolean
}

function GasChainCard({ chain }: { chain: GasChainSummary }) {
  const fee = chain.platformFeeUsdt ? Number(chain.platformFeeUsdt) : null
  return (
    <Link
      href="/gas"
      className="bg-surface shadow-card border border-border rounded-xl p-4 hover:shadow-card-md hover:border-border-strong transition-[box-shadow,border-color] duration-150 flex items-center gap-3"
    >
      <EntityLogo type="chain" slug={chain.slug || chain.symbol} size="lg" logoUrl={chain.logoUrl ?? undefined} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-text-primary truncate">{chain.name}</p>
        <p className="text-xs text-text-muted">{chain.symbol}</p>
        {fee !== null && (
          <p className="text-xs text-text-secondary mt-1">From <span className="font-semibold text-text-primary">${fee.toFixed(2)}</span></p>
        )}
      </div>
      {/* "Soon" only for chains users genuinely can't order yet — mirror the
          gas page's `!isActive || !orderable` rule, not the `isAvailable`
          (hot-wallet-funded) flag which stays false for live, orderable chains. */}
      {(chain.orderable === false || chain.isActive === false) && (
        <Badge variant="default" size="sm">Soon</Badge>
      )}
    </Link>
  )
}

function LoadingSkeleton() {
  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
      {[...Array(3)].map((_, i) => (
        <div key={i} className="bg-surface shadow-card border border-border rounded-xl p-4 h-36 animate-pulse-subtle" />
      ))}
    </div>
  )
}

type MainTab = 'usdt' | 'ctm' | 'gas'

export function TopAdsSection({ topAds, topCtm, topGas }: { topAds: TopAds | null; topCtm?: CtmTopListing[] | null; topGas?: GasChainSummary[] | null }) {
  const [activeTab, setActiveTab] = useState<MainTab>('usdt')

  // Seed from the server-rendered props for instant paint, but keep the data in
  // state so we can self-heal: when the Vercel SSR fetch to the backend fails
  // (server-to-server reachability), the props arrive `null` and we re-fetch
  // client-side from the browser, which can always reach the API.
  const [ads, setAds] = useState<TopAds | null>(topAds)
  const [ctm, setCtm] = useState<CtmTopListing[] | null>(topCtm ?? null)
  const [gas, setGas] = useState<GasChainSummary[] | null>(topGas ?? null)

  useEffect(() => {
    if (ads === null) {
      marketplaceApi.getTopAds()
        .then((d) => setAds(d as TopAds))
        .catch(() => setAds({ buys: [], sells: [] }))
    }
    if (ctm === null) {
      ctmApi.getListings({ limit: 6, side: 'sell', status: 'active' })
        .then((d) => setCtm((d.listings ?? []) as CtmTopListing[]))
        .catch(() => setCtm([]))
    }
    if (gas === null) {
      gasApi.getChains()
        .then((d) => setGas((d.chains ?? []) as unknown as GasChainSummary[]))
        .catch(() => setGas([]))
    }
    // Run once on mount — the props are the SSR snapshot; client refetch only
    // fills gaps left by a failed server fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Unified USDT list (admin-ranked server-side). Fall back to merging
  // buys/sells for older API responses that don't include `usdt`.
  const usdtAds = ads
    ? (ads.usdt && ads.usdt.length > 0
        ? ads.usdt
        : [...(ads.sells ?? []), ...(ads.buys ?? [])])
    : []
  const ctmListings = ctm ?? []
  const gasChains = gas ?? []

  // Always expose all three surfaces so the tabs never silently disappear; each
  // tab renders its own empty/CTA state when it has no data.
  const tabs: { key: MainTab; label: string; short: string }[] = [
    { key: 'usdt', label: 'USDT Marketplace', short: 'USDT' },
    { key: 'ctm', label: 'Community Tokens', short: 'Tokens' },
    { key: 'gas', label: 'Crypto Gas Fees', short: 'Gas' },
  ]

  const viewAllHref = activeTab === 'ctm' ? '/ctm/listings' : activeTab === 'gas' ? '/gas' : '/marketplace'
  const viewAllLabel = activeTab === 'ctm' ? 'View all tokens' : activeTab === 'gas' ? 'View all gas services' : 'View all offers'

  return (
    <section className="bg-canvas py-16 lg:py-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <h2 className="text-[1.75rem] font-semibold leading-tight tracking-[-0.01em] text-text-primary sm:text-4xl">Top offers</h2>
        <p className="mt-3 text-base text-text-secondary">Current offers from traders on RupChain</p>

        <div className="mt-8 mb-6 grid grid-cols-3 gap-1 rounded-xl border border-border bg-surface p-1 sm:inline-grid sm:grid-flow-col sm:auto-cols-max">
          {tabs.map(({ key, label, short }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              aria-pressed={activeTab === key}
              className={`whitespace-nowrap px-4 py-2 min-h-11 sm:min-h-0 text-sm font-medium rounded-lg transition-colors [transition-duration:180ms] motion-reduce:transition-none ${
                activeTab === key
                  ? 'bg-brand-navy text-white dark:bg-surface-alt'
                  : 'text-text-secondary hover:bg-surface-alt hover:text-text-primary'
              }`}
            >
              <span className="sm:hidden" aria-hidden>{short}</span>
              <span className="max-sm:sr-only">{label}</span>
            </button>
          ))}
        </div>

        {activeTab === 'gas' ? (
          gas === null ? (
            <LoadingSkeleton />
          ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
            {gasChains.slice(0, 6).map((c) => <GasChainCard key={c.id} chain={c} />)}
            {gasChains.length === 0 && (
              <div className="col-span-full flex flex-col items-center justify-center py-12 text-center gap-4">
                <p className="text-sm font-medium text-text-primary">No gas services available yet</p>
                <Link href="/gas" className="px-5 py-2.5 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary/90 transition-colors">
                  Explore Gas Fees
                </Link>
              </div>
            )}
          </div>
          )
        ) : activeTab === 'ctm' ? (
          ctm === null ? (
            <LoadingSkeleton />
          ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
            {ctmListings.slice(0, 3).map((l) => <CtmListingCard key={l.id} listing={l} />)}
            {ctmListings.length === 0 && (
              <div className="col-span-full flex flex-col items-center justify-center py-12 text-center gap-4">
                <p className="text-sm font-medium text-text-primary">No active community token offers</p>
                <Link href="/ctm" className="px-5 py-2.5 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary/90 transition-colors">
                  Browse Community Tokens
                </Link>
              </div>
            )}
          </div>
          )
        ) : ads ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 items-start">
            {usdtAds.slice(0, 3).map((ad) => <AdCard key={ad.id} ad={ad} />)}
            {usdtAds.length === 0 && (
              <div className="col-span-full flex flex-col items-center justify-center py-12 text-center gap-4">
                <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
                  <svg className="w-6 h-6 text-primary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                  </svg>
                </div>
                <div>
                  <p className="text-sm font-medium text-text-primary">No active offers available</p>
                  <p className="text-xs text-text-muted mt-1">Be the first to create a trading offer</p>
                </div>
                <Link
                  href="/create-ad"
                  className="px-5 py-2.5 bg-primary text-white text-sm font-semibold rounded-lg hover:bg-primary/90 transition-colors"
                >
                  Create Offer
                </Link>
              </div>
            )}
          </div>
        ) : (
          <LoadingSkeleton />
        )}

        <div className="mt-8">
          <Link href={viewAllHref} className="inline-flex items-center gap-2 min-h-11 sm:min-h-0 text-sm font-medium text-primary hover:underline underline-offset-4">
            {viewAllLabel}
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </Link>
        </div>
      </div>
    </section>
  )
}
