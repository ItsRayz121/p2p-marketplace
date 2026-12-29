'use client'
import type { ComponentProps } from 'react'
import { ShieldCheck } from 'lucide-react'
import { HybridAdCard, type CardPayment } from '@/components/listings/HybridAdCard'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { fmtQty } from '@/lib/adFormat'
import { useAdLayout } from '@/lib/adLayout'
import { activeLabel } from '@/lib/onlineStatus'
import { canonicalPaymentLabel, isMobileMethod, isOpaqueId, shortMethodLabel } from '@/lib/pkPaymentMethods'
import { avatarLook } from '@/lib/shopBadges'
import { traderDisplayName } from '@/lib/traderName'
import { AdRow } from './AdRow'

type Props = ComponentProps<typeof AdRow>

/** A USDT ad, in the layout this viewer chose. */
export function UsdtAdCard(props: Props) {
  return useAdLayout() === 'legacy' ? <AdRow {...props} /> : <UsdtHybridCard {...props} />
}

function UsdtHybridCard({ ad, flash }: Props) {
  const { seller } = ad
  const stats = seller?.tradeStats
  const activity = activeLabel(seller?.lastSeenAt ?? null, true)
  const reply = stats?.avgResponseMinutes
  const away = seller?.availability && !seller.availability.online ? seller.availability : null

  const payments: CardPayment[] = (ad.paymentMethods ?? []).filter((pm) => !isOpaqueId(pm)).map((pm) => {
    const full = canonicalPaymentLabel(pm)
    return { key: pm, short: full === 'Bank Transfer' ? 'Bank' : shortMethodLabel(full), full, logo: { type: isMobileMethod(full) ? 'payment_method' : 'bank', slug: full } }
  })

  // The ad's side is the maker's: someone selling is someone you buy from.
  const buying = ad.side === 'sell'

  return (
    <HybridAdCard
      flash={flash}
      featured={!!ad.boostedUntil}
      merchant={{
        name: traderDisplayName({ fullName: seller?.fullName, merchantName: seller?.merchantName, username: seller?.username }),
        avatarUrl: seller?.avatarUrl,
        look: avatarLook(seller),
        badge: (seller?.badge ?? 'new') as TraderBadge,
        completionPct: stats?.completionRate != null ? parseFloat(stats.completionRate) * 100 : null,
        rating: parseFloat(stats?.avgRating ?? '0') || 0,
        reviews: stats?.totalReviews,
        trades: stats?.completedTrades ?? 0,
        presence: seller?.lastSeenAt && activity ? { online: activity.text === 'Online now' && !away, text: away ? 'Outside active hours' : activity.text } : null,
        storeHref: seller?.isMerchant && seller.merchantId ? `/merchant/${seller.merchantId}` : null,
      }}
      profile={{ href: `/profile/${seller?.username}` }}
      asset={{
        name: ad.coin,
        ticker: 'USDT',
        extra: (
          <>
            <span className="text-sm font-bold leading-tight text-text-primary max-[374px]:text-[13px]"><span aria-hidden>· </span>{ad.network}</span>
            {seller?.hasCollateral && <span className="inline-flex items-center gap-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"><ShieldCheck size={12} aria-hidden />Collateral</span>}
            {/* A slow reply time is not shown, as before. */}
            {reply != null && reply < 60 && <span title="Usual reply time" className="whitespace-nowrap text-sm font-bold leading-tight text-text-primary max-[374px]:text-[13px]"><span aria-hidden>· </span><span className="sr-only">Usually replies in </span>{reply < 5 ? '<5 min' : `~${Math.round(reply)} min`}</span>}
          </>
        ),
      }}
      amountLabel={buying ? 'Available' : 'Wanted'}
      amount={`${fmtQty(ad.availableAmount)} ${ad.coin}`}
      limit={`${fmtQty(ad.minOrder)}–${fmtQty(ad.maxOrder)} ${ad.coin}`}
      prices={[
        { label: 'PKR', value: Number(ad.price).toLocaleString('en-US'), title: `PKR ${ad.price} per ${ad.coin}` },
        { label: ad.coin, value: '1' },
      ]}
      payments={payments}
      windowMins={ad.tradeWindow}
      action={
        away
          ? { kind: 'blocked', label: 'Offline', note: away.opensAt ? `back ${away.opensAt}` : undefined, reason: 'This trader is outside their active hours. You can trade when they are back.' }
          : ad.makerBondInsufficient
            ? { kind: 'blocked', tone: 'warning', label: 'Maker unavailable', reason: "This trader's collateral bond is fully committed right now, so new trades can't start. Check back shortly." }
            : !(parseFloat(ad.availableAmount) > 0)
              ? { kind: 'blocked', label: 'Sold Out' }
              : { kind: 'open', href: `/marketplace/listings/${ad.id}`, intent: buying ? 'buy' : 'sell', label: `${buying ? 'Buy' : 'Sell'} ${ad.coin}` }
      }
    />
  )
}
