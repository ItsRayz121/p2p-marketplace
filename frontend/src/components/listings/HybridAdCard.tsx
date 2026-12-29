'use client'
import { useCallback, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import Link from 'next/link'
import { Clock, ShieldCheck } from 'lucide-react'
import { AnchoredMenu } from '@/components/ui/AnchoredMenu'
import { CardDownloadButton } from '@/components/ui/CardDownloadButton'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { BadgeChip, type TraderBadge } from '@/components/ui/TraderLevelCard'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { buildOfferFilename } from '@/lib/cardImageExport'
import { plural } from '@/lib/fmt'
import type { EntityType } from '@/lib/logoRegistry'
import { getPaymentMethodColor } from '@/lib/pkPaymentMethods'
import { cn } from '@/lib/utils'

// The compact ad card shared by the token and USDT markets. It only draws what it is given: each market works out
// its own numbers, units and which action applies. The earlier cards (CtmListingRow, AdRow) stay as they were, for
// viewers who switch back.

export interface CardPayment {
  key: string
  /** On the chip: "UBL", "BEP20". */
  short: string
  /** In the full list and for screen readers: "UBL — United Bank Limited", "USDT BEP20". */
  full: string
  logo: { type: EntityType; slug: string }
  usdt?: boolean
}

export type CardAction =
  | { kind: 'open'; href: string; intent: 'buy' | 'sell'; label: string }
  | { kind: 'blocked'; label: string; note?: string; reason?: string; tone?: 'warning' }

export interface CardMerchant {
  name: string
  avatarUrl?: string | null
  look: Pick<ComponentProps<typeof UserAvatar>, 'equipped' | 'frame'>
  badge: TraderBadge
  /** Null when there is no history to work it out from. */
  completionPct: number | null
  rating: number
  reviews?: number | null
  trades: number
  /** Null when we do not know when they were last here. */
  presence: { online: boolean; text: string } | null
  storeHref?: string | null
}

export interface HybridAdCardProps {
  merchant: CardMerchant
  /** The merchant row opens the profile: a page in the USDT market, a panel in the token market. */
  profile: { href: string } | { onOpen: () => void }
  asset: { name: string; ticker: string; logoUrl?: string | null; href?: string; extra?: ReactNode }
  /** "Available" or, on an ad that buys, "Wanted". */
  amountLabel: string
  amount: string
  limit: string
  prices: { label: string; value: string; title?: string; spoken?: string }[]
  payments: CardPayment[]
  windowMins?: number | null
  /** With nothing behind "+N", use the free space for a "45 min" badge. */
  roomyWindow?: boolean
  action: CardAction
  featured?: boolean
  flash?: boolean
}

const TARGET = 'relative after:absolute after:inset-x-0 after:-inset-y-1 after:content-[""]'
const ACTION = 'flex min-h-10 w-full items-center justify-center rounded-[10px] px-2 py-1 text-center text-sm font-semibold leading-tight lg:min-h-11'
const MAX_CHIPS = 2
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary'

export function HybridAdCard({ merchant: m, profile, asset, amountLabel, amount, limit, prices, payments, windowMins, roomyWindow, action, featured, flash }: HybridAdCardProps) {
  const cardRef = useRef<HTMLElement>(null)
  // The chips show two methods at most; anything beyond is behind "+N".
  const roomy = !!roomyWindow && payments.length > 0 && payments.length <= MAX_CHIPS
  // From tablets up the price column is fixed, so a very long price is set smaller instead of running into the chips.
  const longPrice = prices.some((p) => p.value.length > 8)
  const buildFilename = useCallback(() => buildOfferFilename(asset.ticker, m.name), [asset.ticker, m.name])

  const merchantRow = (
    <>
      <span className="flex min-w-0 max-w-full items-center gap-1.5">
        <span className="relative flex flex-shrink-0">
          <UserAvatar name={m.name} avatarUrl={m.avatarUrl} size="mini" {...m.look} />
          <span
            suppressHydrationWarning
            aria-hidden
            className={cn('absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface', m.presence === null ? 'bg-surface ring-1 ring-inset ring-border-strong' : m.presence.online ? 'bg-emerald-500' : 'bg-slate-400')}
          />
        </span>
        <span className="min-w-0 break-words text-sm font-bold leading-tight text-text-primary underline-offset-2 group-hover:underline">{m.name}</span>
        <BadgeChip badge={m.badge} className="flex-shrink-0 rounded-md px-1.5 [&>svg]:hidden" />
      </span>
      <span suppressHydrationWarning className="sr-only">{m.presence?.text ?? 'Last seen unknown'}.</span>
      <span className="flex flex-1 items-center gap-1.5 whitespace-nowrap text-xs text-text-muted sm:gap-6">
        {m.completionPct !== null && (
          <span className={cn('font-bold', m.completionPct >= 90 ? 'text-emerald-700 dark:text-emerald-400' : m.completionPct >= 70 ? 'text-amber-700 dark:text-amber-400' : 'text-red-700 dark:text-red-400')}>
            {m.completionPct.toFixed(0)}%<span className="sr-only"> completed</span>
          </span>
        )}
        <span className="ml-auto">
        {m.rating > 0 && (
          <span><span aria-hidden>★</span> <span className="sr-only">Rated </span>{m.rating.toFixed(1)}{!!m.reviews && <span className="sr-only"> from {m.reviews} {plural(m.reviews, 'review')}</span>}<span aria-hidden> · </span></span>
        )}
        <span>{m.trades.toLocaleString('en-US')} {plural(m.trades, 'trade')}</span>
        </span>
      </span>
      <span className="sr-only">. View profile</span>
    </>
  )
  const merchantCls = cn('group flex min-h-10 min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1 rounded-lg py-1 text-left', FOCUS)

  const assetName = (
    <>
      <EntityLogo type="token" slug={asset.ticker} logoUrl={asset.logoUrl} size="sm" className="h-[21px] w-[21px]" />
      <span className="min-w-0 break-words">{asset.name}</span>
    </>
  )
  const assetCls = 'flex min-w-0 items-center gap-1.5 text-sm max-[374px]:text-[13px] font-bold leading-tight text-text-primary'

  return (
    <article
      ref={cardRef}
      data-ad-card=""
      aria-label={`${asset.name}, ${m.name}`}
      className={cn(
        'relative rounded-[13px] border border-border bg-surface px-2 pb-1.5 shadow-card transition-[box-shadow,background-color] duration-300 hover:shadow-card-md motion-reduce:transition-none min-[410px]:px-2.5 md:px-4 md:pb-3',
        featured && 'ring-1 ring-amber-300/70',
        flash && 'bg-primary/10',
      )}
    >
      {featured && (
        <span className="absolute right-3 top-0 -translate-y-1/2 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold leading-tight text-amber-700 dark:bg-amber-950 dark:text-amber-300">★ Featured</span>
      )}

      <div className="flex items-center gap-0.5 border-b border-border-subtle">
        {'href' in profile
          ? <Link href={profile.href} className={merchantCls}>{merchantRow}</Link>
          : <button type="button" onClick={profile.onOpen} className={merchantCls}>{merchantRow}</button>}
        {m.storeHref && (
          <Link href={m.storeHref} aria-label={`${m.name}'s merchant page`} title="Merchant" className={cn('flex h-10 w-7 flex-shrink-0 items-center justify-center rounded-lg text-primary', FOCUS)}>
            <ShieldCheck size={16} aria-hidden />
          </Link>
        )}
        <CardDownloadButton cardRef={cardRef} buildFilename={buildFilename} plain className="-mr-1.5" />
      </div>

      {/* Phones: details beside prices, then payments beside the button, so the button is as wide as the prices.
          From tablets up the same four parts sit in fixed columns that line up from one ad to the next. */}
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(6.25rem,auto)] items-center gap-x-2 gap-y-1 pt-1 max-[374px]:grid-cols-[minmax(0,1fr)_minmax(5.25rem,auto)] max-[374px]:gap-x-1.5 [@media(max-width:19rem)]:grid-cols-1 md:grid-cols-[minmax(0,1fr)_7.5rem_15.5rem_7rem] md:gap-x-3 md:pt-2.5 lg:grid-cols-[minmax(0,1fr)_7.5rem_19rem_8.25rem] lg:gap-x-8">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
            {asset.href ? <Link href={asset.href} className={cn(assetCls, 'rounded underline-offset-2 hover:underline', FOCUS)}>{assetName}</Link> : <span className={assetCls}>{assetName}</span>}
            {asset.extra}
          </div>
          <dl className="mt-0.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 text-xs leading-[1.4]">
            <dt className="text-text-muted">{amountLabel}</dt>
            <dd className="break-words font-semibold text-text-primary">{amount}</dd>
            <dt className="text-text-muted">Limit</dt>
            <dd className="break-words font-semibold text-text-primary">{limit}</dd>
          </dl>
        </div>

        <div>
          <dl className="ml-auto grid w-fit grid-cols-[auto_auto] items-baseline gap-x-2 whitespace-nowrap">
            {prices.map((p, i) => (
              <div key={p.label} className="contents">
                <dt className="text-[13px] font-medium text-text-muted">{p.label}</dt>
                <dd title={p.title} className={cn('text-right tracking-[-0.02em] tabular-nums', i === 0 ? 'text-[22px] font-bold leading-[1.15] text-text-primary max-[374px]:text-xl' : 'text-base font-semibold leading-[1.3] text-text-secondary', longPrice && 'md:text-sm lg:text-lg')}>
                  {p.value}{p.spoken && <span className="sr-only"> {p.spoken}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
          <PaymentChips payments={payments} roomy={roomy} />
          {windowMins != null && (
            <span title={`${windowMins}-minute payment window`} className={cn('flex items-center gap-0.5 whitespace-nowrap text-xs font-semibold text-text-muted max-[389px]:text-[11px]', roomy && 'min-h-7 flex-auto justify-center rounded-md bg-surface-alt px-1.5 text-text-secondary md:flex-none')}>
              <Clock size={14} className="flex-shrink-0 max-[374px]:hidden" aria-hidden />
              <span aria-hidden>{roomy ? `${windowMins} min` : `${windowMins}M`}</span>
              <span className="sr-only">{windowMins}-minute payment window</span>
            </span>
          )}
        </div>

        {action.kind === 'open' ? (
          <Link
            href={action.href}
            className={cn(ACTION, TARGET, FOCUS, 'text-white transition-colors focus-visible:ring-offset-2 focus-visible:ring-offset-surface motion-reduce:transition-none', action.intent === 'buy' ? 'bg-[#00805e] hover:bg-[#006b4f]' : 'bg-[#bc3446] hover:bg-[#a12a3a]')}
          >
            {action.label}
          </Link>
        ) : (
          <span title={action.reason} className={cn(ACTION, 'flex-col border text-xs', action.tone === 'warning' ? 'border-warning/30 bg-warning/10 text-amber-800 dark:text-amber-300' : 'border-border bg-surface-alt text-text-secondary')}>
            {action.label}
            {action.note && <span className="text-[11px] font-normal">{action.note}</span>}
            {action.reason && <span className="sr-only">. {action.reason}</span>}
          </span>
        )}
      </div>
    </article>
  )
}

function PaymentChips({ payments, roomy }: { payments: CardPayment[]; roomy: boolean }) {
  const [open, setOpen] = useState(false)
  const moreRef = useRef<HTMLButtonElement>(null)
  const close = useCallback(() => setOpen(false), [])
  if (payments.length === 0) return <span className="text-xs text-text-muted">No payment methods</span>

  // One of each kind when an ad takes both, so rupees and USDT are both visible at a glance.
  const first = payments[0]!
  const second = payments.find((p) => !!p.usdt !== !!first.usdt) ?? payments[1]
  const shown = second ? [first, second] : [first]
  const more = payments.length - shown.length

  return (
    <span className={cn('flex min-w-0 flex-wrap items-center gap-1 max-[374px]:gap-0.5', roomy && 'flex-auto md:flex-none')}>
      {shown.map((p) => (
        <span key={p.key} title={p.full} className={cn('inline-flex min-w-0 items-center gap-0.5 rounded-md px-1 py-1 text-xs font-semibold leading-none max-[389px]:text-[11px] max-[374px]:min-h-6 lg:gap-1 lg:px-1.5', roomy && 'min-h-7 flex-auto justify-center md:flex-none', p.usdt ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : getPaymentMethodColor(p.full))}>
          <EntityLogo {...p.logo} size="xs" className="max-[374px]:hidden" />
          <span aria-hidden className="min-w-0 truncate">{p.short}</span>
          <span className="sr-only">{p.full}</span>
        </span>
      ))}
      {more > 0 && (
        <>
          <button
            ref={moreRef}
            type="button"
            aria-label={`Show all ${payments.length} payment methods`}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className={cn('relative rounded-md bg-surface-alt px-1.5 py-1.5 text-xs font-semibold leading-none text-text-secondary max-[374px]:px-1 max-[389px]:text-[11px] after:absolute after:-inset-x-1 after:-inset-y-2.5 after:content-[""] hover:text-text-primary', FOCUS)}
          >
            +{more}
          </button>
          <AnchoredMenu anchorRef={moreRef} open={open} onClose={close} width={224} desiredMaxH={320}>
            <ul aria-label="Payment methods" className="max-h-[inherit] space-y-2 overflow-y-auto rounded-xl border border-border bg-surface p-3 text-sm text-text-primary shadow-card-lg">
              {payments.map((p) => (
                <li key={p.key} className="flex items-center gap-2"><EntityLogo {...p.logo} size="xs" /><span className="min-w-0">{p.full}</span></li>
              ))}
            </ul>
          </AnchoredMenu>
        </>
      )}
    </span>
  )
}
