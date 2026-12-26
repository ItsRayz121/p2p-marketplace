'use client'
import { useState, useEffect, useCallback } from 'react'
import { airdropApi, type AirdropStatus, type AirdropLedgerEntry, type AirdropRedeemQuote } from '@/lib/api'
import Link from 'next/link'
import { promoGiveawayApi, type OpenCommunityTask, type MyTaskEntry } from '@/lib/promoGiveaway'
import { pointsShopApi, type PointsShopView } from '@/lib/api'
import { platformTaskApi, type UserTasksView, type UserPlatformTask } from '@/lib/platformTasks'
import { PlatformTaskCard } from '@/components/points/PlatformTaskCard'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { toast } from '@/lib/toast'
import { BUBBLE_STYLES, FRAME_STYLES, THEME_STYLES } from '@/lib/shopBadges'
import { Hint } from '@/components/ui/Hint'
import { useAuthStore } from '@/store/auth.store'
import {
  Sparkles,
  ArrowLeftRight,
  Coins,
  Fuel,
  Gift,
  CalendarCheck,
  Users,
  Flame,
  Settings2,
  RotateCcw,
  Rocket,
  Lock,
  Snowflake,
  Wrench,
  Trophy,
  Percent,
  Banknote,
  ListChecks,
  CheckCircle2,
} from 'lucide-react'

const LEVEL_COLORS: Record<string, string> = {
  bronze: 'text-amber-700 bg-amber-700/10',
  silver: 'text-slate-400 bg-slate-400/10',
  gold: 'text-yellow-500 bg-yellow-500/10',
  platinum: 'text-cyan-400 bg-cyan-400/10',
  diamond: 'text-fuchsia-400 bg-fuchsia-400/10',
}

// ─── Source presentation ────────────────────────────────────────────────────
const SOURCE_META: Record<string, { label: string; Icon: React.ElementType; cls: string; bg: string }> = {
  usdt_trade:   { label: 'USDT Trades',            Icon: ArrowLeftRight, cls: 'text-emerald-500', bg: 'bg-emerald-500/10' },
  ctm_trade:    { label: 'Community Token Trades', Icon: Coins,          cls: 'text-cyan-500',    bg: 'bg-cyan-500/10' },
  gas_order:    { label: 'Gas Orders',             Icon: Fuel,           cls: 'text-orange-500',  bg: 'bg-orange-500/10' },
  referral:     { label: 'Referrals',              Icon: Users,          cls: 'text-pink-500',    bg: 'bg-pink-500/10' },
  checkin:      { label: 'Daily Check-in',         Icon: CalendarCheck,  cls: 'text-blue-500',    bg: 'bg-blue-500/10' },
  social:       { label: 'Social Follows',         Icon: Gift,           cls: 'text-fuchsia-500', bg: 'bg-fuchsia-500/10' },
  streak_bonus: { label: 'Streak Bonus',           Icon: Flame,          cls: 'text-red-500',     bg: 'bg-red-500/10' },
  admin_adjust: { label: 'Adjustment',             Icon: Settings2,      cls: 'text-slate-500',   bg: 'bg-slate-400/10' },
  clawback:     { label: 'Reversal',               Icon: RotateCcw,      cls: 'text-slate-500',   bg: 'bg-slate-400/10' },
  redeem:       { label: 'Spent on rewards',      Icon: Banknote,       cls: 'text-emerald-500', bg: 'bg-emerald-500/10' },
}
function sourceMeta(s: string) {
  return SOURCE_META[s] ?? { label: s, Icon: Sparkles, cls: 'text-primary', bg: 'bg-primary/10' }
}

const fmtPoints = (n: number) =>
  (Math.round(n * 100) / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  const days = Math.floor(hrs / 24)
  if (days < 7) return `${days}d ago`
  return new Date(dateStr).toLocaleDateString()
}

// Qualitative milestone band — we deliberately show a PROGRESS BAR, not a precise
// live user count, so a small early number never reads as "dead" or exposes the
// exact listing trigger. (Recommendation from the airdrop design.)
// Hidden for now (kept so it can be switched back on): the "Road to token listing" bar.
const SHOW_MILESTONE = false

function milestoneBand(pct: number): string {
  if (pct >= 100) return 'Milestone reached! 🎉'
  if (pct >= 75) return 'Almost there'
  if (pct >= 50) return 'Gaining traction'
  if (pct >= 25) return 'Building momentum'
  return 'Just getting started'
}

function MilestoneBar({ current, target }: { current: number; target: number }) {
  const pct = target > 0 ? Math.min(100, (current / target) * 100) : 0
  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          <Rocket className="w-4 h-4 text-primary" aria-hidden />
          <span className="text-sm font-semibold text-text-primary">Road to token listing</span>
        </div>
        <span className="text-xs font-medium text-text-muted">{milestoneBand(pct)}</span>
      </div>
      <div className="h-3 w-full rounded-full bg-surface-alt overflow-hidden">
        <div
          className="h-full rounded-full bg-primary transition-[width] duration-700"
          style={{ width: `${Math.max(pct, 2)}%` }}
        />
      </div>
      <p className="mt-2 text-xs text-text-muted">
        We unlock our token milestone as the community grows toward{' '}
        {target.toLocaleString()} members. Keep trading to earn your share.
      </p>
    </div>
  )
}

// ─── Locked / "coming soon" state ─────────────────────────────────────────────
function ComingSoon({ status }: { status: AirdropStatus | null }) {
  return (
    <div className="max-w-2xl mx-auto text-center py-10">
      <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-fuchsia-500/10 mb-5">
        <Sparkles className="w-8 h-8 text-fuchsia-500" aria-hidden />
      </div>
      <h1 className="text-2xl font-black text-text-primary mb-2">RupChain Points — Coming Soon</h1>
      <p className="text-text-secondary mb-6">
        Every trade, gas order, and referral will soon earn you RupChain Points, which
        unlock levels and benefits on the platform. Nothing to do yet, just keep using RupChain.
      </p>
      <div className="flex items-center justify-center gap-2 text-xs text-text-muted mb-8">
        <Lock className="w-3.5 h-3.5" aria-hidden />
        Earning is not live yet
      </div>
      {SHOW_MILESTONE && status && <MilestoneBar current={status.milestone.current} target={status.milestone.target} />}
    </div>
  )
}

// ─── Streak card ──────────────────────────────────────────────────────────────
function StreakCard({ status, onChange }: { status: AirdropStatus; onChange: () => void }) {
  const s = status.streak
  const [busy, setBusy] = useState<'checkin' | 'repair' | 'reset' | null>(null)
  if (!s) return null

  const doCheckin = async () => {
    setBusy('checkin')
    try {
      const r = await airdropApi.checkin()
      toast.success(
        r.alreadyToday ? 'Already checked in today' : `Checked in! ${s.count === 0 ? 'Streak started' : `Day ${r.streak}`}`,
        r.pointsAwarded > 0 ? `+${r.pointsAwarded} points` : undefined,
      )
      onChange()
    } catch (e) {
      toast.error('Check-in failed', e instanceof Error ? e.message : undefined)
    } finally {
      setBusy(null)
    }
  }
  const doRepair = async () => {
    setBusy('repair')
    try {
      const r = await airdropApi.repairStreak()
      toast.success(`Streak restored to ${r.restored}`, `−${r.cost} points`)
      onChange()
    } catch (e) {
      toast.error('Repair failed', e instanceof Error ? e.message : undefined)
    } finally {
      setBusy(null)
    }
  }
  const doReset = async () => {
    if (!confirm('Reset your streak to zero? This cannot be undone.')) return
    setBusy('reset')
    try {
      await airdropApi.resetStreak()
      toast.success('Streak reset')
      onChange()
    } catch (e) {
      toast.error('Reset failed', e instanceof Error ? e.message : undefined)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-center gap-3">
        <span className="flex items-center justify-center w-12 h-12 rounded-xl bg-red-500/10 flex-shrink-0">
          <Flame className="w-6 h-6 text-red-500" aria-hidden />
        </span>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <span className="text-2xl font-black text-text-primary tabular-nums">{s.count}</span>
            <span className="text-sm text-text-muted">day streak</span>
            <span className="ml-auto text-xs font-bold text-fuchsia-500 bg-fuchsia-500/10 px-2 py-1 rounded-full">
              {s.multiplier.toFixed(2)}× points
            </span>
          </div>
          <div className="flex items-center gap-3 mt-1 text-xs text-text-muted">
            <span>Best: {s.longest}</span>
            <span className="inline-flex items-center gap-1">
              <Snowflake className="w-3 h-3 text-sky-400" aria-hidden /> {s.freezes} freeze{s.freezes === 1 ? '' : 's'}
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 mt-4">
        <button
          onClick={doCheckin}
          disabled={s.checkedInToday || busy !== null}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg bg-primary text-white hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          <CalendarCheck className="w-4 h-4" aria-hidden />
          {s.checkedInToday ? 'Checked in today' : 'Daily check-in'}
        </button>

        {s.brokenAt && s.canRepair && (
          <button
            onClick={doRepair}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold rounded-lg border border-border text-text-primary hover:bg-surface-alt disabled:opacity-50 transition-colors"
          >
            <Wrench className="w-4 h-4" aria-hidden />
            Repair streak ({s.repairCost} pts, {s.repairsLeft} left)
          </button>
        )}

        {s.count > 0 && (
          <button
            onClick={doReset}
            disabled={busy !== null}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-alt disabled:opacity-50 transition-colors ml-auto"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden />
            Reset
          </button>
        )}
      </div>

      {s.brokenAt && !s.canRepair && s.preBreakStreak > s.count && (
        <p className="mt-3 text-xs text-text-muted">
          Your {s.preBreakStreak}-day streak broke. {s.repairsLeft > 0 ? 'The repair window has closed or you need more points.' : 'No repairs left this season.'}
        </p>
      )}
    </div>
  )
}

// ─── Level card ───────────────────────────────────────────────────────────────
function LevelCard({ status }: { status: AirdropStatus }) {
  const lvl = status.level
  if (!lvl) return null
  const colorCls = LEVEL_COLORS[lvl.level] ?? 'text-primary bg-primary/10'
  const progress =
    lvl.pointsToNext != null && lvl.pointsToNext > 0
      ? (lvl.cumulativePoints / (lvl.cumulativePoints + lvl.pointsToNext)) * 100
      : 100
  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-center gap-3">
        <span className={`flex items-center justify-center w-12 h-12 rounded-xl flex-shrink-0 ${colorCls}`}>
          <Trophy className="w-6 h-6" aria-hidden />
        </span>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <span className="text-lg font-black text-text-primary">{lvl.levelName}</span>
            {lvl.discountPct > 0 && (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-500 bg-emerald-500/10 px-2 py-1 rounded-full">
                <Percent className="w-3 h-3" aria-hidden /> {lvl.discountPct}% fee discount
              </span>
            )}
          </div>
          <p className="text-xs text-text-muted mt-0.5">
            {fmtPoints(lvl.cumulativePoints)} lifetime points
            {!status.levelsLive && lvl.discountPct > 0 && ' · discount activates soon'}
          </p>
        </div>
      </div>

      {lvl.nextLevel && lvl.pointsToNext != null && (
        <div className="mt-4">
          <div className="flex items-center justify-between text-xs text-text-muted mb-1">
            <span>Progress to {lvl.nextLevel}</span>
            <span>{fmtPoints(lvl.pointsToNext)} points to go</span>
          </div>
          <div className="h-2 w-full rounded-full bg-surface-alt overflow-hidden">
            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(progress, 2)}%` }} />
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Redeem card (points → USDT) ───────────────────────────────────────────────
function RedeemCard({ onChange }: { onChange: () => void }) {
  const [quote, setQuote] = useState<AirdropRedeemQuote | null>(null)
  const [points, setPoints] = useState('')
  const [busy, setBusy] = useState(false)

  const fetchQuote = useCallback(async () => {
    try {
      const q = await airdropApi.getRedeemQuote()
      setQuote(q)
    } catch {
      // Redemption is an optional add-on — a failed fetch just hides the card.
    }
  }, [])

  useEffect(() => {
    void fetchQuote()
  }, [fetchQuote])

  if (!quote || !quote.enabled) return null

  const usdtPreview = points ? Math.floor((Number(points) / quote.ratePointsPerUsdt) * 100) / 100 : 0
  // The smallest of "points you actually have" and "points the remaining monthly
  // budget (global + your own cap) can still pay out" — redemption can never
  // succeed past whichever runs out first.
  const maxByBudget = Math.min(quote.monthlyBudgetRemainingUsdt, quote.userMonthlyRemainingUsdt) * quote.ratePointsPerUsdt
  const maxPoints = Math.floor(Math.min(quote.availablePoints, maxByBudget))
  const blocked = !quote.kycOk
    ? 'Complete KYC verification to redeem points.'
    : !quote.accountAgeOk
    ? `Your account must be at least ${quote.minAccountAgeDays} days old to redeem points.`
    : quote.userMonthlyRemainingUsdt <= 0
    ? "You've reached your redemption limit for this month."
    : quote.monthlyBudgetRemainingUsdt <= 0
    ? "This month's redemption pool is fully claimed — try again next month."
    : null

  const doRedeem = async () => {
    const n = Number(points)
    if (!Number.isFinite(n) || n <= 0) return
    setBusy(true)
    try {
      const r = await airdropApi.redeem(n)
      toast.success(`Redeemed ${r.pointsBurned} points`, `+$${r.usdtAmount.toFixed(2)} USDT credited to your wallet`)
      setPoints('')
      await Promise.all([fetchQuote(), onChange()])
    } catch (e) {
      toast.error('Redemption failed', e instanceof Error ? e.message : undefined)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-center gap-3 mb-3">
        <span className="flex items-center justify-center w-10 h-10 rounded-xl bg-emerald-500/10 flex-shrink-0">
          <Banknote className="w-5 h-5 text-emerald-500" aria-hidden />
        </span>
        <div>
          <h2 className="text-sm font-semibold text-text-primary">Redeem points for USDT</h2>
          <p className="text-xs text-text-muted">{quote.ratePointsPerUsdt.toLocaleString()} points = $1.00 USDT</p>
        </div>
      </div>

      {blocked ? (
        <p className="text-sm text-text-muted">{blocked}</p>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={quote.minPoints}
              max={Math.max(quote.minPoints, maxPoints)}
              value={points}
              onChange={(e) => setPoints(e.target.value)}
              placeholder={`Min ${quote.minPoints.toLocaleString()} points`}
              className="flex-1 rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
            <button
              onClick={doRedeem}
              disabled={busy || !points || Number(points) < quote.minPoints || Number(points) > maxPoints}
              className="px-4 py-2 text-sm font-semibold rounded-lg bg-primary text-white hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex-shrink-0"
            >
              {busy ? 'Redeeming…' : 'Redeem'}
            </button>
          </div>
          {usdtPreview > 0 && <p className="mt-1.5 text-xs text-text-muted">≈ ${usdtPreview.toFixed(2)} USDT credited to your wallet balance</p>}
          <p className="mt-2 text-xs text-text-muted">
            You have {fmtPoints(quote.availablePoints)} points available. Up to ${quote.userMonthlyRemainingUsdt.toFixed(2)} left this month.
          </p>
        </>
      )}
    </div>
  )
}

// ─── Tasks tab (available / pending / completed) ──────────────────────────────
type TaskBucket = 'available' | 'pending' | 'completed'

interface TaskRow {
  id: string
  bucket: TaskBucket
  title: string
  subtitle?: string
  detail?: string[]
  reward?: string
  action?: { label: string; href?: string; onClick?: () => void; busy?: boolean }
  badge?: { text: string; cls: string }
  /** Admin-defined platform task — rendered by PlatformTaskCard instead of the generic row. */
  platform?: UserPlatformTask
}

function TasksTab({ status, onChange, initialBucket = 'available' }: { status: AirdropStatus; onChange: () => void; initialBucket?: TaskBucket }) {
  const [open, setOpen] = useState<OpenCommunityTask[] | null>(null)
  const [mine, setMine] = useState<MyTaskEntry[] | null>(null)
  const [platform, setPlatform] = useState<UserTasksView | null>(null)
  const [bucket, setBucket] = useState<TaskBucket>(initialBucket)
  const [checkingIn, setCheckingIn] = useState(false)

  const load = useCallback(async () => {
    const [o, m, p] = await Promise.all([
      promoGiveawayApi.listOpen().catch(() => []),
      promoGiveawayApi.myEntries().catch(() => []),
      platformTaskApi.list().catch(() => null),
    ])
    setOpen(o)
    setMine(m)
    setPlatform(p)
  }, [])
  useEffect(() => { void load() }, [load])

  async function checkin() {
    setCheckingIn(true)
    try {
      const r = await airdropApi.checkin()
      toast.success(r.pointsAwarded > 0 ? `Checked in! +${r.pointsAwarded} point${r.pointsAwarded === 1 ? '' : 's'}` : 'Checked in')
      onChange()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Check-in failed')
    } finally { setCheckingIn(false) }
  }

  if (open === null || mine === null) return <p className="text-sm text-text-muted py-8 text-center">Loading tasks…</p>

  const rows: TaskRow[] = []
  const done = status.streak?.checkedInToday ?? false
  rows.push({
    id: 'checkin',
    bucket: done ? 'completed' : 'available',
    title: 'Daily check-in',
    subtitle: 'Check in every day to keep your streak and earn points.',
    reward: '+1 point',
    ...(done ? { badge: { text: 'Done today', cls: 'text-success bg-success/10' } } : { action: { label: 'Check in', onClick: checkin, busy: checkingIn } }),
  })

  for (const pt of platform?.tasks ?? []) {
    const s = pt.claim?.status
    rows.push({
      id: `platform:${pt.id}`,
      bucket: !s ? 'available' : s === 'pending_review' || s === 'awaiting_payout' || s === 'needs_changes' ? 'pending' : 'completed',
      title: pt.title,
      platform: pt,
    })
  }

  const joinedCodes = new Set(mine.map((m) => m.code))
  for (const g of open) {
    if (joinedCodes.has(g.code)) continue
    rows.push({
      id: `open:${g.code}`,
      bucket: 'available',
      title: g.title,
      subtitle: g.description ?? undefined,
      detail: g.tasks.map((t) => `${t.label}${t.required ? '' : ' (optional)'}`),
      reward: g.rewardAmount ? `${g.rewardAmount}${g.rewardToken ? ` ${g.rewardToken}` : ''}` : undefined,
      action: { label: 'Join', href: `/giveaway/${g.code}` },
    })
  }
  for (const m of mine) {
    const reward = m.rewardAmount ? `${m.rewardAmount}${m.rewardToken ? ` ${m.rewardToken}` : ''}` : undefined
    const isPending = m.status === 'entered' || m.status === 'pending'
    rows.push({
      id: `entry:${m.entryId}`,
      bucket: isPending ? 'pending' : 'completed',
      title: m.title,
      subtitle: m.status === 'rejected' && m.note ? `Not approved: ${m.note}` : isPending ? 'Entry received. Waiting for the organiser to review and send the reward.' : m.status === 'sent' ? 'Reward sent.' : undefined,
      reward,
      badge: isPending
        ? { text: 'Pending', cls: 'text-warning bg-warning/10' }
        : m.status === 'sent' ? { text: 'Reward sent', cls: 'text-success bg-success/10' } : { text: 'Rejected', cls: 'text-danger bg-danger/10' },
      action: { label: 'View', href: `/giveaway/${m.code}` },
    })
  }

  const counts: Record<TaskBucket, number> = { available: 0, pending: 0, completed: 0 }
  for (const r of rows) counts[r.bucket]++
  const shown = rows.filter((r) => r.bucket === bucket)
  const emptyText: Record<TaskBucket, string> = {
    available: 'No new tasks right now. Check back soon.',
    pending: 'Nothing waiting for review.',
    completed: 'Completed tasks will show up here.',
  }

  return (
    <div className="rounded-2xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-center gap-2 mb-3">
        <ListChecks className="w-4 h-4 text-primary" aria-hidden />
        <h2 className="text-sm font-semibold text-text-primary">Tasks</h2>
        <Hint title="Tasks">Finish simple tasks from RupChain and our community partners to earn rewards.</Hint>
      </div>

      <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-surface-alt p-1 mb-4" role="tablist">
        {(['available', 'pending', 'completed'] as const).map((b) => (
          <button
            key={b}
            role="tab"
            aria-selected={bucket === b}
            onClick={() => setBucket(b)}
            className={`rounded-lg px-1 py-2 text-xs font-semibold capitalize transition-colors ${bucket === b ? 'bg-surface text-text-primary shadow-sm' : 'text-text-muted hover:text-text-primary'}`}
          >
            {b} <span className="tabular-nums opacity-70">({counts[b]})</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-text-muted py-6 text-center">{emptyText[bucket]}</p>
      ) : (
        <div className="space-y-3 sm:space-y-4">
          {shown.map((t) => t.platform ? (
            <PlatformTaskCard
              key={t.id}
              task={t.platform}
              telegramLinked={platform?.telegramLinked ?? false}
              kycOk={platform?.kycOk ?? false}
              onDone={() => { void load(); onChange() }}
            />
          ) : (
            <div key={t.id} className="rounded-xl border border-border p-3.5 sm:p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-text-primary">{t.title}</p>
                  {t.reward && <p className="text-xs text-emerald-500 font-medium mt-0.5">Reward: {t.reward}</p>}
                </div>
                {t.badge && <span className={`flex-shrink-0 rounded-full px-2 py-1 text-[11px] font-bold ${t.badge.cls}`}>{t.badge.text}</span>}
                {t.action && (t.action.href ? (
                  <Link href={t.action.href} className="flex-shrink-0 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">{t.action.label}</Link>
                ) : (
                  <button onClick={t.action.onClick} disabled={t.action.busy} className="flex-shrink-0 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-60">
                    {t.action.busy ? 'Please wait…' : t.action.label}
                  </button>
                ))}
              </div>
              {t.subtitle && <p className="text-xs text-text-muted line-clamp-2">{t.subtitle}</p>}
              {t.detail && t.detail.length > 0 && (
                <ul className="space-y-1">
                  {t.detail.map((d, i) => (
                    <li key={i} className="flex items-start gap-1.5 text-xs text-text-secondary">
                      <CheckCircle2 className="w-3.5 h-3.5 mt-px flex-shrink-0 text-text-muted" aria-hidden />
                      <span>{d}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Rewards shop ─────────────────────────────────────────────────────────────
function ShopTab({ onChange }: { onChange: () => void }) {
  const [shop, setShop] = useState<PointsShopView | null>(null)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const avatarUrl = useAuthStore((st) => st.user?.avatarUrl ?? null)

  /** The top bar and Messages draw the signed-in user from this store, so it must change with the shop. */
  function applyLook(change: { equippedBadge?: string | null; equippedCosmetics?: Record<string, string> }) {
    const { user, setUser } = useAuthStore.getState()
    if (user?.tradeStats) setUser({ ...user, tradeStats: { ...user.tradeStats, ...change } })
  }

  const load = useCallback(async () => {
    try { setShop(await pointsShopApi.get()) } catch { setShop(null) }
  }, [])
  useEffect(() => { void load() }, [load])

  async function equip(key: string | null) {
    setBusyKey(`equip:${key ?? 'none'}`)
    try {
      await pointsShopApi.equip(key)
      applyLook({ equippedBadge: key })
      toast.success(key ? 'Badge equipped. It now shows next to your avatar.' : 'Badge hidden')
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update your badge')
    } finally { setBusyKey(null) }
  }

  async function equipCosmetic(slot: 'frame' | 'theme' | 'bubble', key: string | null) {
    setBusyKey(`equip:${slot}:${key ?? 'none'}`)
    try {
      applyLook(await pointsShopApi.equipCosmetic(slot, key))
      toast.success(key ? 'Equipped. Others will see it on your profile.' : 'Removed')
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not update this item')
    } finally { setBusyKey(null) }
  }

  async function buy(key: string, label: string, cost: number) {
    if (!window.confirm(`Spend ${cost} points on "${label}"?`)) return
    setBusyKey(key)
    try {
      await pointsShopApi.buy(key)
      toast.success('Reward unlocked!')
      await load()
      onChange()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not buy this reward')
    } finally { setBusyKey(null) }
  }

  if (!shop) return <p className="text-sm text-text-muted py-8 text-center">Loading rewards…</p>

  const discounts = shop.items.filter((i) => i.kind === 'gas_discount')
  const badges = shop.items.filter((i) => i.kind === 'badge')
  const activeDiscount = shop.perks.find((p) => p.kind === 'gas_discount')

  const renderCard = (item: PointsShopView['items'][number]) => {
    const canAfford = shop.balance >= item.cost
    const blocked = item.kind === 'badge' ? item.owned : !!activeDiscount
    return (
      <div key={item.key} className="rounded-xl border border-border bg-surface p-4 flex flex-col gap-2">
        <div className="flex items-start gap-3">
          <span className="text-2xl leading-none" aria-hidden>{item.emoji ?? '🎁'}</span>
          <div className="min-w-0">
            <p className="flex items-center gap-1 text-sm font-bold text-text-primary">
              {item.label}
              {item.description && <Hint title={item.label}>{item.description}</Hint>}
            </p>
          </div>
        </div>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <span className="text-sm font-black tabular-nums text-primary">{fmtPoints(item.cost)} pts</span>
          {item.kind === 'badge' && item.owned ? (
            <span className="text-xs font-semibold text-success">Owned ✓</span>
          ) : (
            <button
              onClick={() => buy(item.key, item.label, item.cost)}
              disabled={busyKey === item.key || !canAfford || blocked}
              className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
            >
              {busyKey === item.key ? 'Buying…' : !canAfford ? 'Not enough points' : blocked ? 'Discount active' : 'Buy'}
            </button>
          )}
        </div>
      </div>
    )
  }

  const BADGE_RING: Record<string, string> = {
    badge_supporter: 'from-amber-300 to-yellow-500',
    badge_trader: 'from-orange-400 to-red-500',
    badge_whale: 'from-sky-400 to-indigo-600',
  }
  const medallion = (key: string, emoji: string | undefined, size: string, dim = false) => (
    <span className={`flex items-center justify-center rounded-full bg-gradient-to-br ${BADGE_RING[key] ?? 'from-fuchsia-400 to-primary'} p-1 shadow-md ${size} ${dim ? 'opacity-60 grayscale' : ''}`}>
      <span className="flex h-full w-full items-center justify-center rounded-full bg-surface text-3xl leading-none">{emoji ?? '🎖️'}</span>
    </span>
  )
  const renderBadge = (item: PointsShopView['items'][number]) => {
    const canAfford = shop.balance >= item.cost
    return (
      <div key={item.key} className="flex flex-col items-center gap-2 rounded-xl border border-border bg-surface p-4 text-center">
        {medallion(item.key, item.emoji, 'h-20 w-20', !item.owned)}
        <p className="text-sm font-bold text-text-primary">{item.label}</p>
        <span className="text-sm font-black tabular-nums text-primary">{fmtPoints(item.cost)} pts</span>
        {item.owned ? (
          <div className="flex flex-col items-center gap-1.5">
            <span className="text-xs font-semibold text-success">Owned ✓</span>
            {shop.equippedBadge === item.key ? (
              <button
                onClick={() => equip(null)}
                disabled={busyKey === 'equip:none'}
                className="rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text-secondary hover:bg-surface-alt disabled:opacity-50"
              >
                Equipped · Unequip
              </button>
            ) : (
              <button
                onClick={() => equip(item.key)}
                disabled={busyKey === `equip:${item.key}`}
                className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
              >
                Equip
              </button>
            )}
          </div>
        ) : (
          <button
            onClick={() => buy(item.key, item.label, item.cost)}
            disabled={busyKey === item.key || !canAfford}
            className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50"
          >
            {busyKey === item.key ? 'Buying…' : !canAfford ? 'Not enough points' : 'Buy'}
          </button>
        )}
      </div>
    )
  }

  const cosmetics = shop.items.filter((i) => i.kind === 'cosmetic')
  const preview = (item: PointsShopView['items'][number]) => {
    if (item.slot === 'frame') {
      const f = FRAME_STYLES[item.key]
      return (
        <span className={`inline-flex rounded-full p-[3px] ${f?.bg ?? 'bg-primary'}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={avatarUrl || '/brand/icon-192.png'} alt="" className="h-12 w-12 rounded-full bg-surface object-cover" />
        </span>
      )
    }
    if (item.slot === 'theme') return <span className={`block h-12 w-full rounded-lg ${THEME_STYLES[item.key] ?? 'bg-primary'}`} />
    return <span className={`rounded-2xl rounded-br-sm px-3 py-2 text-xs ${BUBBLE_STYLES[item.key] ?? 'bg-primary text-white'}`}>Payment sent!</span>
  }
  const SLOT_TITLES: Record<string, string> = { frame: 'Avatar frames', theme: 'Profile themes', bubble: 'Chat bubble styles' }
  const renderCosmetic = (item: PointsShopView['items'][number]) => {
    const slot = item.slot!
    const canAfford = shop.balance >= item.cost
    const equipped = shop.equippedCosmetics?.[slot] === item.key
    return (
      <div key={item.key} className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
        <div className="flex h-16 items-center justify-center">{preview(item)}</div>
        <p className="flex items-center gap-1 text-sm font-bold text-text-primary">
          {item.label}
          {item.description && <Hint title={item.label}>{item.description}</Hint>}
        </p>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <span className="text-sm font-black tabular-nums text-primary">{fmtPoints(item.cost)} pts</span>
          {item.owned ? (
            equipped ? (
              <button onClick={() => equipCosmetic(slot, null)} disabled={busyKey === `equip:${slot}:none`} className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-text-secondary hover:bg-surface-alt disabled:opacity-50">Equipped · Remove</button>
            ) : (
              <button onClick={() => equipCosmetic(slot, item.key)} disabled={busyKey === `equip:${slot}:${item.key}`} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50">Equip</button>
            )
          ) : (
            <button onClick={() => buy(item.key, item.label, item.cost)} disabled={busyKey === item.key || !canAfford} className="rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50">
              {busyKey === item.key ? 'Buying…' : !canAfford ? 'Not enough points' : 'Buy'}
            </button>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-surface p-5">
        <p className="text-xs text-text-muted">Your balance</p>
        <p className="text-3xl font-black text-text-primary tabular-nums">{fmtPoints(shop.balance)} <span className="text-base font-semibold text-text-muted">points</span></p>
        {activeDiscount && (
          <p className="mt-2 text-xs font-semibold text-success">
            Active: {activeDiscount.label}{activeDiscount.expiresAt ? ` · until ${new Date(activeDiscount.expiresAt).toLocaleDateString()}` : ''}. Applied automatically on gas orders.
          </p>
        )}
      </div>

      <div>
        <h2 className="mb-2 flex items-center gap-1 text-sm font-semibold text-text-primary">
          Gas-fee discounts
          <Hint title="Gas-fee discounts">Discounts come off our service fee, never the network gas itself, and apply automatically at checkout.</Hint>
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">{discounts.map(renderCard)}</div>
      </div>

      <div>
        <h2 className="mb-2 flex items-center gap-1 text-sm font-semibold text-text-primary">
          Badges
          <Hint title="Badges">Cosmetic only. Equip one and it shows on your avatar, profile, listings and chats. It does not change your trader rank, which is earned from real trading.</Hint>
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{badges.map(renderBadge)}</div>
      </div>

      {cosmetics.length > 0 && (['frame', 'theme', 'bubble'] as const).map((slot) => {
        const list = cosmetics.filter((c) => c.slot === slot)
        return list.length === 0 ? null : (
          <div key={slot}>
            <h2 className="mb-2 flex items-center gap-1 text-sm font-semibold text-text-primary">
              {SLOT_TITLES[slot]}
              <Hint title={SLOT_TITLES[slot] ?? 'Cosmetics'}>Decorative only. Cosmetics never change your trader rank or trust.</Hint>
            </h2>
            <div className="grid gap-3 sm:grid-cols-3">{list.map(renderCosmetic)}</div>
          </div>
        )
      })}

      {shop.perks.some((p) => p.kind === 'badge') && (
        <div>
          <h2 className="text-sm font-semibold text-text-primary mb-2">My badges</h2>
          <div className="flex flex-wrap gap-4">
            {shop.perks.filter((p) => p.kind === 'badge').map((p) => (
              <div key={p.id} className="flex flex-col items-center gap-1">
                {medallion(p.itemKey, shop.items.find((i) => i.key === p.itemKey)?.emoji, 'h-16 w-16')}
                <span className="text-[11px] font-semibold text-text-secondary">{p.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────
export default function PointsPage() {
  const [status, setStatus] = useState<AirdropStatus | null>(null)
  const [ledger, setLedger] = useState<AirdropLedgerEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Notification deep-links open /points?tab=tasks&bucket=pending
  const [qs] = useState(() => new URLSearchParams(typeof window !== 'undefined' ? window.location.search : ''))
  const qTab = qs.get('tab')
  const qBucket = qs.get('bucket')
  const [tab, setTab] = useState<'overview' | 'tasks' | 'shop'>(qTab === 'tasks' || qTab === 'shop' ? qTab : 'overview')

  const fetchData = useCallback(async () => {
    try {
      const st = await airdropApi.getStatus()
      setStatus(st)
      if (st.enabled) {
        const led = await airdropApi.getLedger()
        setLedger(led.entries)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load your points')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchData()
  }, [fetchData])

  if (loading) return <LoadingState />
  if (error) return <ErrorState description={error} onRetry={fetchData} />
  if (!status || !status.enabled) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-8">
        <ComingSoon status={status} />
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-6">
      {/* Header + total */}
      <div className="rounded-2xl border border-border bg-surface p-6">
        <div className="flex items-center gap-2 mb-1">
          <Sparkles className="w-5 h-5 text-fuchsia-500" aria-hidden />
          <h1 className="text-lg font-black text-text-primary">RupChain Points</h1>
          {status.season && (
            <span className="ml-auto text-xs font-semibold text-text-muted bg-surface px-2 py-1 rounded-full border border-border">
              {status.season.name}
            </span>
          )}
        </div>
        <p className="text-4xl font-black text-text-primary tabular-nums">{fmtPoints(status.totalPoints)}</p>
        <p className="text-sm text-text-muted mt-1">points earned</p>
      </div>

      {/* Tabs */}
      <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-surface p-1.5" role="tablist">
        {([['overview', 'Points'], ['tasks', 'Tasks'], ['shop', 'Rewards Shop']] as const).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`rounded-lg py-2 text-sm font-semibold transition-colors ${tab === id ? 'bg-surface-alt text-text-primary shadow-sm' : 'text-text-muted hover:text-text-primary'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'tasks' && <TasksTab status={status} onChange={fetchData} initialBucket={qBucket === 'pending' || qBucket === 'completed' ? qBucket : 'available'} />}
      {tab === 'shop' && <ShopTab onChange={fetchData} />}

      {tab === 'overview' && (
        <>
      {/* Level */}
      <LevelCard status={status} />

      {/* Streak */}
      <StreakCard status={status} onChange={fetchData} />

      {/* Redeem points for USDT (hidden entirely unless the redeem flag is on) */}
      <RedeemCard onChange={fetchData} />

      {/* Milestone (hidden — see SHOW_MILESTONE) */}
      {SHOW_MILESTONE && <MilestoneBar current={status.milestone.current} target={status.milestone.target} />}

      {/* Where your points come from */}
      <div className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-sm font-semibold text-text-primary mb-3">Where your points come from</h2>
        {status.breakdown.length === 0 ? (
          <p className="text-sm text-text-muted py-4 text-center">
            No points yet — complete a trade, buy gas, or refer a friend to start earning.
          </p>
        ) : (
          <div className="space-y-2">
            {status.breakdown.map((b) => {
              const m = sourceMeta(b.source)
              const share = status.totalPoints > 0 ? (b.points / status.totalPoints) * 100 : 0
              return (
                <div key={b.source} className="flex items-center gap-3">
                  <span className={`flex items-center justify-center w-8 h-8 rounded-lg flex-shrink-0 ${m.bg}`}>
                    <m.Icon className={`w-4 h-4 ${m.cls}`} aria-hidden />
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-text-primary truncate">{m.label}</span>
                      <span className="text-sm font-semibold text-text-primary tabular-nums">{fmtPoints(b.points)}</span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-surface-alt overflow-hidden mt-1">
                      <div className="h-full rounded-full bg-primary/70" style={{ width: `${Math.max(share, 2)}%` }} />
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Recent activity */}
      <div className="rounded-2xl border border-border bg-surface p-5">
        <h2 className="text-sm font-semibold text-text-primary mb-3">Recent activity</h2>
        {ledger.length === 0 ? (
          <p className="text-sm text-text-muted py-4 text-center">No point activity yet.</p>
        ) : (
          <div className="divide-y divide-border">
            {ledger.slice(0, 10).map((e) => {
              const m = sourceMeta(e.source)
              const positive = e.points >= 0
              return (
                <div key={e.id} className="flex items-center gap-3 py-2.5">
                  <span className={`flex items-center justify-center w-8 h-8 rounded-lg flex-shrink-0 ${m.bg}`}>
                    <m.Icon className={`w-4 h-4 ${m.cls}`} aria-hidden />
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-text-primary truncate">{m.label}</p>
                    <p className="text-xs text-text-muted">{timeAgo(e.createdAt)}</p>
                  </div>
                  <span className={`text-sm font-semibold tabular-nums ${positive ? 'text-emerald-500' : 'text-danger'}`}>
                    {positive ? '+' : ''}{fmtPoints(e.points)}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>

        </>
      )}

    </div>
  )
}
