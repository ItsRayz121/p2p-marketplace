'use client'
import { useCallback, useRef } from 'react'
import Link from 'next/link'
import type { MarketRateToken } from '@/lib/api'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { avatarLook, type AvatarStats } from '@/lib/shopBadges'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { traderDisplayName } from '@/lib/traderName'
import { BadgeChip } from '@/components/ui/TraderLevelCard'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { getPaymentMethodColor, PK_MOBILE_METHODS, cleanPaymentLabels } from '@/lib/pkPaymentMethods'
import { ctmUsdtMethodLabel, ctmUsdtMethodLogo, pickableUsdtMethods } from '@/lib/ctmUsdtMethods'
import { CardDownloadButton } from '@/components/ui/CardDownloadButton'
import { buildOfferFilename } from '@/lib/cardImageExport'
import { ShieldCheck, Clock, BadgeCheck, ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { plural } from '@/lib/fmt'

// The CTM listing card, used by the CTM page and the homepage's Top offers. The homepage is rendered on the
// server first, so numbers use a fixed locale and "x ago" texts may differ from the browser's.

export interface CtmListing {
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
      tradeStats?: (AvatarStats & { badge: string; completionRate: string }) | null
    }
  }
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
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}

/** Compact USDT formatting — more precision for sub-dollar token values. */
function fmtUsdt(n: number): string {
  const max = n !== 0 && Math.abs(n) < 1 ? 6 : 2
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: max })
}

// ─── Listing Card ─────────────────────────────────────────────────────────────

export function CtmListingRow({
  listing,
  marketRate,
  usdtPkr,
  onViewMerchant,
}: {
  listing: CtmListing
  marketRate?: MarketRateToken
  usdtPkr: number | null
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
  const usdtMethods = pickableUsdtMethods(listing.usdtPaymentMethods)

  const isSell    = listing.side === 'sell'
  const accentCls = isSell ? 'border-l-emerald-500' : 'border-l-blue-500'
  const chipCls   = isSell ? 'bg-emerald-500/10 text-emerald-600' : 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
  const priceCls  = isSell ? 'text-emerald-600' : 'text-blue-600 dark:text-blue-400'

  const price  = Number(listing.pricePerUnit)
  const minTok = Number(listing.minOrderTokens)
  const maxTok = Number(listing.maxOrderTokens)

  // This listing's OWN PKR price at the platform USDT rate, the rate a USDT-paid
  // trade is charged at. Not a token-wide average: each listing has its own price.
  const usdtRate = usdtPkr ? price / usdtPkr : null
  const pkrRate  = isSell ? marketRate?.sellPricePkr ?? null : marketRate?.buyPricePkr ?? null

  const soldOut = !(Number(listing.availableAmount) > 0)

  const openProfile = () => onViewMerchant(user.id)

  const cardRef = useRef<HTMLDivElement>(null)
  const buildFilename = useCallback(() => buildOfferFilename(sym, displayName), [sym, displayName])

  return (
    <div ref={cardRef} className={`bg-surface shadow-card border border-border rounded-xl p-3 hover:shadow-card-md transition-shadow border-l-4 ${accentCls}`}>
      {/* ── Desktop layout: its columns need about 900px, so tablets get the phone layout ── */}
      <div className="hidden lg:flex lg:flex-row lg:items-center gap-3">

        {/* ── 1. TRADER IDENTITY (first & most prominent) ── */}
        <div className="sm:w-48 flex-shrink-0">
          {/* Avatar + name row */}
          <div className="flex items-center gap-2 mb-1.5">
            <button type="button" onClick={openProfile} className="flex-shrink-0 cursor-pointer">
              <UserAvatar name={displayName} avatarUrl={user.avatarUrl} size="sm" {...avatarLook(user.tradeStats)} />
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
              <span suppressHydrationWarning className={`text-[10px] ${activity.cls}`}>{activity.text}</span>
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
            <span>PKR {price.toLocaleString('en-US')}</span>
            {usdtRate !== null && <span className="text-base">· ≈ {fmtUsdt(usdtRate)} USDT</span>}
          </p>
          <p className="text-xs text-text-muted">per {sym}</p>
          <p className="text-xs text-text-muted mt-0.5">
            <span className="font-medium">{listing.side === 'buy' ? 'Wanted' : 'Available'}:</span>{' '}
            {Number(listing.availableAmount).toLocaleString('en-US')} {sym}
          </p>

          {/* Market PKR reference — shown when it adds info beyond the listing price. */}
          {pkrRate !== null && (
            <p className="text-[11px] text-text-muted/80 mt-0.5">Market ≈ PKR {pkrRate.toLocaleString('en-US', { maximumFractionDigits: 2 })}</p>
          )}

          {age && <p suppressHydrationWarning className="text-xs text-text-muted/60 mt-0.5">Listed {age}</p>}
        </div>

        {/* ── 3. ORDER LIMIT (tokens + PKR equivalent) ── */}
        <div className="sm:w-40 flex-shrink-0">
          <p className="text-xs text-text-muted">Order Limit</p>
          <p className="text-sm font-medium text-text-primary">
            {minTok.toLocaleString('en-US')} – {maxTok.toLocaleString('en-US')} {sym}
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
        ) : soldOut ? (
          <span className="flex-shrink-0 px-3 py-1.5 text-xs font-semibold rounded-full bg-surface-alt text-text-secondary border border-border whitespace-nowrap">Sold Out</span>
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
      <div className="lg:hidden">
        {/* Row 1: identity + action chip */}
        <div className="flex items-start gap-2">
          <button type="button" onClick={openProfile} className="flex-shrink-0 cursor-pointer">
            <UserAvatar name={displayName} avatarUrl={user.avatarUrl} size="sm" {...avatarLook(user.tradeStats)} />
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
          {activity && <span suppressHydrationWarning className={`text-[10px] ${activity.cls}`}>· {activity.text}</span>}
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
              PKR {price.toLocaleString('en-US')}
              {usdtRate !== null && <span className="text-[11px] font-semibold"> · ≈ {fmtUsdt(usdtRate)} USDT</span>}
            </p>
            <p className="text-[11px] text-text-muted mt-0.5">{listing.side === 'buy' ? 'Wanted' : 'Available'} {Number(listing.availableAmount).toLocaleString('en-US')} {sym}</p>
          </div>
        </div>

        {/* Row 4: limit + window + listed — one line. The PKR-equivalent range is
            dropped as redundant (price already shows PKR + USDT above). */}
        <p suppressHydrationWarning className="text-[11px] text-text-muted mt-1.5">
          Limit {minTok.toLocaleString('en-US')}–{maxTok.toLocaleString('en-US')} {sym}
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
                ) : soldOut ? (
                  <span className="px-2.5 py-1.5 text-[11px] font-semibold rounded-full bg-surface-alt text-text-secondary border border-border whitespace-nowrap">Sold Out</span>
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
