'use client'
import { useState, useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { marketplaceApi } from '@/lib/api'
import type { MarketplaceAd } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { Button } from '@/components/ui/Button'
import { Spinner } from '@/components/ui/Spinner'
import { ErrorState } from '@/components/ui/ErrorState'
import { ALL_PAYMENT_METHODS, getPaymentMethodColor, isMobileMethod, canonicalPaymentLabel, isOpaqueId } from '@/lib/pkPaymentMethods'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { traderDisplayName } from '@/lib/traderName'
import { BadgeChip } from '@/components/ui/TraderLevelCard'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { CardDownloadButton } from '@/components/ui/CardDownloadButton'
import { buildOfferFilename } from '@/lib/cardImageExport'
import { ChevronDown, ShieldCheck, Clock, CheckCircle2, TrendingUp, Coins, History, Search, X, ArrowDownLeft, ArrowUpRight, Plus } from 'lucide-react'
import type { RecentTrade } from '@/lib/api'
import { toast } from '@/lib/toast'
import { swrGet, swrSet } from '@/lib/swrCache'
import { DEFAULT_MARKET_FILTERS, marketAdsCacheKey } from '@/lib/prefetch'
import { checkAlerts, requestAndNotify } from '@/lib/priceAlerts'
import { activeLabel } from '@/lib/onlineStatus'
import { TickerBanner } from '@/components/shared/TickerBanner'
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


function formatVolumePKR(pkr: string | null | undefined): string | null {
  if (!pkr) return null
  const n = parseFloat(pkr)
  if (isNaN(n) || n < 10_000) return null
  if (n >= 1_00_00_000) return `₨${(n / 1_00_00_000).toFixed(1)}Cr`
  if (n >= 1_00_000)   return `₨${(n / 1_00_000).toFixed(1)}L`
  return `₨${Math.round(n / 1_000)}K`
}

function responseTimeLabel(mins: number | null | undefined): { text: string; cls: string } | null {
  if (mins == null) return null
  if (mins <  5)  return { text: '⚡ < 5 min',  cls: 'text-emerald-700 dark:text-emerald-400 font-semibold' }
  if (mins < 30)  return { text: `⚡ ~${mins}m`, cls: 'text-emerald-700 dark:text-emerald-400' }
  if (mins < 60)  return { text: `⚡ ~${mins}m`, cls: 'text-text-secondary' }
  return null   // ≥ 60 min — don't advertise a slow responder
}

function listingAge(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1)  return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function memberSince(dateStr: string | null | undefined): string {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
}

function AdRow({ ad, flash = false }: { ad: MarketplaceAd; flash?: boolean }) {
  // Never render opaque internal IDs as payment-method chips.
  const methods = (ad.paymentMethods ?? []).filter((pm) => !isOpaqueId(pm))
  const stats = ad.seller?.tradeStats
  const rating = parseFloat(stats?.avgRating ?? '0')
  const completedTrades = stats?.completedTrades ?? 0
  const completionPct = stats?.completionRate != null ? parseFloat(stats.completionRate) * 100 : null
  const completionColor =
    completionPct === null ? '' :
    completionPct >= 90    ? 'text-emerald-700 dark:text-emerald-400' :
    completionPct >= 70    ? 'text-amber-700 dark:text-amber-400'  : 'text-red-700 dark:text-red-400'

  const activity = activeLabel(ad.seller?.lastSeenAt ?? null)
  const responseTime = responseTimeLabel(stats?.avgResponseMinutes)
  const totalReviews = stats?.totalReviews ?? 0
  const isSell     = ad.side === 'sell'
  const userAction = isSell ? 'BUY' : 'SELL'
  const accentCls  = isSell ? 'border-l-emerald-500' : 'border-l-blue-500'
  const chipCls    = isSell ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-blue-500/10 text-blue-700 dark:text-blue-400'
  const priceCls   = isSell ? 'text-emerald-700 dark:text-emerald-400' : 'text-blue-700 dark:text-blue-400'
  const profileHref = `/profile/${ad.seller?.username}`
  const sellerName = traderDisplayName({
    fullName: ad.seller?.fullName,
    merchantName: ad.seller?.merchantName,
    username: ad.seller?.username,
  })

  const cardRef = useRef<HTMLDivElement>(null)
  const buildFilename = useCallback(() => buildOfferFilename(ad.coin, sellerName), [ad.coin, sellerName])

  return (
    <div ref={cardRef} className={`relative bg-surface shadow-card border border-border rounded-xl p-4 sm:p-4 hover:shadow-card-md transition-[box-shadow,background-color] duration-300 motion-reduce:transition-none border-l-4 ${accentCls} ${ad.boostedUntil ? 'ring-1 ring-amber-300/70' : ''} ${flash ? '!bg-primary/10' : ''}`}>
      {ad.boostedUntil && (
        <span className="absolute right-3 top-0 -translate-y-1/2 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">★ Featured</span>
      )}
      {/* ── Desktop / tablet layout (unchanged) ── */}
      <div className="hidden sm:flex sm:flex-row sm:items-center gap-3 lg:gap-4">

        {/* ── 1. TRADER IDENTITY (first & most prominent) ── */}
        <div className="sm:w-44 lg:w-52 flex-shrink-0">
          {/* Avatar + name row */}
          <div className="flex items-center gap-2 mb-1.5">
            <Link href={profileHref} onClick={(e) => e.stopPropagation()} className="flex-shrink-0">
              <UserAvatar name={sellerName} avatarUrl={ad.seller?.avatarUrl} size="sm" tier={(ad.seller?.badge ?? 'new') as TraderBadge} />
            </Link>
            <div className="min-w-0">
              <Link
                href={profileHref}
                title={sellerName}
                className="text-sm font-bold text-text-primary hover:text-primary hover:underline block truncate leading-tight"
                onClick={(e) => e.stopPropagation()}
              >
                {sellerName}
              </Link>
              {ad.seller?.joinedAt && (
                <p className="text-[10px] text-text-secondary leading-tight">
                  Since {memberSince(ad.seller.joinedAt)}
                </p>
              )}
            </div>
          </div>

          {/* Merchant + Badge + collateral chips */}
          <div className="flex items-center gap-1 flex-wrap mb-1.5">
            {ad.seller?.isMerchant && ad.seller?.merchantId && (
              <Link
                href={`/merchant/${ad.seller.merchantId}`}
                className="inline-flex items-center gap-0.5 text-[10px] font-bold text-blue-700 dark:text-blue-300 bg-primary/10 px-1.5 py-0.5 rounded-full hover:bg-primary/20 transition-colors"
                onClick={(e) => e.stopPropagation()}
              >
                <ShieldCheck size={9} />
                Merchant
              </Link>
            )}
            <BadgeChip badge={(ad.seller?.badge ?? 'new') as TraderBadge} />
            {ad.seller?.hasCollateral && (
              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-success/10 px-1.5 py-0.5 rounded-full">
                <ShieldCheck size={9} />
                Collateral
              </span>
            )}
          </div>

          {/* Trust metrics: completion · rating (clickable) · trades */}
          <div className="flex items-center gap-2 text-xs flex-wrap">
            {completionPct !== null && (
              <span className={`font-bold ${completionColor}`}>
                {completionPct.toFixed(0)}%
              </span>
            )}
            {rating > 0 ? (
              <Link
                href={`${profileHref}#reviews`}
                className="flex items-center gap-0.5 text-text-secondary hover:text-primary transition-colors"
                onClick={(e) => e.stopPropagation()}
              >
                <span className="text-gold">★</span>
                {rating.toFixed(1)}
                {totalReviews > 0 && (
                  <span className="text-text-secondary ml-0.5">({totalReviews})</span>
                )}
              </Link>
            ) : null}
            <Link
              href={`${profileHref}#trades`}
              className="text-text-secondary hover:text-primary transition-colors"
              onClick={(e) => e.stopPropagation()}
            >
              {completedTrades} {plural(completedTrades, 'trade')}
            </Link>
          </div>

          {/* Online status + response time */}
          <div className="flex items-center gap-2 flex-wrap mt-1">
            {activity && (
              <span className={`text-[10px] ${activity.cls}`}>{activity.text}</span>
            )}
            {responseTime && (
              <span className={`text-[10px] ${responseTime.cls}`}>{responseTime.text}</span>
            )}
          </div>
        </div>

        {/* ── 2. COIN + PRICE ── */}
        <div className="sm:flex-1 min-w-0">
          <div className="flex items-center gap-2 mb-1">
            <EntityLogo type="token" slug="USDT" size="md" />
            <div>
              <p className="font-semibold text-text-primary text-sm leading-tight">{ad.coin}</p>
              <p className="text-xs text-text-secondary">{ad.network}</p>
            </div>
            <CardDownloadButton cardRef={cardRef} buildFilename={buildFilename} className="ml-1" />
            <span className={`ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full ${chipCls}`}>
              {userAction}
            </span>
          </div>
          <p className={`text-xl font-bold ${priceCls}`}>PKR {Number(ad.price).toLocaleString()}</p>
          <p className="text-xs text-text-secondary mt-0.5">
            {ad.side === 'buy' ? 'Wanted' : 'Available'}: {Number(ad.availableAmount).toLocaleString(undefined, { maximumFractionDigits: 3 })} {ad.coin}
          </p>
          <p className="text-xs text-text-secondary mt-0.5">Listed {listingAge(ad.createdAt)}</p>
        </div>

        {/* ── 3. LIMITS + WINDOW ── */}
        <div className="sm:w-32 lg:w-40 flex-shrink-0">
          <p className="text-xs text-text-secondary">Order Limit</p>
          <p className="text-sm font-medium text-text-primary">
            {Number(ad.minOrder).toLocaleString()} – {Number(ad.maxOrder).toLocaleString()} {ad.coin}
          </p>
          <p className="text-xs text-text-secondary mt-0.5 flex items-center gap-1">
            <Clock size={10} className="flex-shrink-0" />
            {ad.tradeWindow} min window
          </p>
        </div>

        {/* ── 4. PAYMENT METHODS ──
            Column is ALWAYS rendered (fixed width) so that an ad with no payment
            methods leaves this slot blank instead of collapsing the flex row and
            shifting Order Limit / CTA out of alignment with the other rows. */}
        <div className="sm:w-28 lg:w-32 flex-shrink-0">
          <p className="text-xs text-text-secondary mb-1">Payment</p>
          {methods.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {methods.slice(0, 3).map((pm) => {
                const label = canonicalPaymentLabel(pm)
                return (
                  <span key={pm} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${getPaymentMethodColor(label)}`}>
                    <EntityLogo type={isMobileMethod(label) ? 'payment_method' : 'bank'} slug={label} size="xs" className="flex-shrink-0" />
                    {label}
                  </span>
                )
              })}
              {methods.length > 3 && (
                <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium bg-surface-alt text-text-secondary">
                  +{methods.length - 3}
                </span>
              )}
            </div>
          ) : (
            <span className="text-xs text-text-secondary">—</span>
          )}
        </div>

        {/* ── 5. CTA ──
            Fixed-width slot (sm:w-[7.5rem], lg:w-36) so the Order-Limit / Payment columns stay
            vertically aligned across cards no matter which CTA variant renders
            ("Buy USDT", "Sold Out" and "Maker unavailable" have different
            intrinsic widths; without a fixed slot they'd shift the flex-1 price
            column and knock the right-hand columns out of line). */}
        <div className="sm:w-[7.5rem] lg:w-36 flex-shrink-0 flex sm:justify-end">
          {ad.seller?.availability && !ad.seller.availability.online ? (
            <span
              className="px-3 py-1.5 text-xs font-semibold rounded-full bg-surface-alt text-text-secondary border border-border text-center leading-tight"
              title="This trader is outside their active hours. You can trade when they are back."
            >
              Offline
              {ad.seller.availability.opensAt && <span className="block text-[10px] font-normal">back {ad.seller.availability.opensAt}</span>}
            </span>
          ) : ad.makerBondInsufficient ? (
            <span
              className="px-3 py-1.5 text-xs font-semibold rounded-full bg-warning/10 text-warning border border-warning/20 whitespace-nowrap"
              title="This trader's collateral bond is fully committed right now, so new trades can't start. Check back shortly."
            >
              Maker unavailable
            </span>
          ) : parseFloat(ad.availableAmount) > 0 ? (
            <Link
              href={`/marketplace/listings/${ad.id}`}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                ad.side === 'sell' ? 'bg-green-700 text-white hover:bg-green-800' : 'bg-red-700 text-white hover:bg-red-800'
              }`}
            >
              {ad.side === 'sell' ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
              {ad.side === 'sell' ? `Buy ${ad.coin}` : `Sell ${ad.coin}`}
            </Link>
          ) : (
            <span className="px-3 py-1.5 text-xs font-semibold rounded-full bg-surface-alt text-text-secondary border border-border whitespace-nowrap">
              Sold Out
            </span>
          )}
        </div>

      </div>

      {/* ── Mobile compact layout (mobile only) ──
          Same data as desktop, regrouped into tight rows so ~3 ads fit on one
          phone screen. Nothing is dropped — name, since, all badges, trust
          metrics, activity, coin/network, price, available, limits, window,
          listed age, payment methods (with logos) and the CTA are all here. */}
      <div className="sm:hidden">
        {/* Row 1: identity + action chip */}
        <div className="flex items-start gap-2">
          <Link href={profileHref} onClick={(e) => e.stopPropagation()} className="flex-shrink-0">
            <UserAvatar name={sellerName} avatarUrl={ad.seller?.avatarUrl} size="sm" tier={(ad.seller?.badge ?? 'new') as TraderBadge} />
          </Link>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <Link
                href={profileHref}
                onClick={(e) => e.stopPropagation()}
                className="text-sm font-bold text-text-primary hover:text-primary truncate leading-tight"
              >
                {sellerName}
              </Link>
              {ad.seller?.joinedAt && (
                <span className="text-[10px] text-text-secondary flex-shrink-0">· Since {memberSince(ad.seller.joinedAt)}</span>
              )}
            </div>
            {/* badges */}
            <div className="flex items-center gap-1 flex-wrap mt-0.5">
              {ad.seller?.isMerchant && ad.seller?.merchantId && (
                <Link
                  href={`/merchant/${ad.seller.merchantId}`}
                  onClick={(e) => e.stopPropagation()}
                  className="inline-flex items-center gap-0.5 text-[10px] font-bold text-blue-700 dark:text-blue-300 bg-primary/10 px-1.5 py-0.5 rounded-full"
                >
                  <ShieldCheck size={9} /> Merchant
                </Link>
              )}
              <BadgeChip badge={(ad.seller?.badge ?? 'new') as TraderBadge} />
              {ad.seller?.hasCollateral && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400 bg-success/10 px-1.5 py-0.5 rounded-full">
                  <ShieldCheck size={9} /> Collateral
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <CardDownloadButton cardRef={cardRef} buildFilename={buildFilename} />
            <span className={`flex-shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-full ${chipCls}`}>
              {userAction}
            </span>
          </div>
        </div>

        {/* Row 2: trust metrics + activity */}
        <div className="flex items-center gap-2 text-xs flex-wrap mt-1.5">
          {completionPct !== null && <span className={`font-bold ${completionColor}`}>{completionPct.toFixed(0)}%</span>}
          {rating > 0 && (
            <Link href={`${profileHref}#reviews`} onClick={(e) => e.stopPropagation()} className="flex items-center gap-0.5 text-text-secondary">
              <span className="text-gold">★</span>{rating.toFixed(1)}{totalReviews > 0 && <span className="text-text-secondary ml-0.5">({totalReviews})</span>}
            </Link>
          )}
          <span className="text-text-secondary">{completedTrades} {plural(completedTrades, 'trade')}</span>
          {activity && <span className={`text-[10px] ${activity.cls}`}>· {activity.text}</span>}
          {responseTime && <span className={`text-[10px] ${responseTime.cls}`}>· {responseTime.text}</span>}
        </div>

        {/* Row 3: coin + price */}
        <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-border">
          <div className="flex items-center gap-1.5 min-w-0">
            <EntityLogo type="token" slug="USDT" size="sm" />
            <span className="text-sm font-semibold text-text-primary">{ad.coin}</span>
            <span className="text-[11px] text-text-secondary truncate">· {ad.network}</span>
          </div>
          <div className="text-right flex-shrink-0">
            <p className={`text-lg font-bold leading-none ${priceCls}`}>PKR {Number(ad.price).toLocaleString()}</p>
            <p className="text-[11px] text-text-secondary mt-0.5">{ad.side === 'buy' ? 'Wanted' : 'Avail'} {Number(ad.availableAmount).toFixed(2)} {ad.coin}</p>
          </div>
        </div>

        {/* Row 4: limits + window + listed */}
        <p className="text-[11px] text-text-secondary mt-1.5">
          Limit {Number(ad.minOrder).toLocaleString()}–{Number(ad.maxOrder).toLocaleString()} {ad.coin}
          <span className="mx-1">·</span><Clock size={9} className="inline -mt-0.5" /> {ad.tradeWindow} min
          <span className="mx-1">·</span>Listed {listingAge(ad.createdAt)}
        </p>

        {/* Row 5: payment methods + CTA */}
        <div className="flex items-center justify-between gap-2 mt-2">
          <div className="flex flex-wrap items-center gap-1 min-w-0">
            {methods.length > 0 ? (
              <>
                {methods.slice(0, 2).map((pm) => {
                  const label = canonicalPaymentLabel(pm)
                  return (
                    <span key={pm} className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium ${getPaymentMethodColor(label)}`}>
                      <EntityLogo type={isMobileMethod(label) ? 'payment_method' : 'bank'} slug={label} size="xs" className="flex-shrink-0" />
                      {label}
                    </span>
                  )
                })}
                {methods.length > 2 && (
                  <span className="inline-flex items-center rounded-full px-1.5 py-0.5 text-[11px] font-medium bg-surface-alt text-text-secondary">+{methods.length - 2}</span>
                )}
              </>
            ) : (
              <span className="text-[11px] text-text-secondary">No payment methods</span>
            )}
          </div>
          <div className="flex-shrink-0">
            {ad.seller?.availability && !ad.seller.availability.online ? (
              <span className="px-2.5 py-1.5 text-[11px] font-semibold rounded-full bg-surface-alt text-text-secondary border border-border text-center leading-tight">
                Offline{ad.seller.availability.opensAt && <span className="block text-[10px] font-normal">back {ad.seller.availability.opensAt}</span>}
              </span>
            ) : ad.makerBondInsufficient ? (
              <span className="px-2.5 py-1.5 text-[11px] font-semibold rounded-full bg-warning/10 text-warning border border-warning/20 whitespace-nowrap">Maker unavailable</span>
            ) : parseFloat(ad.availableAmount) > 0 ? (
              <Link
                href={`/marketplace/listings/${ad.id}`}
                className={`px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap inline-flex items-center gap-1.5 ${ad.side === 'sell' ? 'bg-green-700 text-white' : 'bg-red-700 text-white'}`}
              >
                {ad.side === 'sell' ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
                {ad.side === 'sell' ? `Buy ${ad.coin}` : `Sell ${ad.coin}`}
              </Link>
            ) : (
              <span className="px-2.5 py-1.5 text-[11px] font-semibold rounded-full bg-surface-alt text-text-secondary border border-border whitespace-nowrap">Sold Out</span>
            )}
          </div>
        </div>
      </div>
    </div>
  )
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
              {RATE_SOURCE_LABEL[stats.rateSource]}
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
    <div className="max-w-5xl mx-auto px-4 py-8">

      {/* Page header — title on top, full-width Create Listing below on mobile
          (mirrors the CTM market header). Price alerts moved to Settings →
          Notifications. */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-text-primary">USDT Marketplace</h1>
            {/* Search toggle — find a trusted seller/buyer by name */}
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              aria-label="Search by seller name"
              aria-expanded={searchOpen}
              className={`w-11 h-11 sm:w-8 sm:h-8 flex items-center justify-center rounded-lg border transition-colors ${
                searchOpen || filters.seller ? 'border-primary text-primary bg-primary/5' : 'border-border text-text-secondary hover:text-text-primary'
              }`}
            >
              <Search size={16} />
            </button>
          </div>
          <p className="text-text-secondary text-sm">
            {total} {plural(total, 'listing')} available
            {/* Clock text only after mount: the page is server-rendered, so a time here would mismatch on hydrate. */}
            {now !== null && lastOkAt !== null && live.ago && <span> · Checked {live.ago}</span>}
          </p>
        </div>
        <Link href="/create-ad" className="inline-flex items-center justify-center gap-2 bg-primary text-white px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-primary-hover transition-colors">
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
      <div className="grid grid-cols-2 gap-2 mb-6 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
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
          className="col-span-2 sm:w-auto border border-border rounded-lg px-3 py-2 min-h-11 sm:min-h-0 text-sm bg-surface hover:bg-surface-alt text-text-secondary hover:text-text-primary transition-colors"
        >
          Clear
        </button>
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
        <div className="space-y-3">
          {ads.map((ad) => <AdRow key={ad.id} ad={ad} flash={flashIds.has(ad.id)} />)}
        </div>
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
