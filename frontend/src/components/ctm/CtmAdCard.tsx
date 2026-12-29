'use client'
import type { ComponentProps } from 'react'
import { BadgeCheck } from 'lucide-react'
import { HybridAdCard, type CardPayment } from '@/components/listings/HybridAdCard'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { fmtFullRate, fmtQty, fmtTokenRate } from '@/lib/adFormat'
import { useAdLayout } from '@/lib/adLayout'
import { ctmUsdtMethodKind, ctmUsdtMethodLabel, ctmUsdtMethodLogo, pickableUsdtMethods } from '@/lib/ctmUsdtMethods'
import { activeLabel } from '@/lib/onlineStatus'
import { cleanPaymentLabels, isMobileMethod, shortMethodLabel } from '@/lib/pkPaymentMethods'
import { avatarLook } from '@/lib/shopBadges'
import { traderDisplayName } from '@/lib/traderName'
import { CtmListingRow } from './CtmListingRow'

type Props = ComponentProps<typeof CtmListingRow>

/** A community token ad, in the layout this viewer chose. */
export function CtmAdCard(props: Props) {
  return useAdLayout() === 'legacy' ? <CtmListingRow {...props} /> : <CtmHybridCard {...props} />
}

function CtmHybridCard({ listing, usdtPkr, onViewMerchant }: Props) {
  const mp = listing.merchantProfile
  const { user } = mp
  const { token } = listing
  const sym = token.symbol
  const isMerchant = mp.merchant?.status === 'approved'
  const activity = activeLabel(user.lastSeenAt ?? null, true)

  const pkr: CardPayment[] = cleanPaymentLabels(
    listing.resolvedPaymentMethods?.length
      ? listing.resolvedPaymentMethods
      : (listing.paymentMethods ?? []).map((pm) => ({ id: pm, type: 'other', label: pm })),
  ).map((pm) => ({ key: pm.id, short: shortMethodLabel(pm.label), full: pm.label, logo: { type: isMobileMethod(pm.label) ? 'payment_method' : 'bank', slug: pm.label } }))
  const usdt: CardPayment[] = pickableUsdtMethods(listing.usdtPaymentMethods)
    .map((v) => ({ key: `usdt:${v}`, short: v, full: ctmUsdtMethodKind(v) === 'wallet' ? ctmUsdtMethodLabel(v) : `USDT by ${ctmUsdtMethodLabel(v)}`, logo: ctmUsdtMethodLogo(v), usdt: true }))

  // This ad's own price at the platform USDT rate, which is what a trade paid in USDT is charged at.
  const usdtRate = usdtPkr ? Number(listing.pricePerUnit) / usdtPkr : null
  const usdtText = fmtTokenRate(usdtRate)

  // The ad's side is the maker's: someone selling is someone you buy from.
  const buying = listing.side === 'sell'

  return (
    <HybridAdCard
      merchant={{
        name: traderDisplayName({ fullName: user.fullName, merchantName: isMerchant ? mp.merchant?.businessName : null, username: user.username }),
        avatarUrl: user.avatarUrl,
        look: avatarLook(user.tradeStats),
        badge: (user.tradeStats?.badge ?? 'new') as TraderBadge,
        completionPct: mp.totalCtmTrades > 0 ? (mp.completedCtmTrades / mp.totalCtmTrades) * 100 : null,
        rating: parseFloat(mp.ctmAvgRating) || 0,
        trades: mp.completedCtmTrades,
        presence: user.lastSeenAt && activity ? { online: activity.text === 'Online now', text: activity.text } : null,
        storeHref: isMerchant && mp.merchant?.id ? `/merchant/${mp.merchant.id}` : null,
      }}
      profile={{ onOpen: () => onViewMerchant(user.id) }}
      asset={{
        name: token.name,
        ticker: sym,
        logoUrl: token.logoUrl,
        href: `/ctm/tokens/${token.slug}`,
        extra: token.communityVerified ? <span title="Verified token" className="text-success"><BadgeCheck size={14} aria-hidden /><span className="sr-only">Verified token</span></span> : null,
      }}
      amountLabel={buying ? 'Available' : 'Wanted'}
      amount={`${fmtQty(listing.availableAmount)} ${sym}`}
      limit={`${fmtQty(listing.minOrderTokens)}–${fmtQty(listing.maxOrderTokens)} ${sym}`}
      prices={[
        { label: 'PKR', value: fmtTokenRate(listing.pricePerUnit) ?? '—', title: `PKR ${fmtFullRate(Number(listing.pricePerUnit))} per ${sym}`, spoken: `per ${sym}` },
        ...(usdtRate !== null && usdtText !== null
          ? [{ label: 'USDT', value: usdtText, title: `About ${fmtFullRate(usdtRate)} USDT per ${sym}, at the RupChain USDT rate`, spoken: `per ${sym}, estimated at the RupChain USDT rate` }]
          : []),
      ]}
      payments={[...pkr, ...usdt]}
      windowMins={listing.tradeWindowMins}
      roomyWindow
      action={
        listing.makerBondInsufficient
          ? { kind: 'blocked', tone: 'warning', label: 'Maker unavailable', reason: "This trader's collateral bond is fully committed right now, so new trades can't start. Check back shortly." }
          : !(Number(listing.availableAmount) > 0)
            ? { kind: 'blocked', label: 'Sold Out' }
            : { kind: 'open', href: `/ctm/listings/${listing.id}`, intent: buying ? 'buy' : 'sell', label: `${buying ? 'Buy' : 'Sell'} ${sym}` }
      }
    />
  )
}
