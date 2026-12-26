'use client'
import { useState, useEffect } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { marketplaceApi, ctmApi, gasApi } from '@/lib/api'
import type { GasChain, MarketplaceAd, MarketRatesSummary } from '@/lib/api'
import { UsdtAdCard } from '@/components/marketplace/UsdtAdCard'
import { CtmAdCard } from '@/components/ctm/CtmAdCard'
import type { CtmListing } from '@/components/ctm/CtmListingRow'
import { GasChainTileBody, GAS_TILE, GAS_TILE_GRID, GAS_TILE_IDLE, GAS_TILE_OFF, isGasChainOff } from '@/app/gas/_components/GasChainTile'

// Only needed after a tap on a trader's name.
const MerchantProfileModal = dynamic(() => import('@/components/ctm/MerchantProfileModal').then((m) => m.MerchantProfileModal), { ssr: false })

interface TopAds {
  buys: MarketplaceAd[]
  sells: MarketplaceAd[]
  usdt?: MarketplaceAd[]
  mode?: 'top' | 'latest' | 'pinned'
}

function LoadingSkeleton() {
  return (
    <div className="space-y-3">
      {[...Array(3)].map((_, i) => (
        <div key={i} className="bg-surface shadow-card border border-border rounded-xl p-4 h-48 sm:h-40 animate-pulse-subtle" />
      ))}
    </div>
  )
}

type MainTab = 'usdt' | 'ctm' | 'gas'

interface TopAdsSectionProps {
  topAds: TopAds | null
  topCtm?: CtmListing[] | null
  topGas?: GasChain[] | null
  topRates?: MarketRatesSummary | null
}

export function TopAdsSection({ topAds, topCtm, topGas, topRates }: TopAdsSectionProps) {
  const [activeTab, setActiveTab] = useState<MainTab>('ctm')

  // Seed from the server-rendered props for instant paint, but keep the data in
  // state so we can self-heal: when the Vercel SSR fetch to the backend fails
  // (server-to-server reachability), the props arrive `null` and we re-fetch
  // client-side from the browser, which can always reach the API.
  const [ads, setAds] = useState<TopAds | null>(topAds)
  const [ctm, setCtm] = useState<CtmListing[] | null>(topCtm ?? null)
  const [gas, setGas] = useState<GasChain[] | null>(topGas ?? null)
  const [rates, setRates] = useState<MarketRatesSummary | null>(topRates ?? null)
  const [profileUserId, setProfileUserId] = useState<string | null>(null)
  // The page is cached on the server, so "active 5m ago" can be out of date. Drawing the cards again once in the
  // browser corrects those texts without moving anything.
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
    if (ads === null) {
      marketplaceApi.getTopAds()
        .then((d) => setAds(d as TopAds))
        .catch(() => setAds({ buys: [], sells: [] }))
    }
    if (ctm === null) {
      ctmApi.getListings({ limit: 6, side: 'sell', status: 'active' })
        .then((d) => setCtm((d.listings ?? []) as CtmListing[]))
        .catch(() => setCtm([]))
    }
    if (gas === null) {
      gasApi.getChains()
        .then((d) => setGas(d.chains ?? []))
        .catch(() => setGas([]))
    }
    if (rates === null) {
      marketplaceApi.getMarketRatesSummary().then(setRates).catch(() => {})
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
  const usdtPkr = rates?.usdt.ratePkr ?? rates?.usdt.sellRatePkr ?? null
  const drawn = mounted ? 'live' : 'server'

  // Always expose all three surfaces so the tabs never silently disappear; each
  // tab renders its own empty/CTA state when it has no data.
  const tabs: { key: MainTab; label: string; short: string }[] = [
    { key: 'ctm', label: 'Community Tokens', short: 'Tokens' },
    { key: 'gas', label: 'Crypto Gas Fees', short: 'Gas' },
    { key: 'usdt', label: 'USDT Marketplace', short: 'USDT' },
  ]

  const viewAllHref = activeTab === 'ctm' ? '/ctm' : activeTab === 'gas' ? '/gas' : '/marketplace'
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
          <div className={GAS_TILE_GRID}>
            {gasChains.map((c) => isGasChainOff(c) ? (
              <div key={c.id} className={`${GAS_TILE} ${GAS_TILE_OFF}`}><GasChainTileBody chain={c} /></div>
            ) : (
              <Link key={c.id} href={`/gas/${c.slug.toLowerCase()}`} prefetch={false} className={`${GAS_TILE} ${GAS_TILE_IDLE}`}>
                <GasChainTileBody chain={c} />
              </Link>
            ))}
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
          <div className="space-y-3" key={`ctm-${drawn}`}>
            {ctmListings.slice(0, 3).map((l) => (
              <CtmAdCard
                key={l.id}
                listing={l}
                marketRate={rates?.communityTokens.find((t) => t.symbol === l.token.symbol)}
                usdtPkr={usdtPkr}
                onViewMerchant={setProfileUserId}
              />
            ))}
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
          <div className="space-y-3" key={`usdt-${drawn}`}>
            {usdtAds.slice(0, 3).map((ad) => <UsdtAdCard key={ad.id} ad={ad} />)}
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
      {profileUserId && <MerchantProfileModal userId={profileUserId} joinedAt={ctmListings.find((l) => l.merchantProfile.user.id === profileUserId)?.merchantProfile.user.createdAt} onClose={() => setProfileUserId(null)} />}
    </section>
  )
}
