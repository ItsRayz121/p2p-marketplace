'use client'
import type { Summary } from '@/lib/platformTasks'
import { cn } from '@/lib/utils'

function Card({ label, value, sub, tone, onClick, scope }: { label: string; value: string; sub?: string; tone?: string; onClick: () => void; scope: string }) {
  return (
    <button type="button" onClick={onClick} className="min-w-0 rounded-xl border border-border bg-surface p-3 text-left shadow-card transition-colors hover:bg-surface-alt focus:outline-none focus:ring-2 focus:ring-primary/40">
      <p className="text-xs font-semibold text-text-secondary">{label}</p>
      <p className={cn('mt-0.5 text-xl font-bold tabular-nums sm:mt-1 sm:text-2xl text-text-primary', tone)}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-text-secondary">{sub}</p>}
      <p className="mt-1.5 hidden text-[11px] text-text-muted sm:block">{scope}</p>
    </button>
  )
}

/** Four actionable numbers. Points and USDT are never combined. */
export function SummaryRow({ s, rangeLabel, go }: { s: Summary | null; rangeLabel: string; go: (tab: string, extra?: Record<string, string>) => void }) {
  if (!s) {
    return <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="h-[84px] sm:h-[112px] animate-pulse rounded-xl border border-border bg-surface" />)}</div>
  }
  const over = s.pendingReview.overTarget
  return (
    <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
      <Card label="Pending review" value={s.pendingReview.count.toLocaleString()} tone={over > 0 ? 'text-warning' : undefined}
        sub={over > 0 ? `${over} waiting over ${s.reviewTargetHours}h` : `All within ${s.reviewTargetHours}h`}
        scope="Right now" onClick={() => go('review', { status: 'pending_review' })} />
      <Card label="Active tasks" value={s.activeTasks.toLocaleString()} sub="Open to join" scope="Right now" onClick={() => go('tasks', { life: 'active' })} />
      <Card label="USDT to pay" value={`$${s.usdtAwaitingPayment.amount.toFixed(2)}`}
        sub={`${s.usdtAwaitingPayment.count} approved ${s.usdtAwaitingPayment.count === 1 ? 'claim' : 'claims'} unpaid`}
        scope="Right now · unpaid balance" onClick={() => go('rewards', { state: 'awaiting_payment' })} />
      <Card label="Points credited" value={s.pointsCredited.amount.toLocaleString()}
        sub={`${s.pointsCredited.count} ${s.pointsCredited.count === 1 ? 'reward' : 'rewards'}`}
        scope={`Last ${rangeLabel}`} onClick={() => go('rewards', { type: 'points', state: 'credited' })} />
    </div>
  )
}
