'use client'
import { useCallback, useRef } from 'react'
import Link from 'next/link'
import type { MarketplaceAd } from '@/lib/api'
import { getPaymentMethodColor, isMobileMethod, canonicalPaymentLabel, isOpaqueId } from '@/lib/pkPaymentMethods'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { avatarLook } from '@/lib/shopBadges'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { traderDisplayName } from '@/lib/traderName'
import { BadgeChip } from '@/components/ui/TraderLevelCard'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { CardDownloadButton } from '@/components/ui/CardDownloadButton'
import { buildOfferFilename } from '@/lib/cardImageExport'
import { ShieldCheck, Clock, ArrowDownLeft, ArrowUpRight } from 'lucide-react'
import { activeLabel } from '@/lib/onlineStatus'
import { plural } from '@/lib/fmt'

// The USDT listing card, used by the marketplace and the homepage's Top offers. The homepage is rendered on
// the server first, so numbers use a fixed locale and "x ago" texts may differ from the browser's.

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
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export function AdRow({ ad, flash = false }: { ad: MarketplaceAd; flash?: boolean }) {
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
      <div className="hidden lg:flex lg:flex-row lg:items-center gap-3 lg:gap-4">

        {/* ── 1. TRADER IDENTITY (first & most prominent) ── */}
        <div className="sm:w-44 lg:w-52 flex-shrink-0">
          {/* Avatar + name row */}
          <div className="flex items-center gap-2 mb-1.5">
            <Link href={profileHref} onClick={(e) => e.stopPropagation()} className="flex-shrink-0">
              <UserAvatar name={sellerName} avatarUrl={ad.seller?.avatarUrl} size="sm" tier={(ad.seller?.badge ?? 'new') as TraderBadge} {...avatarLook(ad.seller)} />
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
              <span suppressHydrationWarning className={`text-[10px] ${activity.cls}`}>{activity.text}</span>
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
          <p className={`text-xl font-bold ${priceCls}`}>PKR {Number(ad.price).toLocaleString('en-US')}</p>
          <p className="text-xs text-text-secondary mt-0.5">
            {ad.side === 'buy' ? 'Wanted' : 'Available'}: {Number(ad.availableAmount).toLocaleString('en-US', { maximumFractionDigits: 3 })} {ad.coin}
          </p>
          <p suppressHydrationWarning className="text-xs text-text-secondary mt-0.5">Listed {listingAge(ad.createdAt)}</p>
        </div>

        {/* ── 3. LIMITS + WINDOW ── */}
        <div className="sm:w-32 lg:w-40 flex-shrink-0">
          <p className="text-xs text-text-secondary">Order Limit</p>
          <p className="text-sm font-medium text-text-primary">
            {Number(ad.minOrder).toLocaleString('en-US')} – {Number(ad.maxOrder).toLocaleString('en-US')} {ad.coin}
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
      <div className="lg:hidden">
        {/* Row 1: identity + action chip */}
        <div className="flex items-start gap-2">
          <Link href={profileHref} onClick={(e) => e.stopPropagation()} className="flex-shrink-0">
            <UserAvatar name={sellerName} avatarUrl={ad.seller?.avatarUrl} size="sm" tier={(ad.seller?.badge ?? 'new') as TraderBadge} {...avatarLook(ad.seller)} />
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
          {activity && <span suppressHydrationWarning className={`text-[10px] ${activity.cls}`}>· {activity.text}</span>}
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
            <p className={`text-lg font-bold leading-none ${priceCls}`}>PKR {Number(ad.price).toLocaleString('en-US')}</p>
            <p className="text-[11px] text-text-secondary mt-0.5">{ad.side === 'buy' ? 'Wanted' : 'Avail'} {Number(ad.availableAmount).toFixed(2)} {ad.coin}</p>
          </div>
        </div>

        {/* Row 4: limits + window + listed */}
        <p suppressHydrationWarning className="text-[11px] text-text-secondary mt-1.5">
          Limit {Number(ad.minOrder).toLocaleString('en-US')}–{Number(ad.maxOrder).toLocaleString('en-US')} {ad.coin}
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
