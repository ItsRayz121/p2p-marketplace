'use client'
import { cosmeticOf } from '@/lib/shopBadges'
import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { dashboardApi, tradesApi, ctmApi, notificationsApi, gasApi } from '@/lib/api'
import type { WalletBalance, Notification } from '@/lib/api'
import { mergeRecentTrades, type RecentTrade } from '@/lib/recentTrades'
import { useAuth } from '@/hooks/useAuth'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { TraderLevelCard, BadgeChip } from '@/components/ui/TraderLevelCard'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { getGasStatus, kycStatusVariant } from '@/lib/tradeStatus'
import { useFitLine } from '@/hooks/useFitLine'
import { cn } from '@/lib/utils'
import { swrGet, swrSet, userKey } from '@/lib/swrCache'
import {
  Fuel,
  ArrowLeftRight,
  Coins,
  Wallet,
  Gift,
  Bell,
  BookUser,
  ShieldCheck,
} from 'lucide-react'
import { AddPhotoPrompt } from '@/components/ui/AddPhotoPrompt'
import { UserAvatar } from '@/components/ui/UserAvatar'

// Tints use the `/10` opacity pattern (same as the navbar dropdown) so each
// colour stays vivid in light mode AND adapts correctly on dark surfaces —
// unlike raw `bg-blue-100` etc., which render as a fixed pale colour in dark mode.
// Order requested: Wallet · Address Book · Gas · USDT Market · CTM · Referral.
// (My Trades intentionally dropped — reachable via bottom nav + dropdown.)
const QUICK_ACTIONS = [
  { href: '/wallet',        label: 'Wallet & Payment Methods', Icon: Wallet,         iconCls: 'text-cyan-500',    bgCls: 'bg-cyan-500/10'    },
  { href: '/address-book',  label: 'Address Book', Icon: BookUser,       iconCls: 'text-violet-500',  bgCls: 'bg-violet-500/10'  },
  { href: '/gas',           label: 'Gas Fees',     Icon: Fuel,           iconCls: 'text-amber-500',   bgCls: 'bg-amber-500/10'   },
  { href: '/marketplace',   label: 'USDT Market',  Icon: ArrowLeftRight, iconCls: 'text-blue-500',    bgCls: 'bg-blue-500/10'    },
  { href: '/ctm',           label: 'CTM Tokens',   Icon: Coins,          iconCls: 'text-pink-500',    bgCls: 'bg-pink-500/10'    },
  { href: '/referral',      label: 'Referral',     Icon: Gift,           iconCls: 'text-emerald-500', bgCls: 'bg-emerald-500/10' },
]

// ─── Types ────────────────────────────────────────────────────────────────────

interface DashboardSummary {
  wallets: WalletBalance[]
  tradeStats: {
    completedTrades: number
    totalTrades: number
    completionRate: number | null
    totalVolumePKR: string | null
    badge: string | null
    badgeLabel: string | null
    trustScore: number | null
  } | null
  ctmCompletedTrades?: number
  gasCompletedOrders?: number
  crossPlatformCompletionRate?: number | null
}

interface RecentGasOrder {
  orderRef: string
  chain: string
  gasAmountNative: string
  status: string
  createdAt: string
  deliveryTxHash?: string | null
}

const GAS_NATIVE_SYMBOL: Record<string, string> = {
  TRON: 'TRX', BSC: 'BNB', ETH: 'ETH', SOL: 'SOL',
  MATIC: 'POL', ARB: 'ETH', BASE: 'ETH', OP: 'ETH',
  AVAX: 'AVAX', TON: 'TON', SUI: 'SUI', APT: 'APT',
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function computeEffectiveBadge(completedTrades: number, completionRate: number): TraderBadge {
  if (completedTrades >= 500 && completionRate >= 0.98) return 'elite'
  if (completedTrades >= 200 && completionRate >= 0.95) return 'top'
  if (completedTrades >= 50  && completionRate >= 0.90) return 'trusted'
  if (completedTrades >= 5   && completionRate >= 0.80) return 'active'
  return 'new'
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

interface DashboardCache {
  summary: DashboardSummary | null
  recentTrades: RecentTrade[]
  notifications: Notification[]
  gasOrders: RecentGasOrder[]
}
const EMPTY_DASHBOARD_CACHE: DashboardCache = { summary: null, recentTrades: [], notifications: [], gasOrders: [] }

// ─── Page ────────────────────────────────────────────────────────────────────

export default function DashboardPage() {
  const { user } = useAuth()
  // Seed from the last visit so returning users see the dashboard immediately;
  // fetchAll below still refreshes everything in the background.
  const cacheKey = userKey(user?.id, 'dashboard')
  const [cached] = useState(() => swrGet<DashboardCache>(cacheKey))
  const [summary, setSummary] = useState<DashboardSummary | null>(cached?.summary ?? null)
  const [trades, setTrades] = useState<RecentTrade[]>(cached?.recentTrades ?? [])
  const [notifications, setNotifications] = useState<Notification[]>(cached?.notifications ?? [])
  const [gasOrders, setGasOrders] = useState<RecentGasOrder[]>(cached?.gasOrders ?? [])
  const [loading, setLoading] = useState(!cached)
  const [error, setError] = useState<string | null>(null)

  const fetchAll = useCallback(async () => {
    try {
      const [summaryRes, tradesRes, ctmRes, notifRes, gasRes] = await Promise.allSettled([
        dashboardApi.getSummary(),
        tradesApi.getMyTrades({ limit: 5 }),
        ctmApi.getMyTrades({ limit: 5 }),
        notificationsApi.getAll({ limit: 5, unreadOnly: true }),
        gasApi.getOrderHistory({ limit: 3, page: 1 }),
      ])

      const next: DashboardCache = { ...(swrGet<DashboardCache>(cacheKey) ?? EMPTY_DASHBOARD_CACHE) }
      if (summaryRes.status === 'fulfilled') { next.summary = summaryRes.value; setSummary(next.summary) }
      if (tradesRes.status === 'fulfilled' || ctmRes.status === 'fulfilled') {
        next.recentTrades = mergeRecentTrades(
          tradesRes.status === 'fulfilled' ? tradesRes.value.trades ?? [] : null,
          ctmRes.status === 'fulfilled' ? ctmRes.value.trades ?? [] : null,
          next.recentTrades ?? [],
          user?.id,
        )
        setTrades(next.recentTrades)
      }
      if (notifRes.status === 'fulfilled') { next.notifications = notifRes.value.notifications ?? []; setNotifications(next.notifications) }
      if (gasRes.status === 'fulfilled') { next.gasOrders = (gasRes.value.orders ?? []).slice(0, 3) as RecentGasOrder[]; setGasOrders(next.gasOrders) }
      swrSet(cacheKey, next)

    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard')
    } finally {
      setLoading(false)
    }
  }, [cacheKey, user?.id])

  useEffect(() => { fetchAll() }, [fetchAll])

  // Keeps the greeting, KYC level and trader badge on one line at any width.
  const fitRow = useFitLine<HTMLDivElement>(`${user?.kycStatus}|${user?.kycLevel}|${summary?.tradeStats?.completedTrades}|${summary?.crossPlatformCompletionRate ?? user?.tradeStats?.completionRate}`)

  if (loading) return <LoadingState message="Loading dashboard..." />
  if (error) return <ErrorState title={error} onRetry={fetchAll} />

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const displayName = user?.fullName || user?.username || 'Trader'

  const kycStatus = user?.kycStatus ?? 'none'
  const dailyUsed = user?.dailyBuyUsed ?? 0
  const dailyLimit = user?.dailyBuyLimit ?? 0
  const dailyPct = dailyLimit > 0 ? Math.min((dailyUsed / dailyLimit) * 100, 100) : 0

  const emailVerified = user?.isEmailVerified ?? false
  const kycApproved = kycStatus === 'approved'
  // tradeStats.completedTrades is now the unified count (USDT + CTM + Gas)
  const totalCompletedTrades = summary?.tradeStats?.completedTrades ?? 0
  const hasCompletedTrade = totalCompletedTrades > 0

  const crossPlatformCompletionRate =
    summary?.crossPlatformCompletionRate ??
    user?.tradeStats?.completionRate ??
    0

  const effectiveBadge = computeEffectiveBadge(totalCompletedTrades, crossPlatformCompletionRate)

  const onboardingDone = emailVerified && hasCompletedTrade

  const notifIconColor: Record<string, string> = {
    trade:  'text-primary',
    kyc:    'text-warning',
    wallet: 'text-success',
    system: 'text-text-muted',
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      {/* ── 1. Welcome bar ── */}
      <div className="bg-surface rounded-xl border border-border shadow-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
            <UserAvatar name={displayName} avatarUrl={user?.avatarUrl} size="lg" className="flex-shrink-0" tier={effectiveBadge} equipped={user?.tradeStats?.equippedBadge} frame={cosmeticOf(user?.tradeStats?.equippedCosmetics, 'frame')} />
            <div className="min-w-0 flex-1">
              <div ref={fitRow} className="group flex items-center gap-1.5 whitespace-nowrap sm:gap-2">
                <p data-fit-text className="min-w-0 truncate text-xs text-text-muted sm:text-sm">{greeting}</p>
                <Link href="/kyc" className="flex-shrink-0" aria-label={kycStatus === 'approved' ? `KYC level ${user?.kycLevel === 'enhanced' ? 2 : 1} approved` : undefined}>
                  <Badge variant={kycStatusVariant(kycStatus)} size="sm" icon={kycStatus === 'approved' ? ShieldCheck : undefined}>
                    {kycStatus === 'approved'
                      ? <span><span className="group-data-[tight]:hidden">KYC </span>LV{user?.kycLevel === 'enhanced' ? 2 : 1}</span>
                      : `KYC: ${kycStatus.charAt(0).toUpperCase() + kycStatus.slice(1)}`}
                  </Badge>
                </Link>
                <BadgeChip badge={effectiveBadge} collapsible className="flex-shrink-0 group-data-[tight]:px-1 group-data-[tight]:py-1 sm:[&>svg]:block" />
              </div>
              <h1 className="mt-0.5 truncate text-xl font-bold text-text-primary">{displayName}</h1>
            </div>
          </div>
          {(summary?.tradeStats?.totalVolumePKR ?? null) && (
            <div className="flex w-full items-baseline justify-between gap-3 sm:block sm:w-auto sm:text-right">
              <p className="text-xs text-text-muted">Total volume</p>
              <p className="text-lg font-bold text-text-primary sm:text-2xl">PKR {Number(summary!.tradeStats!.totalVolumePKR).toLocaleString()}</p>
            </div>
          )}
          {kycStatus !== 'approved' && (
            <Link href="/kyc">
              <Button size="sm" variant="secondary">Upgrade KYC</Button>
            </Link>
          )}
        </div>
        {dailyLimit > 0 && (
          <div className="mt-2 sm:mt-4">
            <div className="flex justify-between text-xs text-text-muted mb-1">
              <span>Daily trading used</span>
              <span>PKR {dailyUsed.toLocaleString()} / {dailyLimit.toLocaleString()}</span>
            </div>
            <div className="h-2 bg-surface-alt rounded-full overflow-hidden">
              <div
                className="h-full bg-primary rounded-full transition-[width]"
                style={{ width: `${dailyPct}%` }}
              />
            </div>
          </div>
        )}
        <AddPhotoPrompt />
      </div>

      {/* ── 3. Quick Actions ── */}
      <section>
        <h2 className="text-base font-semibold text-text-primary mb-3">Quick Actions</h2>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
          {QUICK_ACTIONS.map(({ href, label, Icon, iconCls, bgCls }) => (
            <Link
              key={href}
              href={href}
              className="flex flex-col items-center gap-2 bg-surface rounded-xl border border-border shadow-card p-4 hover:border-primary/30 hover:shadow-card-md transition text-center group"
            >
              <div className={cn('w-11 h-11 rounded-xl flex items-center justify-center transition-colors', bgCls)}>
                <Icon className={cn('w-5 h-5', iconCls)} aria-hidden />
              </div>
              <span className="text-xs font-medium text-text-secondary group-hover:text-text-primary transition-colors leading-tight">{label}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* ── 4. Recent Trades ── */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold text-text-primary">Recent Trades</h2>
          <Link href="/orders" className="text-xs text-primary hover:underline">View all</Link>
        </div>
        <div className="bg-surface rounded-xl border border-border shadow-card divide-y divide-border">
          {trades.length === 0 ? (
            <p className="text-sm text-text-muted text-center py-6">No trades yet.</p>
          ) : (
            trades.map((t) => (
              <Link key={t.key} href={t.href} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-surface-alt/60 transition-colors">
                {/* Name first (always aligned at the avatar offset) with the
                    status badge stacked beneath it — status labels vary in
                    width, so keeping them out of the name's column is what
                    stops the counterparty names from zig-zagging. */}
                <div className="flex items-center gap-2 min-w-0">
                  <UserAvatar name={t.counterparty} avatarUrl={t.avatarUrl} size="xs" className="flex-shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm text-text-primary truncate">{t.counterparty}</p>
                    <Badge variant={t.status.variant} icon={t.status.icon} size="sm" className="mt-0.5 whitespace-nowrap">{t.status.label}</Badge>
                  </div>
                </div>
                <div className="text-right flex-shrink-0">
                  <p className="text-sm font-medium text-text-primary whitespace-nowrap">{t.amount.toLocaleString(undefined, { maximumFractionDigits: 3 })} {t.symbol}</p>
                  <p className="text-xs text-text-muted">{timeAgo(t.createdAt)}</p>
                </div>
              </Link>
            ))
          )}
        </div>
      </section>

      {/* ── 5. Recent Gas Orders ── */}
      {gasOrders.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-text-primary">Recent Gas Orders</h2>
            <Link href="/gas/orders" className="text-xs text-primary hover:underline">View all</Link>
          </div>
          <div className="bg-surface rounded-xl border border-border shadow-card divide-y divide-border">
            {gasOrders.map((o) => {
              const symbol = GAS_NATIVE_SYMBOL[o.chain] ?? o.chain
              const gs = getGasStatus(o.status)
              return (
                <div key={o.orderRef} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Badge variant={gs.variant} icon={gs.icon} size="sm">{gs.label}</Badge>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-text-primary whitespace-nowrap">
                        {parseFloat(o.gasAmountNative).toFixed(4)} {symbol}
                      </p>
                      <p className="text-xs text-text-muted font-mono truncate">{o.orderRef}</p>
                    </div>
                  </div>
                  <span className="text-xs text-text-muted whitespace-nowrap flex-shrink-0">{timeAgo(o.createdAt)}</span>
                </div>
              )
            })}
          </div>
        </section>
      )}


      {/* ── 7. Trader Badge ── */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold text-text-primary">Your Trader Level</h2>
          <Link href="/levels" className="text-xs text-primary hover:underline">How levels work</Link>
        </div>
        <TraderLevelCard
          badge={effectiveBadge}
          trustScore={user?.tradeStats?.trustScore ?? summary?.tradeStats?.trustScore ?? 0}
          completedTrades={totalCompletedTrades}
          completionRate={crossPlatformCompletionRate}
          kycStatus={kycStatus}
        />
      </section>

      {/* ── 8. Notifications ── */}
      {(notifications ?? []).length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-semibold text-text-primary">Notifications</h2>
            <Link href="/notifications" className="text-xs text-primary hover:underline">View all</Link>
          </div>
          <div className="bg-surface rounded-xl border border-border shadow-card divide-y divide-border">
            {(notifications ?? []).map((n) => (
              <div key={n.id} className="flex items-start gap-3 px-4 py-3">
                <Bell
                  className={`w-4 h-4 mt-0.5 flex-shrink-0 ${notifIconColor[n.type] ?? 'text-text-muted'}`}
                  aria-hidden
                />
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-text-primary">{n.title}</p>
                  <p className="text-xs text-text-muted truncate">{n.body}</p>
                </div>
                <span className="text-xs text-text-muted flex-shrink-0">{timeAgo(n.createdAt)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── 9. Onboarding Checklist ── */}
      {!onboardingDone && (
        <section>
          <div className="bg-surface rounded-xl border border-border shadow-card p-5">
            <h2 className="text-base font-semibold text-text-primary mb-4">Getting Started</h2>
            <div className="space-y-3">
              <ChecklistRow done={emailVerified} label="Verify your email" href="/settings" />
              <ChecklistRow done={kycApproved} label="KYC (optional, only needed to post ads)" href="/kyc" />
              <ChecklistRow done={hasCompletedTrade} label="Complete your first trade" href="/marketplace" />
            </div>
          </div>
        </section>
      )}
    </div>
  )
}

function ChecklistRow({ done, label, href }: { done: boolean; label: string; href: string }) {
  return (
    <div className="flex items-center gap-3">
      <div className={`w-5 h-5 rounded-full flex items-center justify-center flex-shrink-0 ${done ? 'bg-success text-white' : 'border-2 border-border'}`}>
        {done && (
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
          </svg>
        )}
      </div>
      <span className={`text-sm ${done ? 'line-through text-text-muted' : 'text-text-primary'}`}>{label}</span>
      {!done && (
        <Link href={href} className="ml-auto text-xs text-primary hover:underline">
          Go
        </Link>
      )}
    </div>
  )
}
