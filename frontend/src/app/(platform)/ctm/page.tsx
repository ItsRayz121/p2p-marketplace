'use client'
import { useState, useCallback, useEffect, useRef } from 'react'
import Link from 'next/link'
import { ctmApi, marketplaceApi } from '@/lib/api'
import type { RecentTrade, MarketRateToken } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { traderDisplayName } from '@/lib/traderName'
import { BadgeChip } from '@/components/ui/TraderLevelCard'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { ALL_PAYMENT_METHODS, getPaymentMethodColor, PK_MOBILE_METHODS, cleanPaymentLabels } from '@/lib/pkPaymentMethods'
import { ctmUsdtMethodLabel, ctmUsdtMethodLogo } from '@/lib/ctmUsdtMethods'
import { MerchantProfileModal } from '@/components/ctm/MerchantProfileModal'
import { MarketInsightWidget } from '@/components/ctm/MarketInsightWidget'
import { TokenSelect } from '@/components/ctm/TokenSelect'
import { CardDownloadButton } from '@/components/ui/CardDownloadButton'
import { buildOfferFilename } from '@/lib/cardImageExport'
import { CheckCircle2, ChevronDown, Search, X, TrendingUp, LayoutGrid, Sparkles, ShieldCheck, Clock, BadgeCheck, ArrowDownLeft, ArrowUpRight, Plus } from 'lucide-react'
import { checkAlerts, requestAndNotify } from '@/lib/priceAlerts'
import { toast } from '@/lib/toast'
import { TickerBanner } from '@/components/shared/TickerBanner'
import { tradeTickerItem } from '@/components/shared/tickerItems'
import { plural } from '@/lib/fmt'

const PAYMENT_METHODS = ALL_PAYMENT_METHODS
const PAGE_SIZE = 20

interface CtmToken {
  id: string
  slug: string
  name: string
  symbol: string
  logoUrl?: string
}

interface Listing {
  id: string
  side: string
  pricePerUnit: string
  availableAmount: string
  minOrderTokens: string
  maxOrderTokens: string
  tradeWindowMins?: number
  createdAt?: string
  paymentMethods: string[]
  usdtPaymentMethods?: string[]
  resolvedPaymentMethods?: { id: string; type: string; label: string }[]
  makerBondInsufficient?: boolean
  /** Listing creator has an open dispute against them or is on a trading hold. */
  disputed?: boolean
  token: {
    id: string
    slug: string
    name: string
    symbol: string
    logoUrl?: string
    riskTier: string
    communityVerified?: boolean
    status?: string
  }
  merchantProfile: {
    tier: string
    totalCtmTrades: number
    completedCtmTrades: number
    ctmAvgRating: string
    merchant?: { id: string; status: string; businessName: string | null } | null
    user: {
      id: string
      username: string
      fullName: string | null
      avatarUrl?: string | null
      createdAt?: string | null
      lastSeenAt?: string | null
      tradeStats?: { badge: string; completionRate: string } | null
    }
  }
}

interface CtmStats {
  activeListings: number
  todayTrades: number
  totalTrades: number
  totalTokens: number
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function listingAge(dateStr: string | undefined): string | null {
  if (!dateStr) return null
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1)  return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

function activeLabel(lastSeenAt: string | null | undefined): { text: string; cls: string } | null {
  if (!lastSeenAt) return null
  const diff = Date.now() - new Date(lastSeenAt).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 10)  return { text: 'Online now',          cls: 'text-success' }
  if (mins < 60)  return { text: `Active ${mins}m ago`, cls: 'text-success' }
  const hrs = Math.floor(mins / 60)
  if (hrs < 6)    return { text: `Active ${hrs}h ago`,  cls: 'text-text-muted' }
  if (hrs < 24)   return { text: 'Active today',        cls: 'text-text-muted' }
  const days = Math.floor(hrs / 24)
  if (days <= 3)  return { text: `Active ${days}d ago`, cls: 'text-text-muted' }
  return { text: `Last seen ${days}d ago`, cls: 'text-text-muted' }
}

function memberSince(dateStr: string | null | undefined): string {
  if (!dateStr) return ''
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
}

/** Compact USDT formatting — more precision for sub-dollar token values. */
function fmtUsdt(n: number): string {
  const max = n !== 0 && Math.abs(n) < 1 ? 6 : 2
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: max })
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

// ─── Listing Card ─────────────────────────────────────────────────────────────

function ListingRow({
  listing,
  marketRate,
  usdtRates,
  onViewMerchant,
}: {
  listing: Listing
  marketRate?: MarketRateToken
  usdtRates: { buyRatePkr: number | null; sellRatePkr: number | null }
  onViewMerchant: (id: string) => void
}) {
  const mp = listing.merchantProfile
  const user = mp.user
  const sym = listing.token.symbol

  const rating = parseFloat(mp.ctmAvgRating)
  const trades = mp.completedCtmTrades
  const completionPct = mp.totalCtmTrades > 0 ? (mp.completedCtmTrades / mp.totalCtmTrades) * 100 : null
  const completionColor =
    completionPct === null ? '' :
    completionPct >= 90    ? 'text-success' :
    completionPct >= 70    ? 'text-warning' : 'text-danger'

  const badge = (user.tradeStats?.badge ?? 'new') as TraderBadge
  const isMerchant = mp.merchant?.status === 'approved'
  const activity = activeLabel(user.lastSeenAt)
  const age = listingAge(listing.createdAt)
  const displayName = traderDisplayName({
    fullName: user.fullName,
    merchantName: isMerchant ? mp.merchant?.businessName : null,
    username: user.username,
  })

  const methods = cleanPaymentLabels(
    listing.resolvedPaymentMethods?.length
      ? listing.resolvedPaymentMethods
      : (listing.paymentMethods ?? []).map((pm) => ({ id: pm, type: 'other', label: pm })),
  )
  // USDT rails a listing may also accept (shown as chips alongside PKR methods).
  const usdtMethods = listing.usdtPaymentMethods ?? []

  const isSell    = listing.side === 'sell'
  const accentCls = isSell ? 'border-l-emerald-500' : 'border-l-blue-500'
  const chipCls   = isSell ? 'bg-emerald-500/10 text-emerald-600' : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
  const priceCls  = isSell ? 'text-emerald-600' : 'text-blue-600 dark:text-blue-400'

  const price  = Number(listing.pricePerUnit)
  const minTok = Number(listing.minOrderTokens)
  const maxTok = Number(listing.maxOrderTokens)

  // This listing's OWN PKR price converted with the platform rate matching its
  // OWN side (buy vs. sell carry a real spread) — not a token-wide blended
  // average, so two listings of the same token at different prices no longer
  // show an identical "≈ X USDT" figure.
  const matchingUsdtRatePkr = isSell ? usdtRates.sellRatePkr : usdtRates.buyRatePkr
  const usdtRate = matchingUsdtRatePkr ? price / matchingUsdtRatePkr : null
  const pkrRate  = isSell ? marketRate?.sellPricePkr ?? null : marketRate?.buyPricePkr ?? null

  const openProfile = () => onViewMerchant(user.id)

  const cardRef = useRef<HTMLDivElement>(null)
  const buildFilename = useCallback(() => buildOfferFilename(sym, displayName), [sym, displayName])

  return (
    <div ref={cardRef} className={`bg-surface shadow-card border border-border rounded-xl p-3 hover:shadow-card-md transition-shadow border-l-4 ${accentCls}`}>
      {/* ── Desktop / tablet layout (unchanged) ── */}
      <div className="hidden sm:flex sm:flex-row sm:items-center gap-3">

        {/* ── 1. TRADER IDENTITY (first & most prominent) ── */}
        <div className="sm:w-48 flex-shrink-0">
          {/* Avatar + name row */}
          <div className="flex items-center gap-2 mb-1.5">
            <button type="button" onClick={openProfile} className="flex-shrink-0 cursor-pointer">
              <UserAvatar name={displayName} avatarUrl={user.avatarUrl} size="sm" />
            </button>
            <div className="min-w-0">
              <button
                type="button"
                onClick={openProfile}
                className="text-sm font-bold text-text-primary hover:text-primary hover:underline block truncate leading-tight text-left cursor-pointer"
              >
                {displayName}
              </button>
              {user.createdAt && (
                <p className="text-[10px] text-text-muted leading-tight">Since {memberSince(user.createdAt)}</p>
              )}
            </div>
          </div>

          {/* Merchant + trader badge chips */}
          <div className="flex items-center gap-1 flex-wrap mb-1.5">
            {isMerchant && mp.merchant?.id && (
              <Link
                href={`/merchant/${mp.merchant.id}`}
                className="inline-flex items-center gap-0.5 text-[10px] font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded-full hover:bg-primary/20 transition-colors"
                onClick={(e) => e.stopPropagation()}
              >
                <ShieldCheck size={9} />
                Merchant
              </Link>
            )}
            <BadgeChip badge={badge} />
          </div>

          {/* Trust metrics: completion · rating (clickable) · trades */}
          <div className="flex items-center gap-2 text-xs flex-wrap">
            {completionPct !== null && (
              <span className={`font-bold ${completionColor}`}>{completionPct.toFixed(0)}%</span>
            )}
            {rating > 0 ? (
              <button
                type="button"
                onClick={openProfile}
                className="flex items-center gap-0.5 text-text-muted hover:text-primary transition-colors cursor-pointer"
              >
                <span className="text-gold">★</span>
                {rating.toFixed(1)}
              </button>
            ) : null}
            <button
              type="button"
              onClick={openProfile}
              className="text-text-muted hover:text-primary transition-colors cursor-pointer"
            >
              {trades} {plural(trades, 'trade')}
            </button>
          </div>

          {/* Online status */}
          {activity && (
            <div className="mt-1">
              <span className={`text-[10px] ${activity.cls}`}>{activity.text}</span>
            </div>
          )}
        </div>

        {/* ── 2. TOKEN + PRICE ── */}
        <div className="sm:flex-1">
          <div className="flex items-center gap-2 mb-1">
            <Link href={`/ctm/tokens/${listing.token.slug}`} className="flex items-center gap-2 min-w-0 group" title={`${listing.token.name} market insights`}>
              <EntityLogo type="token" slug={sym} size="md" logoUrl={listing.token.logoUrl} />
              <div className="min-w-0">
                <p className="font-semibold text-text-primary text-sm leading-tight truncate group-hover:text-primary group-hover:underline">{listing.token.name}</p>
                <p className="text-xs text-text-muted">{sym}</p>
              </div>
            </Link>
            <CardDownloadButton cardRef={cardRef} buildFilename={buildFilename} className="ml-1" />
            <span className={`ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full ${chipCls}`}>
              {isSell ? 'BUY' : 'SELL'}
            </span>
          </div>

          {/* "Community Token" badge intentionally omitted — users are already
              inside the Community Token Market, so it's redundant. Keep only the
              Verified badge when applicable. */}
          {listing.token.communityVerified && (
            <div className="flex items-center gap-1 flex-wrap mb-1">
              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-success bg-success/10 px-1.5 py-0.5 rounded-full">
                <BadgeCheck size={9} />
                Verified
              </span>
            </div>
          )}

          {/* PKR + USDT both bold inline so each reads as primary. */}
          <p className={`text-xl font-bold ${priceCls} flex flex-wrap items-baseline gap-x-1.5`}>
            <span>PKR {price.toLocaleString()}</span>
            {usdtRate !== null && <span className="text-base">· ≈ {fmtUsdt(usdtRate)} USDT</span>}
          </p>
          <p className="text-xs text-text-muted">per {sym}</p>
          <p className="text-xs text-text-muted mt-0.5">
            <span className="font-medium">{listing.side === 'buy' ? 'Wanted' : 'Available'}:</span>{' '}
            {Number(listing.availableAmount).toLocaleString()} {sym}
          </p>

          {/* Market PKR reference — shown when it adds info beyond the listing price. */}
          {pkrRate !== null && (
            <p className="text-[11px] text-text-muted/80 mt-0.5">Market ≈ PKR {pkrRate.toLocaleString(undefined, { maximumFractionDigits: 2 })}</p>
          )}

          {age && <p className="text-xs text-text-muted/60 mt-0.5">Listed {age}</p>}
        </div>

        {/* ── 3. ORDER LIMIT (tokens + PKR equivalent) ── */}
        <div className="sm:w-40 flex-shrink-0">
          <p className="text-xs text-text-muted">Order Limit</p>
          <p className="text-sm font-medium text-text-primary">
            {minTok.toLocaleString()} – {maxTok.toLocaleString()} {sym}
          </p>
          {listing.tradeWindowMins != null && (
            <p className="text-xs text-text-muted mt-0.5 flex items-center gap-1">
              <Clock size={10} className="flex-shrink-0" />
              {listing.tradeWindowMins} min window
            </p>
          )}
        </div>

        {/* ── 4. PAYMENT METHODS ──
            Column is ALWAYS rendered (fixed width) so a listing with no payment
            methods leaves this slot blank instead of collapsing the flex row and
            pulling Order Limit / CTA out of alignment with the other rows. */}
        <div className="sm:w-32 flex-shrink-0">
          <p className="text-xs text-text-muted mb-1">Payment</p>
          {methods.length > 0 || usdtMethods.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {methods.slice(0, 2).map((pm) => (
                <span key={pm.id} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${getPaymentMethodColor(pm.label)}`}>
                  <EntityLogo type={PK_MOBILE_METHODS.includes(pm.label) ? 'payment_method' : 'bank'} slug={pm.label} size="xs" className="flex-shrink-0" />
                  {pm.label}
                </span>
              ))}
              {usdtMethods.slice(0, 2).map((m) => (
                <span key={m} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                  <EntityLogo {...ctmUsdtMethodLogo(m)} size="xs" className="flex-shrink-0" />
                  {ctmUsdtMethodLabel(m)}
                </span>
              ))}
              {methods.length + usdtMethods.length > 4 && (
                <span className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium bg-surface-alt text-text-secondary">
                  +{methods.length + usdtMethods.length - 4}
                </span>
              )}
            </div>
          ) : (
            <span className="text-xs text-text-muted/50">—</span>
          )}
        </div>

        {/* ── 5. CTA ── */}
        {listing.makerBondInsufficient ? (
          <span
            className="flex-shrink-0 px-3 py-1.5 text-xs font-semibold rounded-full bg-warning/10 text-warning border border-warning/20"
            title="This trader's collateral bond is fully committed right now, so new trades can't start. Check back shortly."
          >
            Maker unavailable
          </span>
        ) : (
          <Link
            href={`/ctm/listings/${listing.id}`}
            className={`flex-shrink-0 px-4 py-2 rounded-lg text-sm font-semibold transition-colors inline-flex items-center gap-1.5 ${
              isSell ? 'bg-green-600 text-white hover:bg-green-700' : 'bg-red-600 text-white hover:bg-red-700'
            }`}
          >
            {isSell ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
            {isSell ? `Buy ${sym}` : `Sell ${sym}`}
          </Link>
        )}
      </div>

      {/* ── Mobile compact layout (mobile only) ──
          Same data as desktop, regrouped into tight rows so ~3 listings fit on
          one phone screen. Nothing dropped: name, since, badges, trust metrics,
          token/symbol, verified, price, per-unit, available, USDT/PKR estimate,
          order limit (+PKR), window, listed age, payment methods, CTA. */}
      <div className="sm:hidden">
        {/* Row 1: identity + action chip */}
        <div className="flex items-start gap-2">
          <button type="button" onClick={openProfile} className="flex-shrink-0 cursor-pointer">
            <UserAvatar name={displayName} avatarUrl={user.avatarUrl} size="sm" />
          </button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <button type="button" onClick={openProfile} className="text-sm font-bold text-text-primary hover:text-primary truncate leading-tight text-left cursor-pointer">
                {displayName}
              </button>
              {user.createdAt && <span className="text-[10px] text-text-muted flex-shrink-0">· Since {memberSince(user.createdAt)}</span>}
            </div>
            <div className="flex items-center gap-1 flex-wrap mt-0.5">
              {isMerchant && mp.merchant?.id && (
                <Link href={`/merchant/${mp.merchant.id}`} onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-0.5 text-[10px] font-bold text-primary bg-primary/10 px-1.5 py-0.5 rounded-full">
                  <ShieldCheck size={9} /> Merchant
                </Link>
              )}
              <BadgeChip badge={badge} />
            </div>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <CardDownloadButton cardRef={cardRef} buildFilename={buildFilename} />
            <span className={`flex-shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-full ${chipCls}`}>
              {isSell ? 'BUY' : 'SELL'}
            </span>
          </div>
        </div>

        {/* Row 2: trust metrics + activity */}
        <div className="flex items-center gap-2 text-xs flex-wrap mt-1.5">
          {completionPct !== null && <span className={`font-bold ${completionColor}`}>{completionPct.toFixed(0)}%</span>}
          {rating > 0 && (
            <button type="button" onClick={openProfile} className="flex items-center gap-0.5 text-text-muted cursor-pointer">
              <span className="text-gold">★</span>{rating.toFixed(1)}
            </button>
          )}
          <span className="text-text-muted">{trades} {plural(trades, 'trade')}</span>
          {activity && <span className={`text-[10px] ${activity.cls}`}>· {activity.text}</span>}
        </div>

        {/* Row 3: token identity + price — two aligned lines. The logo spans both
            rows on the far left; line 1 pairs the token name with the PKR+USDT
            price (inline, one line), line 2 pairs the symbol with wanted/avail.
            The market-reference rate is intentionally dropped from the mobile card
            to keep it tight — the listing's own price is what matters here. */}
        <div className="flex items-start justify-between gap-2 mt-2 pt-2 border-t border-border">
          <div className="flex items-start gap-1.5 min-w-0">
            <Link href={`/ctm/tokens/${listing.token.slug}`} className="flex-shrink-0 mt-0.5" title={`${listing.token.name} market insights`}>
              <EntityLogo type="token" slug={sym} size="sm" logoUrl={listing.token.logoUrl} />
            </Link>
            <div className="min-w-0">
              <Link href={`/ctm/tokens/${listing.token.slug}`} className="group" title={`${listing.token.name} market insights`}>
                <p className="text-sm font-semibold text-text-primary leading-tight truncate group-hover:text-primary">{listing.token.name}</p>
              </Link>
              <p className="text-[11px] text-text-muted leading-tight flex items-center gap-1 mt-0.5">
                {sym}
                {listing.token.communityVerified && <BadgeCheck size={10} className="text-success" />}
              </p>
            </div>
          </div>
          <div className="text-right flex-shrink-0">
            {/* PKR + USDT on ONE line (both bold so each reads as primary). */}
            <p className={`text-base font-bold leading-tight whitespace-nowrap ${priceCls}`}>
              PKR {price.toLocaleString()}
              {usdtRate !== null && <span className="text-[11px] font-semibold"> · ≈ {fmtUsdt(usdtRate)} USDT</span>}
            </p>
            <p className="text-[11px] text-text-muted mt-0.5">{listing.side === 'buy' ? 'Wanted' : 'Available'} {Number(listing.availableAmount).toLocaleString()} {sym}</p>
          </div>
        </div>

        {/* Row 4: limit + window + listed — one line. The PKR-equivalent range is
            dropped as redundant (price already shows PKR + USDT above). */}
        <p className="text-[11px] text-text-muted mt-1.5">
          Limit {minTok.toLocaleString()}–{maxTok.toLocaleString()} {sym}
          {listing.tradeWindowMins != null && <><span className="mx-1">·</span><Clock size={9} className="inline -mt-0.5" /> {listing.tradeWindowMins} min</>}
          {age && <><span className="mx-1">·</span>Listed {age}</>}
        </p>

        {/* Row 5: payment methods + CTA — kept to a single tight line by showing at
            most one PKR rail + one USDT rail, then a prominent "+N" that stands in
            for the rest (tap the card to see them all). CTA sits alongside. */}
        {(() => {
          const shownPkr = methods.slice(0, 1)
          const shownUsdt = usdtMethods.slice(0, 1)
          const overflow = methods.length + usdtMethods.length - shownPkr.length - shownUsdt.length
          return (
            <div className="flex items-center justify-between gap-2 mt-2">
              <div className="flex items-center gap-1 min-w-0 overflow-hidden">
                {methods.length > 0 || usdtMethods.length > 0 ? (
                  <>
                    {/* PKR chip can shrink + truncate a long label (e.g. "UBL —
                        United Bank Limited") so the USDT chip beside it is never
                        clipped off the row. */}
                    {shownPkr.map((pm) => (
                      <span key={pm.id} className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium min-w-0 ${getPaymentMethodColor(pm.label)}`}>
                        <EntityLogo type={PK_MOBILE_METHODS.includes(pm.label) ? 'payment_method' : 'bank'} slug={pm.label} size="xs" className="flex-shrink-0" />
                        <span className="truncate">{pm.label}</span>
                      </span>
                    ))}
                    {shownUsdt.map((m) => (
                      <span key={m} className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap flex-shrink-0 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                        <EntityLogo {...ctmUsdtMethodLogo(m)} size="xs" className="flex-shrink-0" />
                        {ctmUsdtMethodLabel(m)}
                      </span>
                    ))}
                    {overflow > 0 && (
                      <Link href={`/ctm/listings/${listing.id}`} className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap flex-shrink-0 bg-primary/10 text-primary hover:bg-primary/20 transition-colors">
                        +{overflow} more
                      </Link>
                    )}
                  </>
                ) : (
                  <span className="text-[11px] text-text-muted/50">No payment methods</span>
                )}
              </div>
              <div className="flex-shrink-0">
                {listing.makerBondInsufficient ? (
                  <span className="px-2.5 py-1.5 text-[11px] font-semibold rounded-full bg-warning/10 text-warning border border-warning/20 whitespace-nowrap">Maker unavailable</span>
                ) : (
                  <Link
                    href={`/ctm/listings/${listing.id}`}
                    className={`px-4 py-2 rounded-lg text-sm font-semibold whitespace-nowrap inline-flex items-center gap-1.5 ${isSell ? 'bg-green-600 text-white' : 'bg-red-600 text-white'}`}
                  >
                    {isSell ? <ArrowDownLeft size={15} /> : <ArrowUpRight size={15} />}
                    {isSell ? `Buy ${sym}` : `Sell ${sym}`}
                  </Link>
                )}
              </div>
            </div>
          )
        })()}
      </div>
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
  // Platform USDT buy/sell rate (PKR per USDT) — needed to convert each
  // listing's own PKR price into its matching-direction USDT estimate.
  const [usdtRates, setUsdtRates] = useState<{ buyRatePkr: number | null; sellRatePkr: number | null }>({ buyRatePkr: null, sellRatePkr: null })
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
        setUsdtRates({ buyRatePkr: ratesRes.value.usdt.buyRatePkr, sellRatePkr: ratesRes.value.usdt.sellRatePkr })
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
    <div className="max-w-5xl mx-auto px-4 py-8">

      {/* Page header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-text-primary">Community Token Market</h1>
            {/* Search toggle — find a trusted seller/buyer by name */}
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              aria-label="Search by seller name"
              aria-expanded={searchOpen}
              className={`w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg border transition-colors ${
                searchOpen || seller ? 'border-primary text-primary bg-primary/5' : 'border-border text-text-muted hover:text-text-primary'
              }`}
            >
              <Search size={16} />
            </button>
          </div>
          <p className="text-text-muted text-sm">{total} {plural(total, 'listing')} available</p>
        </div>
        <Link href="/ctm/listings/create" className="inline-flex items-center justify-center gap-2 bg-primary text-white px-4 py-2.5 rounded-xl font-semibold text-sm hover:bg-primary-hover transition-colors">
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
      <div className="grid grid-cols-2 gap-2 mb-6 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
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
          className="col-span-2 w-full sm:w-auto border border-border rounded-lg px-3 py-2 text-sm bg-surface hover:bg-surface-alt text-text-secondary hover:text-text-primary transition-colors"
        >
          Clear
        </button>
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
        <div className="space-y-2">
          {listings.map((l) => (
            <ListingRow key={l.id} listing={l} marketRate={rateMap[l.token.symbol]} usdtRates={usdtRates} onViewMerchant={setProfileUserId} />
          ))}
        </div>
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
        <MerchantProfileModal userId={profileUserId} onClose={() => setProfileUserId(null)} />
      )}

    </div>
  )
}
