'use client'
import { AddressText } from '@/components/ui/AddressText'
import { Hint } from '@/components/ui/Hint'
import { useState, useCallback, useEffect } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { adminApi } from '@/lib/api'
import { toast } from '@/lib/toast'
import { fmtDate, fmtDateTime, fmtNumber, humanize } from '@/lib/fmt'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Badge } from '@/components/ui/Badge'
import { UserAvatar } from '@/components/ui/UserAvatar'
import { BadgeChip } from '@/components/ui/TraderLevelCard'
import {
  ArrowLeft, Shield, Star, TrendingUp, Users, AlertTriangle, Wallet,
  Scale, ClipboardList, CreditCard, Gavel, Bell, MessageSquareWarning,
  Sparkles, Mail, KeyRound, Copy, Check, ExternalLink,
  ShieldCheck, Link2, Twitter, Instagram, Facebook, Youtube, Send, Globe,
} from 'lucide-react'
import { TradingHoldPanel } from '@/components/admin/TradingHoldPanel'
import { FeatureRestrictionsPanel } from '@/components/admin/FeatureRestrictionsPanel'
import { ModerationPanel, type ModerationStatus } from '@/components/admin/ModerationPanel'
import { AppealCard } from '@/components/admin/AppealCard'
import { KycDocImage } from '@/components/admin/KycDocImage'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import type { TraderBadge } from '@/components/ui/TraderLevelCard'
import { BoxTabs } from '@/components/ui/BoxTabs'

/* eslint-disable @typescript-eslint/no-explicit-any */

type Tab = 'intelligence' | 'overview' | 'trades' | 'wallet' | 'disputes' | 'referrals' | 'payment' | 'kyc' | 'audit' | 'moderation' | 'appeals' | 'notifications' | 'fraud'

// Platform values are free-form display strings (e.g. "Twitter/X", "YouTube")
// — normalize the same way socialLinks.service.ts's normalizePlatform() does
// before mapping to an icon, so aliases and casing don't fall through to Globe.
function socialIconFor(platform: string) {
  const s = (platform || '').toLowerCase().trim()
  if (s === 'x' || s === 'twitter' || s === 'twitter/x') return Twitter
  if (s === 'ig' || s === 'instagram') return Instagram
  if (s === 'fb' || s === 'facebook') return Facebook
  if (s === 'youtube' || s === 'yt') return Youtube
  if (s === 'telegram' || s === 'tg') return Send
  if (s === 'tiktok') return Link2
  return Globe
}

function statusTone(status: string): string {
  const s = status.toLowerCase()
  if (['completed', 'crypto_released', 'delivered', 'credited', 'resolved', 'dispute_resolved'].includes(s)) return 'success'
  if (['cancelled', 'expired', 'rejected', 'failed', 'refunded'].includes(s)) return 'danger'
  if (['disputed', 'open', 'pending'].includes(s)) return 'warning'
  return 'default'
}

function StatCard({ icon: Icon, label, value, sub }: { icon: any; label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-surface p-2.5 shadow-card sm:p-4">
      <div className="flex items-center gap-1.5 text-text-muted">
        <Icon size={14} />
        <p className="truncate text-xs">{label}</p>
      </div>
      <p className="mt-0.5 text-lg font-bold text-text-primary sm:text-xl">{value}</p>
      {sub && <p className="text-xs text-text-muted mt-0.5">{sub}</p>}
    </div>
  )
}

function Section({ title, count, hint, children }: { title: string; count?: number; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
      <div className="flex items-center justify-between border-b border-border px-3 py-2.5 sm:px-5 sm:py-3">
        <h2 className="flex items-center gap-1.5 font-semibold text-text-primary">{title}{hint}</h2>
        {count !== undefined && <span className="text-xs text-text-muted">{count.toLocaleString()}</span>}
      </div>
      {children}
    </div>
  )
}

/** Explorer address links per deposit-address chain family. One EVM HD address
 *  is shared across every EVM chain, so we link the two most-used explorers. */
function explorerLinksFor(chainFamily: string, address: string): Array<{ label: string; href: string }> {
  if (chainFamily === 'EVM') {
    return [
      { label: 'BscScan', href: `https://bscscan.com/address/${address}` },
      { label: 'Etherscan', href: `https://etherscan.io/address/${address}` },
    ]
  }
  if (chainFamily === 'APTOS') {
    return [{ label: 'Aptos Explorer', href: `https://explorer.aptoslabs.com/account/${address}?network=mainnet` }]
  }
  return []
}

function DepositAddressRow({ addr }: { addr: any }) {
  const isAptos = addr.chainFamily === 'APTOS'
  const canScan = addr.chainFamily === 'EVM' || isAptos
  const [copied, setCopied] = useState(false)
  const [balances, setBalances] = useState<any[] | null>(null)
  const [loadingBalances, setLoadingBalances] = useState(false)
  const [sweepTarget, setSweepTarget] = useState<{
    chain: string; chainName: string; asset: string; symbol: string; balance: string
  } | null>(null)
  // Aptos sweep is a whole-address USDT → hot-wallet move (no per-asset choice).
  const [aptosSweepOpen, setAptosSweepOpen] = useState(false)
  const [aptosSweeping, setAptosSweeping] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(addr.address)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { /* clipboard unavailable */ }
  }

  const loadBalances = async () => {
    setLoadingBalances(true)
    try {
      const res = await adminApi.getDepositAddressBalances(addr.id)
      setBalances(res.balances)
    } catch (err: any) {
      toast.error('Balance check failed', err?.message ?? 'Could not read on-chain balances')
    } finally {
      setLoadingBalances(false)
    }
  }

  const doSweep = async () => {
    if (!sweepTarget) return
    try {
      const res = await adminApi.sweepDepositAddress(addr.id, {
        chain: sweepTarget.chain,
        asset: sweepTarget.asset,
        reason: `Admin sweep of ${sweepTarget.symbol} on ${sweepTarget.chainName} from user profile to platform hot wallet`,
      })
      toast.success('Sweep confirmed on-chain', `${res.amount} ${res.symbol} → ${res.destination.slice(0, 10)}… (tx ${res.txHash.slice(0, 12)}…)`)
      setSweepTarget(null)
      void loadBalances()
    } catch (err: any) {
      toast.error('Sweep failed', err?.message ?? 'Unknown error — nothing was moved')
      setSweepTarget(null)
    }
  }

  const doAptosSweep = async () => {
    setAptosSweeping(true)
    try {
      const res: any = await adminApi.sweepDepositAddress(addr.id, {
        chain: 'APT',
        asset: 'USDT',
        reason: 'Admin sweep of Aptos USDT from user profile to platform hot wallet',
      })
      if (res?.status === 'swept') {
        toast.success('Aptos USDT swept', `${res.usdt} USDT → hot wallet${res.txHash ? ` (tx ${String(res.txHash).slice(0, 12)}…)` : ''}`)
      } else {
        toast.info('Nothing swept', `Sweep returned "${res?.status ?? 'unknown'}"${res?.reason ? ` — ${res.reason}` : ''}`)
      }
      setAptosSweepOpen(false)
      void loadBalances()
    } catch (err: any) {
      toast.error('Aptos sweep failed', err?.message ?? 'Unknown error — nothing was moved')
      setAptosSweepOpen(false)
    } finally {
      setAptosSweeping(false)
    }
  }

  const nonzero = (v: string | null | undefined) => !!v && Number(v) > 0

  return (
    <li className="px-3 py-2 text-sm sm:px-5 sm:py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Badge variant="default" size="sm">{addr.chainFamily}</Badge>
        <span className="font-mono text-xs text-text-primary break-all">{addr.address}</span>
        <button
          type="button"
          onClick={copy}
          aria-label="Copy address"
          title="Copy address"
          className="p-1 rounded text-text-muted hover:text-primary hover:bg-surface-alt transition-colors"
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
        {explorerLinksFor(addr.chainFamily, addr.address).map((l) => (
          <a
            key={l.label}
            href={l.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
          >
            {l.label} <ExternalLink size={11} />
          </a>
        ))}
        {canScan && (
          <Button size="sm" variant="secondary" onClick={loadBalances} disabled={loadingBalances}>
            {loadingBalances ? 'Checking…' : balances ? 'Refresh balances' : 'Check balances'}
          </Button>
        )}
        <span className="text-xs text-text-muted ml-auto whitespace-nowrap">since {fmtDate(addr.createdAt)}</span>
      </div>

      {balances && isAptos && (
        <div className="mt-3 rounded-lg border border-border bg-surface-alt/40 px-4 py-2.5 space-y-1.5">
          {balances.map((b: any) => (
            <div key={b.asset} className="flex items-center justify-between gap-3">
              <span className="text-sm text-text-primary">
                {b.balance == null ? '—' : fmtNumber(b.balance)} {b.symbol}
                {b.balance == null && <span className="text-xs text-warning ml-2">read failed</span>}
              </span>
              {b.symbol === 'USDT' && nonzero(b.balance) && (
                <Button size="sm" variant="secondary" onClick={() => setAptosSweepOpen(true)}>
                  Sweep USDT to hot wallet
                </Button>
              )}
            </div>
          ))}
          {balances.every((b: any) => !nonzero(b.balance)) && (
            <p className="text-xs text-text-muted">No APT or USDT on this address right now.</p>
          )}
          <p className="text-[11px] text-text-muted pt-1">
            USDT sweeps auto-fund a small APT gas top-up from the hot wallet first. Does not change the user&apos;s internal balance.
          </p>
        </div>
      )}

      {balances && !isAptos && (
        <div className="mt-3 rounded-lg border border-border bg-surface-alt/40 divide-y divide-border">
          {balances.every((b: any) => !nonzero(b.native) && b.tokens.every((t: any) => !nonzero(t.balance))) && (
            <p className="px-4 py-2.5 text-xs text-text-muted">No on-chain funds found on this address across the scanned chains.</p>
          )}
          {balances.map((b: any) => {
            const rows: Array<{ asset: string; symbol: string; balance: string }> = []
            if (nonzero(b.native)) rows.push({ asset: 'native', symbol: b.nativeSymbol, balance: b.native })
            for (const t of b.tokens) if (nonzero(t.balance)) rows.push({ asset: t.contract, symbol: t.symbol, balance: t.balance })
            if (rows.length === 0 && !b.error) return null
            return (
              <div key={b.chain} className="px-4 py-2.5">
                <p className="text-xs font-medium text-text-secondary">{b.chainName}</p>
                {b.error && <p className="text-xs text-warning mt-0.5">{b.error}</p>}
                {rows.map((r) => (
                  <div key={r.asset} className="flex items-center justify-between gap-3 mt-1.5">
                    <span className="text-sm text-text-primary">{fmtNumber(r.balance)} {r.symbol}</span>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setSweepTarget({ chain: b.chain, chainName: b.chainName, asset: r.asset, symbol: r.symbol, balance: r.balance })}
                    >
                      Sweep to hot wallet
                    </Button>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      )}

      <ConfirmModal
        isOpen={!!sweepTarget}
        onClose={() => setSweepTarget(null)}
        onConfirm={doSweep}
        title="Sweep funds to platform hot wallet?"
        description={sweepTarget
          ? `This sends the full ${fmtNumber(sweepTarget.balance)} ${sweepTarget.symbol} on ${sweepTarget.chainName} from this deposit address to the platform's gas hot wallet (an on-chain transaction; token sweeps may auto-fund a small gas top-up first). It does NOT change the user's internal balance — use the deposit rescan to credit them. This cannot be undone.`
          : ''}
        confirmLabel="Sweep on-chain"
        confirmVariant="danger"
      />

      <ConfirmModal
        isOpen={aptosSweepOpen}
        onClose={() => !aptosSweeping && setAptosSweepOpen(false)}
        onConfirm={doAptosSweep}
        title="Sweep this address's USDT to the Aptos hot wallet?"
        description="This moves the full USDT balance on this Aptos deposit address into the platform's Aptos hot wallet so auto-withdrawals can pay out (an on-chain transaction; it auto-funds a small APT gas top-up from the hot wallet first). It does NOT change the user's internal balance. This cannot be undone."
        confirmLabel={aptosSweeping ? 'Sweeping…' : 'Sweep on-chain'}
        confirmVariant="danger"
      />
    </li>
  )
}

function Empty({ msg }: { msg: string }) {
  return <div className="px-5 py-8 text-center text-sm text-text-muted">{msg}</div>
}

function StatusChips({ rows }: { rows: Array<{ status: string; _count: { status: number } }> }) {
  if (!rows?.length) return <span className="text-xs text-text-muted">No records</span>
  return (
    <div className="flex flex-wrap gap-1.5">
      {rows.map((r) => (
        <Badge key={r.status} variant={statusTone(r.status) as any} size="sm">
          {r.status.replace(/_/g, ' ')}: {r._count.status}
        </Badge>
      ))}
    </div>
  )
}

export default function AdminUserProfilePage() {
  const params = useParams()
  const id = params?.id as string
  const [data, setData] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('intelligence')

  // Badge override + collateral (migrated from the old users-table modal)
  const [badgeValue, setBadgeValue] = useState<TraderBadge>('new')
  const [badgeReason, setBadgeReason] = useState('')
  const [badgeBusy, setBadgeBusy] = useState(false)
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [confirmSeize, setConfirmSeize] = useState(false)

  const fetchProfile = useCallback(async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const res = await adminApi.getUserProfile(id)
      setData(res)
      if (res?.profile?.badge) setBadgeValue(res.profile.badge as TraderBadge)
      setError(null)
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : 'Failed to load user profile')
    } finally {
      if (!silent) setLoading(false)
    }
  }, [id])

  const refresh = useCallback(() => fetchProfile(true), [fetchProfile])

  useEffect(() => { if (id) fetchProfile() }, [id, fetchProfile])

  async function handleBadgeOverride(clear = false) {
    setBadgeBusy(true); setActionMsg(null)
    try {
      await adminApi.overrideBadge(id, clear ? { badge: badgeValue, clearOverride: true } : { badge: badgeValue, ...(badgeReason ? { reason: badgeReason } : {}) })
      setActionMsg({ type: 'ok', text: clear ? 'Badge override cleared — auto-recalculation resumed.' : `Badge set to "${badgeValue}".` })
      setBadgeReason('')
      refresh()
    } catch (err) {
      setActionMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update badge' })
    } finally {
      setBadgeBusy(false)
    }
  }

  async function handleSeize() {
    setActionMsg(null)
    try {
      await adminApi.seizeCollateral(id)
      setConfirmSeize(false)
      setActionMsg({ type: 'ok', text: 'Collateral seized.' })
      refresh()
    } catch (err) {
      setActionMsg({ type: 'err', text: err instanceof Error ? err.message : 'Failed to seize collateral' })
    }
  }

  if (loading) return <LoadingState message="Loading user profile..." />
  if (error || !data) return <ErrorState title={error ?? 'User not found'} onRetry={fetchProfile} />

  const p = data.profile
  const pendingAppeals = (data.appeals ?? []).filter((a: any) => a.status === 'pending' || a.status === 'more_info_requested').length
  const tabs: Array<{ key: Tab; label: string; icon: any; badge?: number }> = [
    { key: 'intelligence', label: 'Intelligence', icon: Sparkles },
    { key: 'overview', label: 'Overview', icon: Shield },
    { key: 'moderation', label: 'Moderation', icon: Gavel },
    { key: 'appeals', label: 'Appeals', icon: MessageSquareWarning, badge: pendingAppeals },
    { key: 'trades', label: 'Trades', icon: TrendingUp },
    { key: 'wallet', label: 'Wallet', icon: Wallet },
    { key: 'disputes', label: 'Disputes & Ratings', icon: Scale },
    { key: 'referrals', label: 'Referrals', icon: Users },
    { key: 'payment', label: 'Payment & Addresses', icon: CreditCard },
    { key: 'kyc', label: 'KYC & Social', icon: ShieldCheck },
    { key: 'fraud', label: 'Fraud History', icon: AlertTriangle, badge: data.fraudFlags?.length ?? 0 },
    { key: 'notifications', label: 'Notifications', icon: Bell },
    { key: 'audit', label: 'Audit', icon: ClipboardList },
  ]

  return (
    <div className="space-y-5">
      <Link href="/admin/users" className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-primary">
        <ArrowLeft size={15} /> Back to Users
      </Link>

      {/* ── Identity header ── */}
      <div className="rounded-xl border border-border bg-surface p-3 shadow-card sm:p-5">
        <div className="flex items-start gap-3">
          <UserAvatar name={p.username} avatarUrl={p.avatarUrl} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <h1 className="min-w-0 truncate text-lg font-bold text-text-primary sm:text-xl">{p.username}</h1>
              {p.countryCode?.length === 2 && (
                <span title={p.country ?? undefined} className="shrink-0 text-sm leading-none">{String.fromCodePoint(0x1f1e6 + (p.countryCode.toUpperCase().charCodeAt(0) - 65), 0x1f1e6 + (p.countryCode.toUpperCase().charCodeAt(1) - 65))}</span>
              )}
              {p.isOnline
                ? <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs text-success"><span className="h-2 w-2 rounded-full bg-success" /> Online</span>
                : <span className="ml-auto shrink-0 text-xs text-text-muted" title={p.lastSeenAt ? fmtDateTime(p.lastSeenAt) : undefined}>{p.lastSeenAt ? `Seen ${fmtDate(p.lastSeenAt)}` : 'Never seen'}</span>}
            </div>
            <p className="truncate text-sm text-text-secondary">{p.email}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {p.role !== 'user' && <Badge variant="default" size="sm">{humanize(p.role)}</Badge>}
              <Badge variant={['verified', 'approved'].includes(p.kycStatus) ? 'success' : 'warning'} size="sm">KYC {(['verified', 'approved'].includes(p.kycStatus) ? humanize(p.kycLevel) : humanize(p.kycStatus)).toLowerCase()}</Badge>
              {p.isMerchant && <Badge variant="info" size="sm"><span className="inline-block max-w-[120px] truncate align-bottom" title={p.merchantName ?? undefined}>{p.merchantName || 'Merchant'}</span></Badge>}
              {p.isCtmMerchant && <Badge variant="info" size="sm">CTM merchant</Badge>}
              {p.badge && <BadgeChip badge={p.badge} badgeLabel={p.badgeLabel} />}
              {(p.moderationStatus === 'permanently_banned' || p.moderationStatus === 'temporarily_banned') && <Badge variant="danger" size="sm">{p.moderationStatus === 'temporarily_banned' ? 'Temp banned' : 'Banned'}</Badge>}
              {p.moderationStatus === 'suspended' && <Badge variant="warning" size="sm">Suspended</Badge>}
              {p.moderationStatus === 'under_review' && <Badge variant="default" size="sm">Under review</Badge>}
            </div>
          </div>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 border-t border-border pt-2 text-xs sm:grid-cols-4">
          {([['Joined', fmtDate(p.createdAt)], ['Country', p.country ?? 'Unknown'], ['IP', p.registrationIp ?? 'Not captured'], ['Code', p.referralCode]] as const).map(([k, v]) => (
            <div key={k} className="flex min-w-0 gap-1.5"><dt className="shrink-0 text-text-muted">{k}</dt><dd className="min-w-0 truncate text-text-primary" title={v ?? undefined}>{v ?? '—'}</dd></div>
          ))}
        </dl>
        {(p.isBanned || p.isSuspended) && p.suspendReason && (
          <p className="mt-2 text-xs text-danger"><span className="font-medium">Why:</span> {p.suspendReason}</p>
        )}
      </div>

      {/* ── Stat cards ── */}
      <div className="grid grid-cols-3 gap-2 md:grid-cols-5 md:gap-3">
        <StatCard icon={Shield} label="Trust Score" value={p.trustScore ?? '—'} />
        <StatCard icon={TrendingUp} label="Completed" value={p.completionRate != null ? `${Math.round(p.completionRate * 100)}%` : '—'} sub={`${p.completedTrades}/${p.totalTrades} trades`} />
        <StatCard icon={Star} label="Avg Rating" value={p.avgRating ?? '—'} sub={`${p.ratingCount} ratings`} />
        <StatCard icon={Users} label="Referrals" value={data.summary.referralCount} />
        <StatCard icon={AlertTriangle} label="Fraud Flags" value={data.fraudFlags?.length ?? 0} />
      </div>

      {/* ── Tabs ── */}
      <BoxTabs>
        <div className="flex flex-wrap gap-1 border-b border-border">
          {tabs.map((t) => (
            <button
              key={t.key}
              aria-current={tab === t.key ? 'page' : undefined}
              onClick={() => setTab(t.key)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 text-sm font-medium border-b-2 transition-colors ${
                tab === t.key ? 'border-primary text-primary' : 'border-transparent text-text-muted hover:text-text-secondary'
              }`}
            >
              <t.icon size={14} /> {t.label}
              {t.badge ? <span className="ml-0.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[10px] font-semibold">{t.badge}</span> : null}
            </button>
          ))}
        </div>
      </BoxTabs>

      {actionMsg && (
        <div className={`px-3 py-2 rounded-lg text-sm border ${actionMsg.type === 'ok' ? 'bg-success/10 border-success/20 text-success' : 'bg-danger/10 border-danger/20 text-danger'}`}>{actionMsg.text}</div>
      )}

      {/* ── Intelligence (the new Quick View) ── */}
      {tab === 'intelligence' && (() => {
        const sumCount = (rows?: Array<{ _count: { status: number } }>) => (rows ?? []).reduce((a, r) => a + (r._count?.status ?? 0), 0)
        const p2pTotal = sumCount(data.summary?.p2pStatus)
        const ctmTotal = sumCount(data.summary?.ctmBuyStatus) + sumCount(data.summary?.ctmSellStatus)
        const gasTotal = sumCount(data.summary?.gasStatus)
        const kycVariant = (s: string) => s === 'approved' ? 'success' : s === 'rejected' ? 'danger' : s === 'pending' ? 'warning' : 'default'
        return (
          <div className="grid lg:grid-cols-2 gap-4">
            {/* Identity & verification */}
            <Section title="Identity & Verification">
              <div className="p-3 sm:p-5 grid grid-cols-2 gap-y-4 gap-x-3 text-sm">
                <div><p className="text-text-muted text-xs">Full name</p><p className="text-text-primary">{p.fullName || '—'}</p></div>
                <div><p className="text-text-muted text-xs">Role</p><Badge variant="default" size="sm">{p.role}</Badge></div>
                <div>
                  <p className="text-text-muted text-xs flex items-center gap-1"><Mail size={11} /> Email verified</p>
                  <Badge variant={p.isEmailVerified ? 'success' : 'warning'} size="sm">{p.isEmailVerified ? 'Yes' : 'No'}</Badge>
                </div>
                <div>
                  <p className="text-text-muted text-xs flex items-center gap-1"><KeyRound size={11} /> 2FA</p>
                  <Badge variant={p.twoFaEnabled ? 'success' : 'default'} size="sm">{p.twoFaEnabled ? 'Enabled' : 'Disabled'}</Badge>
                </div>
                <div><p className="text-text-muted text-xs">KYC</p><Badge variant={kycVariant(p.kycStatus) as any} size="sm">{p.kycStatus} ({p.kycLevel})</Badge></div>
                <div><p className="text-text-muted text-xs">Account status</p>
                  {(p.moderationStatus === 'permanently_banned' || p.moderationStatus === 'temporarily_banned') ? <Badge variant="danger" size="sm">{p.moderationStatus === 'temporarily_banned' ? 'Temp Banned' : 'Banned'}</Badge>
                    : p.moderationStatus === 'suspended' ? <Badge variant="warning" size="sm">Suspended</Badge>
                    : p.moderationStatus === 'under_review' ? <Badge variant="default" size="sm">Under Review</Badge>
                    : <Badge variant="success" size="sm">Active</Badge>}
                </div>
                <div><p className="text-text-muted text-xs">Joined</p><p className="text-text-secondary">{fmtDateTime(p.createdAt)}</p></div>
                <div><p className="text-text-muted text-xs">Reg IP</p><p className="font-mono text-text-secondary text-xs">{p.registrationIp ?? 'Not captured'}</p></div>
              </div>
            </Section>

            {/* Trust & activity snapshot */}
            <Section title="Trust & Activity">
              <div className="p-3 sm:p-5 space-y-4">
                <div className="flex items-center gap-3 flex-wrap">
                  {p.badge && <BadgeChip badge={p.badge} badgeLabel={p.badgeLabel} />}
                  {p.badgeOverride && <span className="text-xs bg-warning/10 text-warning px-2 py-0.5 rounded-full font-medium">Override active</span>}
                  <span className="text-sm text-text-muted">Trust: <strong className="text-text-primary">{p.trustScore ?? '—'}/100</strong></span>
                </div>
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-lg bg-surface-alt p-3"><p className="text-lg font-bold text-text-primary">{p2pTotal}</p><p className="text-xs text-text-muted">P2P trades</p></div>
                  <div className="rounded-lg bg-surface-alt p-3"><p className="text-lg font-bold text-text-primary">{ctmTotal}</p><p className="text-xs text-text-muted">CTM trades</p></div>
                  <div className="rounded-lg bg-surface-alt p-3"><p className="text-lg font-bold text-text-primary">{gasTotal}</p><p className="text-xs text-text-muted">Gas orders</p></div>
                </div>
                <div className="flex flex-wrap gap-4 text-sm">
                  <span className="text-text-muted">Completion: <strong className="text-text-primary">{p.completionRate != null ? `${Math.round(p.completionRate * 100)}%` : '—'}</strong></span>
                  <span className="text-text-muted">Avg rating: <strong className="text-text-primary">{p.avgRating ?? '—'}</strong> ({p.ratingCount})</span>
                  <span className="text-text-muted">Referrals: <strong className="text-text-primary">{data.summary.referralCount}</strong></span>
                  <span className="text-text-muted">Fraud flags: <strong className={data.fraudFlags?.length ? 'text-danger' : 'text-text-primary'}>{data.fraudFlags?.length ?? 0}</strong></span>
                </div>
              </div>
            </Section>

            {/* KYC submissions */}
            <Section title="KYC Submissions" count={data.kycSubmissions?.length}>
              {data.kycSubmissions?.length ? (
                <ul className="divide-y divide-border">
                  {data.kycSubmissions.map((k: any) => (
                    <li key={k.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3 flex items-center justify-between">
                      <div>
                        <p className="text-text-primary capitalize">{k.tier} tier</p>
                        <p className="text-xs text-text-muted">{fmtDate(k.createdAt)}{k.reviewedAt ? ` · reviewed ${fmtDate(k.reviewedAt)}` : ''}</p>
                      </div>
                      <Badge variant={kycVariant(k.status) as any} size="sm">{humanize(k.status)}</Badge>
                    </li>
                  ))}
                </ul>
              ) : <Empty msg="No KYC submissions." />}
            </Section>

            {/* Wallet balances */}
            <Section title="Wallet Balances" count={data.wallets?.length}>
              {data.wallets?.length ? (
                <ul className="divide-y divide-border">
                  {data.wallets.filter((w: any) => Number(w.balance) > 0 || Number(w.lockedBalance) > 0).map((w: any, i: number) => (
                    <li key={i} className="px-3 py-2 text-sm sm:px-5 sm:py-3 flex items-center justify-between">
                      <span className="text-text-secondary">{w.coin} <span className="text-text-muted text-xs">({w.network})</span></span>
                      <span className="text-text-primary font-medium">{fmtNumber(w.balance)}{Number(w.lockedBalance) > 0 ? <span className="text-text-muted text-xs ml-1">+{fmtNumber(w.lockedBalance)} locked</span> : null}</span>
                    </li>
                  ))}
                  {data.wallets.every((w: any) => Number(w.balance) === 0 && Number(w.lockedBalance) === 0) && <Empty msg="All balances are zero." />}
                </ul>
              ) : <Empty msg="No wallets." />}
            </Section>
          </div>
        )
      })()}

      {/* ── Overview ── */}
      {tab === 'overview' && (
        <div className="grid md:grid-cols-3 gap-4">
          <Section title="P2P Trades"><div className="p-3 sm:p-5"><StatusChips rows={data.summary.p2pStatus} /></div></Section>
          <Section title="CTM Trades (Buy)"><div className="p-3 sm:p-5"><StatusChips rows={data.summary.ctmBuyStatus} /></div></Section>
          <Section title="CTM Trades (Sell)"><div className="p-3 sm:p-5"><StatusChips rows={data.summary.ctmSellStatus} /></div></Section>
          <Section title="Gas Orders"><div className="p-3 sm:p-5"><StatusChips rows={data.summary.gasStatus} /></div></Section>
          <Section title="Admin Notes" count={data.adminNotes?.length}>
            {data.adminNotes?.length ? (
              <ul className="divide-y divide-border">
                {data.adminNotes.map((n: any) => (
                  <li key={n.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3">
                    <p className="text-text-secondary">{n.note}</p>
                    <p className="text-xs text-text-muted mt-1">{fmtDateTime(n.createdAt)}</p>
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No admin notes recorded for this user." />}
          </Section>
          <Section title="Fraud Flags" count={data.fraudFlags?.length}>
            {data.fraudFlags?.length ? (
              <ul className="divide-y divide-border">
                {data.fraudFlags.map((f: any) => (
                  <li key={f.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3 flex items-center justify-between gap-2">
                    <span className="text-text-secondary">{f.type ?? f.reason ?? 'Flag'}</span>
                    <Badge variant={statusTone(f.status ?? '') as any} size="sm">{humanize(f.status)}</Badge>
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No fraud flags. Flags appear here when risk checks trip." />}
          </Section>
        </div>
      )}

      {/* ── Trades ── */}
      {tab === 'trades' && (
        <div className="space-y-4">
          <Section title="P2P Trades" count={data.p2pTrades?.length}>
            {data.p2pTrades?.length ? (
              <div className="overflow-x-auto">
                <table className="rec w-full text-sm">
                  <thead className="border-b border-border text-text-muted">
                    <tr><th className="text-left px-4 py-2 font-medium">Ref</th><th className="text-left px-4 py-2 font-medium">Coin</th><th className="text-left px-4 py-2 font-medium">Amount</th><th className="text-left px-4 py-2 font-medium">PKR</th><th className="text-left px-4 py-2 font-medium">Status</th><th className="text-left px-4 py-2 font-medium">Date</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.p2pTrades.map((t: any) => (
                      <tr key={t.id} className="hover:bg-surface-alt/50">
                        <td className="r-8 r-bare r-first px-4 py-2"><Link href={`/admin/trades/${t.id}`} className="text-primary hover:underline font-mono text-xs">{t.orderRef ?? t.id}</Link></td>
                        <td className="r-2 r-bare px-4 py-2 text-text-secondary">{t.coin}</td>
                        <td className="r-3 r-bare px-4 py-2 text-text-primary">{fmtNumber(t.amount)}</td>
                        <td className="r-4 r-bare px-4 py-2 text-text-secondary">{t.fiatAmount ? fmtNumber(t.fiatAmount) : '—'}</td>
                        <td className="r-4 r-bare r-end r-second px-4 py-2"><Badge variant={statusTone(t.status) as any} size="sm">{humanize(t.status)}</Badge></td>
                        <td className="r-3 r-bare r-end px-4 py-2 text-text-muted text-xs whitespace-nowrap">{fmtDate(t.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty msg="No P2P trades. USDT marketplace trades will appear here." />}
          </Section>

          <Section title="CTM Trades" count={data.ctmTrades?.length}>
            {data.ctmTrades?.length ? (
              <div className="overflow-x-auto">
                <table className="rec w-full text-sm">
                  <thead className="border-b border-border text-text-muted">
                    <tr><th className="text-left px-4 py-2 font-medium">Ref</th><th className="text-left px-4 py-2 font-medium">Token</th><th className="text-left px-4 py-2 font-medium">Amount</th><th className="text-left px-4 py-2 font-medium">PKR</th><th className="text-left px-4 py-2 font-medium">Status</th><th className="text-left px-4 py-2 font-medium">Date</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.ctmTrades.map((t: any) => (
                      <tr key={t.id} className="hover:bg-surface-alt/50">
                        <td className="r-8 r-bare r-first px-4 py-2"><Link href={`/admin/ctm/trades/${t.tradeRef}`} className="font-mono text-xs text-primary hover:underline">{t.tradeRef}</Link></td>
                        <td className="r-2 r-bare px-4 py-2 text-text-secondary">{t.token?.symbol ?? '—'}</td>
                        <td className="r-3 r-bare px-4 py-2 text-text-primary">{fmtNumber(t.tokenAmount)}</td>
                        <td className="r-4 r-bare px-4 py-2 text-text-secondary">{fmtNumber(t.fiatAmount)}</td>
                        <td className="r-4 r-bare r-end r-second px-4 py-2"><Badge variant={statusTone(t.status) as any} size="sm">{humanize(t.status)}</Badge></td>
                        <td className="r-3 r-bare r-end px-4 py-2 text-text-muted text-xs whitespace-nowrap">{fmtDate(t.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty msg="No CTM trades. Community token trades will appear here." />}
          </Section>

          <Section title="Gas Orders" count={data.gasOrders?.length}>
            {data.gasOrders?.length ? (
              <div className="overflow-x-auto">
                <table className="rec w-full text-sm">
                  <thead className="border-b border-border text-text-muted">
                    <tr><th className="text-left px-4 py-2 font-medium">Ref</th><th className="text-left px-4 py-2 font-medium">Chain</th><th className="text-left px-4 py-2 font-medium">USD</th><th className="text-left px-4 py-2 font-medium">Status</th><th className="text-left px-4 py-2 font-medium">Date</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.gasOrders.map((o: any) => (
                      <tr key={o.id} className="hover:bg-surface-alt/50">
                        <td className="r-8 r-bare r-first px-4 py-2"><Link href={`/admin/gas/orders/${o.orderRef}`} className="font-mono text-xs text-primary hover:underline">{o.orderRef}</Link></td>
                        <td className="r-5 r-bare px-4 py-2 text-text-secondary">{o.chain}</td>
                        <td className="r-4 r-bare px-4 py-2 text-text-primary">${fmtNumber(o.gasAmountUSD)}</td>
                        <td className="r-4 r-bare r-end r-second px-4 py-2"><Badge variant={statusTone(o.status) as any} size="sm">{humanize(o.status)}</Badge></td>
                        <td className="r-3 r-bare r-end px-4 py-2 text-text-muted text-xs whitespace-nowrap">{fmtDate(o.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty msg="No gas orders. Crypto gas fee orders will appear here." />}
          </Section>
        </div>
      )}

      {/* ── Wallet ── */}
      {tab === 'wallet' && (
        <div className="space-y-4">
          <Section title="Deposit Addresses" count={data.depositAddresses?.length}>
            {data.depositAddresses?.length ? (
              <ul className="divide-y divide-border">
                {data.depositAddresses.map((a: any) => (
                  <DepositAddressRow key={a.id} addr={a} />
                ))}
              </ul>
            ) : <Empty msg="No deposit addresses generated yet — the user hasn't opened the deposit screen." />}
          </Section>

          <Section title="Withdrawals" count={data.withdrawals?.length}>
            {data.withdrawals?.length ? (
              <div className="overflow-x-auto">
                <table className="rec w-full text-sm">
                  <thead className="border-b border-border text-text-muted">
                    <tr><th className="text-left px-4 py-2 font-medium">Ref</th><th className="text-left px-4 py-2 font-medium">Coin</th><th className="text-left px-4 py-2 font-medium">Amount</th><th className="text-left px-4 py-2 font-medium">To</th><th className="text-left px-4 py-2 font-medium">Status</th><th className="text-left px-4 py-2 font-medium">Date</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.withdrawals.map((w: any) => (
                      <tr key={w.id} className="hover:bg-surface-alt/50">
                        <td className="r-8 r-bare r-first px-4 py-2"><Link href={`/admin/withdrawals/${w.id}`} className="font-mono text-xs text-primary hover:underline">{w.orderRef}</Link></td>
                        <td className="r-4 px-4 py-2 text-text-secondary">{w.coin} ({w.network})</td>
                        <td className="r-3 px-4 py-2 text-text-primary">{fmtNumber(w.amount)}</td>
                        <td className="r-5 px-4 py-2 font-mono text-xs text-text-muted"><AddressText short value={w.toAddress} /></td>
                        <td className="r-4 r-bare r-end r-second px-4 py-2"><Badge variant={statusTone(w.status) as any} size="sm">{humanize(w.status)}</Badge></td>
                        <td className="r-hide px-4 py-2 text-text-muted text-xs whitespace-nowrap">{fmtDate(w.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty msg="No withdrawals on record." />}
          </Section>

          <Section title="Deposits" count={data.deposits?.length}>
            {data.deposits?.length ? (
              <div className="overflow-x-auto">
                <table className="rec w-full text-sm">
                  <thead className="border-b border-border text-text-muted">
                    <tr><th className="text-left px-4 py-2 font-medium">Tx</th><th className="text-left px-4 py-2 font-medium">Chain</th><th className="text-left px-4 py-2 font-medium">Asset</th><th className="text-left px-4 py-2 font-medium">Amount</th><th className="text-left px-4 py-2 font-medium">Status</th><th className="text-left px-4 py-2 font-medium">Date</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {data.deposits.map((d: any) => (
                      <tr key={d.id} className="hover:bg-surface-alt/50">
                        <td className="r-4 r-bare r-first px-4 py-2 font-mono text-xs text-text-muted">{d.txHash?.slice(0, 8)}…</td>
                        <td className="r-3 px-4 py-2 text-text-secondary">{d.chain}</td>
                        <td className="r-2 px-4 py-2 text-text-secondary">{d.symbol}</td>
                        <td className="r-3 px-4 py-2 text-text-primary">{fmtNumber(d.amount)}</td>
                        <td className="r-8 r-bare r-end r-second px-4 py-2"><Badge variant={statusTone(d.status) as any} size="sm">{humanize(d.status)}</Badge></td>
                        <td className="r-4 px-4 py-2 text-text-muted text-xs whitespace-nowrap">{fmtDate(d.detectedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty msg="No on-chain deposits detected." />}
          </Section>
        </div>
      )}

      {/* ── Disputes & Ratings ── */}
      {tab === 'disputes' && (
        <div className="space-y-4">
          <Section title="Disputes (P2P + CTM)" count={(data.disputes?.p2p?.length ?? 0) + (data.disputes?.ctm?.length ?? 0)}>
            {(data.disputes?.p2p?.length || data.disputes?.ctm?.length) ? (
              <ul className="divide-y divide-border">
                {[
                  ...data.disputes.p2p.map((d: any) => ({ ...d, refText: d.trade?.orderRef, href: d.trade?.id ? `/admin/trades/${d.trade.id}` : null })),
                  ...data.disputes.ctm.map((d: any) => ({ ...d, refText: d.trade?.tradeRef, href: d.trade?.tradeRef ? `/admin/ctm/trades/${d.trade.tradeRef}` : null })),
                ].map((d: any) => (
                  <li key={d.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm sm:px-5">
                    <span className="flex min-w-0 items-center gap-1">
                      {d.href ? <Link href={d.href} className="min-w-0 truncate font-mono text-[11px] text-primary hover:underline sm:text-xs">{d.refText}</Link> : <span className="font-mono text-xs text-text-muted">Deleted trade</span>}
                      <Hint kind="info" title="This dispute">
                        <p>{humanize(d.reason)}</p>
                        {d.winner && <p>Ruled for the {d.winner}</p>}
                        <p>Opened {fmtDateTime(d.createdAt)}</p>
                      </Hint>
                    </span>
                    <Badge variant={statusTone(d.status) as any} size="sm" className="shrink-0 whitespace-nowrap">{humanize(d.status)}</Badge>
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No disputes involving this user." />}
          </Section>

          <Section title="Ratings Received" count={(data.ratings?.p2p?.length ?? 0) + (data.ratings?.ctm?.length ?? 0)}>
            {(data.ratings?.p2p?.length || data.ratings?.ctm?.length) ? (
              <ul className="divide-y divide-border">
                {[...data.ratings.p2p, ...data.ratings.ctm].map((r: any) => (
                  <li key={r.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3">
                    <div className="flex items-center gap-2">
                      <span className="text-gold">{'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)}</span>
                      <span className="text-xs text-text-muted">{fmtDate(r.createdAt)}</span>
                    </div>
                    {r.comment && <p className="text-text-secondary mt-1">{r.comment}</p>}
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No ratings received yet." />}
          </Section>
        </div>
      )}

      {/* ── Referrals ── */}
      {tab === 'referrals' && (
        <div className="space-y-4">
          {data.referralProgram && (() => {
            const rp = data.referralProgram
            const aff = rp.affiliate
            const socials: Record<string, string> = (aff?.socials && typeof aff.socials === 'object') ? aff.socials : {}
            return (
              <Section title="Referral & Affiliate Program">
                <div className="px-5 py-4 space-y-4">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-text-muted">Referral code</span>
                    <span className="font-mono font-semibold text-text-primary">{rp.referralCode ?? '—'}</span>
                    {rp.referralPct != null && <Badge variant="info" size="sm">{rp.referralPct}% commission</Badge>}
                    {aff ? (
                      <Badge variant={aff.status === 'approved' ? 'success' : aff.status === 'pending' ? 'warning' : aff.status === 'rejected' ? 'danger' : 'default'} size="sm">Affiliate: {humanize(aff.status)}</Badge>
                    ) : <Badge variant="default" size="sm">Not an affiliate</Badge>}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                    <div className="rounded-lg bg-surface-alt p-3"><p className="text-lg font-bold text-text-primary">{rp.referredCount}</p><p className="text-xs text-text-muted">Referred</p></div>
                    <div className="rounded-lg bg-surface-alt p-3"><p className="text-lg font-bold text-text-primary">${rp.totalEarnedUsdt.toFixed(2)}</p><p className="text-xs text-text-muted">Total earned</p></div>
                    <div className="rounded-lg bg-surface-alt p-3"><p className="text-lg font-bold text-success">${rp.availableUsdt.toFixed(2)}</p><p className="text-xs text-text-muted">Available</p></div>
                    <div className="rounded-lg bg-surface-alt p-3"><p className="text-lg font-bold text-text-primary">${rp.withdrawnUsdt.toFixed(2)}</p><p className="text-xs text-text-muted">Withdrawn</p></div>
                  </div>

                  {aff && Object.keys(socials).length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(socials).map(([k, v]) => (
                        <span key={k} className="text-xs bg-surface-alt rounded-full px-2.5 py-0.5 text-text-secondary"><span className="text-text-muted">{k}:</span> {v}</span>
                      ))}
                    </div>
                  )}
                  {aff?.applicantNote && <p className="text-xs text-text-muted italic">“{aff.applicantNote}”</p>}
                  {aff?.status === 'approved' && (
                    <p className="text-xs text-text-muted">Allowance {aff.maxMarginPct}% · min buyer discount {aff.minUserDiscountPct}% · up to {aff.maxLinks} links</p>
                  )}

                  {rp.codes?.length > 0 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-text-secondary">Links / codes</p>
                      {rp.codes.map((c: any) => (
                        <div key={c.id} className="flex items-center justify-between gap-2 text-xs rounded-lg bg-surface-alt px-3 py-2">
                          <span className="font-mono font-semibold text-text-primary">{c.code}{c.label ? <span className="font-sans text-text-muted ml-2">{c.label}</span> : null}</span>
                          <span className="text-text-muted">{c.userDiscountPct > 0 ? `${c.userDiscountPct}% discount · ` : ''}{c.referralPct}% commission · {c.referredCount} referred{c.isActive ? '' : ' · disabled'}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Section>
            )
          })()}
          <Section title="Referred By">
            {data.referredBy ? (
              <div className="px-3 py-2 text-sm sm:px-5 sm:py-3">
                <Link href={`/admin/users/${data.referredBy.id}`} className="text-primary hover:underline font-medium">{data.referredBy.username}</Link>
                <span className="text-text-muted ml-2">{data.referredBy.email}</span>
              </div>
            ) : <Empty msg="This user was not referred by anyone." />}
          </Section>
          <Section title="Invited Users" count={data.summary.referralCount}>
            {data.referrals?.length ? (
              <ul className="divide-y divide-border">
                {data.referrals.map((r: any) => (
                  <li key={r.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3 flex items-center justify-between gap-2">
                    <Link href={`/admin/users/${r.id}`} className="text-primary hover:underline font-medium">{r.username}</Link>
                    <div className="flex items-center gap-2">
                      <Badge variant={r.kycStatus === 'verified' ? 'success' : 'default'} size="sm">{r.kycStatus}</Badge>
                      <span className="text-xs text-text-muted">{fmtDate(r.createdAt)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <Empty msg="This user has not invited anyone yet." />}
          </Section>
        </div>
      )}

      {/* ── Payment & Addresses ── */}
      {tab === 'payment' && (
        <div className="space-y-4">
          <Section title="Saved Payment Methods" count={data.paymentMethods?.length}>
            {data.paymentMethods?.length ? (
              <ul className="divide-y divide-border">
                {data.paymentMethods.map((m: any) => (
                  <li key={m.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-text-primary font-medium">{m.displayName} <span className="text-xs text-text-muted">({m.type})</span></p>
                      <p className="text-xs text-text-muted">{m.accountName} · {m.mobileNumber ?? m.accountNumber ?? m.ibanNumber ?? '—'}</p>
                    </div>
                    {!m.isActive && <Badge variant="default" size="sm">Inactive</Badge>}
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No saved payment methods." />}
          </Section>
          <Section title="Saved Delivery Addresses" count={data.savedAddresses?.length}>
            {data.savedAddresses?.length ? (
              <ul className="divide-y divide-border">
                {data.savedAddresses.map((a: any) => (
                  <li key={a.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3">
                    <p className="text-text-primary font-medium">{a.label} <span className="text-xs text-text-muted">({a.coin} · {a.network})</span></p>
                    <p className="text-xs font-mono text-text-muted break-all">{a.address}</p>
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No saved delivery addresses." />}
          </Section>
        </div>
      )}

      {/* ── KYC & Social ── */}
      {tab === 'kyc' && (
        <div className="space-y-4">
          <Section title="Social Media Links">
            {p.socialLinks?.length ? (
              <div className="px-5 py-3 space-y-2">
                {p.socialLinksPublic && <Badge variant="success" size="sm">Public on profile</Badge>}
                <ul className="divide-y divide-border -mx-5">
                  {p.socialLinks.map((s: any, i: number) => {
                    const Icon = socialIconFor(s.platform)
                    return (
                      <li key={i} className="px-3 py-2 text-sm sm:px-5 sm:py-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Icon size={15} className="text-text-muted shrink-0" />
                          <span className="text-text-primary font-medium capitalize">{s.platform}</span>
                          <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline truncate">{s.url}</a>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {s.verified && <Badge variant="success" size="sm">Verified</Badge>}
                          {s.hidden && <Badge variant="default" size="sm">Hidden</Badge>}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ) : <Empty msg="This user has not added any social media links." />}
          </Section>
          <Section title="KYC Submissions" count={data.kycSubmissions?.length}>
            {data.kycSubmissions?.length ? (
              <ul className="divide-y divide-border">
                {data.kycSubmissions.map((k: any) => (
                  <li key={k.id} className="px-5 py-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={k.status === 'approved' ? 'success' : k.status === 'rejected' ? 'danger' : 'gold'} size="sm">{humanize(k.status)}</Badge>
                        <span className="text-xs text-text-muted uppercase">{k.tier}</span>
                        {k.legalName && <span className="text-sm text-text-primary font-medium">{k.legalName}</span>}
                      </div>
                      <span className="text-xs text-text-muted">Submitted {fmtDate(k.createdAt)}{k.reviewedAt ? ` · Reviewed ${fmtDate(k.reviewedAt)}` : ''}</span>
                    </div>
                    {k.rejectionReason && (
                      <p className="text-xs text-danger bg-danger/5 border border-danger/20 rounded-lg px-3 py-2">Rejected: {k.rejectionReason}</p>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {k.hasFront && <KycDocImage submissionId={k.id} kind="front" label="CNIC Front" />}
                      {k.hasBack && <KycDocImage submissionId={k.id} kind="back" label="CNIC Back" />}
                      {k.hasSelfie && <KycDocImage submissionId={k.id} kind="selfie" label="Selfie" />}
                      {k.hasVideo && <KycDocImage submissionId={k.id} kind="video" label="Video" isVideo />}
                    </div>
                    {k.socialLinks?.length ? (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                        <span>Submitted with KYC:</span>
                        {k.socialLinks.map((s: any, i: number) => (
                          <a key={i} href={s.url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline capitalize">{s.platform}</a>
                        ))}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No KYC submissions on file." />}
          </Section>
        </div>
      )}

      {/* ── Audit ── */}
      {tab === 'audit' && (
        <div className="space-y-4">
          <Section title="Actions Targeting This User" count={data.auditTargetingUser?.length}>
            {data.auditTargetingUser?.length ? (
              <ul className="divide-y divide-border">
                {data.auditTargetingUser.map((a: any) => (
                  <li key={a.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3 flex items-center justify-between gap-2">
                    <span className="min-w-0 text-sm text-text-secondary">{humanize(a.action.toLowerCase())}</span>
                    <span className="shrink-0 text-right text-xs text-text-muted" title={a.ipAddress ? `IP ${a.ipAddress}` : undefined}>{fmtDateTime(a.createdAt)}</span>
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No admin actions have targeted this user." />}
          </Section>
          <Section title="Actions By This User" count={data.auditByUser?.length}>
            {data.auditByUser?.length ? (
              <ul className="divide-y divide-border">
                {data.auditByUser.map((a: any) => (
                  <li key={a.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3 flex items-center justify-between gap-2">
                    <span className="min-w-0 text-sm text-text-secondary">{humanize(a.action.toLowerCase())}{a.targetType ? ` (${humanize(a.targetType).toLowerCase()})` : ''}</span>
                    <span className="shrink-0 text-right text-xs text-text-muted" title={a.ipAddress ? `IP ${a.ipAddress}` : undefined}>{fmtDateTime(a.createdAt)}</span>
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No audit actions recorded for this user (only admins generate audit entries)." />}
          </Section>
        </div>
      )}

      {/* ── Moderation ── */}
      {tab === 'moderation' && (
        <div className="space-y-4">
          <Section title="Enforcement">
            <div className="p-3 sm:p-5">
              <ModerationPanel
                userId={id}
                state={{
                  status: (p.moderationStatus ?? 'active') as ModerationStatus,
                  isBanned: p.isBanned,
                  isSuspended: p.isSuspended,
                  bannedUntil: p.bannedUntil,
                  suspendedUntil: p.suspendedUntil,
                  underReview: p.underReview,
                  banType: p.banType,
                  moderationReason: p.moderationReason ?? p.suspendReason,
                }}
                onChange={refresh}
              />
            </div>
          </Section>
          <Section title="Trading hold" hint={<Hint title="Trading hold"><p>A hold pauses their live ads and blocks posting and new trades. They can still log in, chat and answer a dispute.</p><p>Trusted accounts skip the maker deposit and approval rules, but a hold still applies to them.</p></Hint>}>
            <div className="p-3 sm:p-5">
              <TradingHoldPanel
                userId={id}
                tradingHold={!!p.tradingHold}
                reason={p.tradingHoldReason}
                since={p.tradingHoldSince}
                isTrusted={!!p.isTrusted}
                onChange={refresh}
              />
            </div>
          </Section>
          <Section title="Feature limits" hint={<Hint title="Feature limits"><p>Switches off single features. The user is told about each change and can still log in and use everything else.</p><p>Use a trading hold instead when they must stop posting and trading during a dispute.</p></Hint>}>
            <div className="p-3 sm:p-5">
              <FeatureRestrictionsPanel
                userId={id}
                restricted={p.restrictedFeatures ?? []}
                reason={p.restrictionReason}
                since={p.restrictedAt}
                onChange={refresh}
              />
            </div>
          </Section>
          <Section title="Moderation History" count={data.moderationActions?.length}>
            {data.moderationActions?.length ? (
              <ul className="divide-y divide-border">
                {data.moderationActions.map((m: any) => (
                  <li key={m.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-text-primary">{humanize(m.action)}</span>
                      <span className="text-xs text-text-muted">{m.moderator?.username ?? 'system'} · {fmtDateTime(m.createdAt)}</span>
                    </div>
                    <p className="text-text-secondary text-xs mt-0.5">{humanize(m.previousStatus)} → {humanize(m.newStatus).toLowerCase()}{m.durationLabel ? `, ${m.durationLabel}` : ''}{m.expiresAt ? `, until ${fmtDateTime(m.expiresAt)}` : ''}</p>
                    {m.reason && <p className="text-text-muted text-xs mt-0.5">{m.reason}</p>}
                  </li>
                ))}
              </ul>
            ) : <Empty msg="No moderation actions on record." />}
          </Section>

          {/* Badge override (migrated from the old quick-view modal) */}
          <Section title="Trader Badge Override">
            <div className="p-3 sm:p-5 space-y-3">
              <div className="flex items-center gap-3 flex-wrap">
                {p.badge && <BadgeChip badge={p.badge} badgeLabel={p.badgeLabel} />}
                {p.badgeOverride && <span className="text-xs bg-warning/10 text-warning px-2 py-0.5 rounded-full font-medium">Set by an admin</span>}
                <span className="text-sm text-text-muted">Trust score: <strong className="text-text-primary">{p.trustScore ?? '—'}/100</strong></span>
              </div>
              <div className="flex flex-wrap gap-2 items-end">
                <div>
                  <p className="text-xs text-text-muted mb-1">Override badge</p>
                  <select value={badgeValue} onChange={(e) => setBadgeValue(e.target.value as TraderBadge)} className="px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary">
                    {(['new', 'active', 'trusted', 'top', 'elite'] as TraderBadge[]).map((b) => <option key={b} value={b}>{b.charAt(0).toUpperCase() + b.slice(1)}</option>)}
                  </select>
                </div>
                <div className="flex-1 min-w-32">
                  <p className="text-xs text-text-muted mb-1">Reason (optional)</p>
                  <input type="text" placeholder="e.g. manual review" value={badgeReason} onChange={(e) => setBadgeReason(e.target.value)} className="w-full px-3 py-2 border border-border rounded-lg text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary" />
                </div>
                <Button size="sm" loading={badgeBusy} onClick={() => handleBadgeOverride(false)}>Set Badge</Button>
                {p.badgeOverride && <Button size="sm" variant="ghost" loading={badgeBusy} onClick={() => handleBadgeOverride(true)}>Clear Override</Button>}
              </div>
            </div>
          </Section>

          {/* Collateral enforcement */}
          <Section title="Collateral">
            <div className="p-3 sm:p-5">
                            <Button variant="danger" size="sm" onClick={() => setConfirmSeize(true)}>Seize collateral</Button> <Hint kind="issue" title="Seize collateral">This clears the user’s locked balance and cannot be undone.</Hint>
            </div>
          </Section>
        </div>
      )}

      {/* ── Appeals ── */}
      {tab === 'appeals' && (
        <div className="space-y-4">
          <Section title="Appeals" count={data.appeals?.length}>
            <div className="p-4 space-y-3">
              {data.appeals?.length ? (
                data.appeals.map((a: any) => (
                  <AppealCard key={a.id} appeal={a} showUser={false} onChange={refresh} />
                ))
              ) : <Empty msg="This user has not submitted any appeals." />}
            </div>
          </Section>
        </div>
      )}

      {/* ── Fraud History ── */}
      {tab === 'fraud' && (
        <Section title="Fraud Flags" count={data.fraudFlags?.length}>
          {data.fraudFlags?.length ? (
            <ul className="divide-y divide-border">
              {data.fraudFlags.map((f: any) => (
                <li key={f.id} className="px-3 py-2 text-sm sm:px-5 sm:py-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-text-secondary">{f.reason ?? f.type ?? 'Flag'}</p>
                    {f.actionTaken && <p className="text-xs text-text-muted">Action: {f.actionTaken}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    {f.severity && <Badge variant={f.severity === 'high' ? 'danger' : f.severity === 'medium' ? 'warning' : 'default'} size="sm">{f.severity}</Badge>}
                    <Badge variant={statusTone(f.status ?? '') as any} size="sm">{humanize(f.status)}</Badge>
                    <span className="text-xs text-text-muted">{fmtDate(f.createdAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : <Empty msg="No fraud flags. Flags appear here when risk checks trip." />}
        </Section>
      )}

      {/* ── Notifications ── */}
      {tab === 'notifications' && (
        <Section title="Recent Notifications" count={data.notifications?.length}>
          {data.notifications?.length ? (
            <ul className="divide-y divide-border">
              {data.notifications.map((n: any) => (
                <li key={n.id}>
                  <details className="group px-3 py-2 text-sm sm:px-5">
                    <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <span className="flex items-center gap-2">
                        {!n.isRead && <span title="Unread" className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />}
                        <span className="min-w-0 flex-1 truncate font-medium text-text-primary">{n.title}</span>
                        <span className="shrink-0 text-xs text-text-muted" title={fmtDateTime(n.createdAt)}>{fmtDate(n.createdAt)}</span>
                      </span>
                      <span className="line-clamp-1 text-xs text-text-secondary group-open:line-clamp-none">{n.body}</span>
                    </summary>
                  </details>
                </li>
              ))}
            </ul>
          ) : <Empty msg="No notifications sent to this user yet." />}
        </Section>
      )}

      <ConfirmModal
        isOpen={confirmSeize}
        onClose={() => setConfirmSeize(false)}
        onConfirm={handleSeize}
        title="Seize Collateral"
        description={`Seize all collateral from ${p.email}? This clears their locked balance and cannot be undone.`}
        confirmLabel="Seize Collateral"
        confirmVariant="danger"
      />
    </div>
  )
}
