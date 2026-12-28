'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ctmApi } from '@/lib/api'
import { EntityLogo } from '@/components/ui/EntityLogo'

interface CtmStats {
  trades: { total: number; completed: number; active: number; disputed: number; expired: number }
  listings: { active: number }
  merchants: { active: number; pendingApproval: number; byTier: Record<string, number> }
  totalVolumePkr: string
  openDisputes: number
  topTokens: Array<{ id: string; name: string; symbol: string; logoUrl?: string; totalTrades: number; totalVolumePkr: string }>
}

const TIER_COLORS: Record<string, string> = {
  new: 'bg-surface-alt text-text-secondary',
  basic: 'bg-blue-500/15 text-blue-700 dark:text-blue-300',
  verified: 'bg-green-500/15 text-green-700 dark:text-green-300',
  elite: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
}

function StatCard({ label, value, sub, accent }: { label: string; value: string | number; sub?: string; accent?: string }) {
  return (
    <div className="bg-surface shadow-card border border-border rounded-xl p-3 sm:p-4">
      <p className="mb-1 truncate text-xs text-text-muted">{label}</p>
      <p className={`truncate text-lg font-bold sm:text-2xl ${accent ?? 'text-text-primary'}`}>{value}</p>
      {sub && <p className="text-xs text-text-muted mt-0.5">{sub}</p>}
    </div>
  )
}

export default function AdminCtmDashboardPage() {
  const [stats, setStats] = useState<CtmStats | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    ctmApi.adminGetCtmStats()
      .then((d) => setStats(d as CtmStats))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  if (loading) {
    return (
      <div className="space-y-6">
        <h1 className="text-xl sm:text-2xl font-bold text-text-primary">CTM Overview</h1>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => <div key={i} className="bg-surface shadow-card border border-border rounded-xl h-20 animate-pulse" />)}
        </div>
      </div>
    )
  }

  if (!stats) return <div className="text-center py-16 text-text-muted">Failed to load stats.</div>

  const completionRate = stats.trades.total > 0
    ? ((stats.trades.completed / stats.trades.total) * 100).toFixed(1)
    : '0'

  return (
    <div className="space-y-5 sm:space-y-8">
      <div className="flex items-center justify-between">
        <h1 className="text-xl sm:text-2xl font-bold text-text-primary">CTM Overview</h1>
        <div className="flex gap-2">
          {/* Phase 3: CTM Merchants hidden from platform direction; route kept for re-enable */}
          <Link href="/admin/ctm/trades" className="text-sm border border-border px-3 py-1.5 rounded-lg hover:bg-surface">Trades</Link>
          <Link href="/admin/ctm/disputes" className="text-sm border border-border px-3 py-1.5 rounded-lg hover:bg-surface">Disputes</Link>
        </div>
      </div>

      {/* Trade stats */}
      <div>
        <h2 className="mb-2 text-sm font-semibold text-text-primary">Trades</h2>
        <div className="grid grid-cols-3 gap-2 sm:gap-4 lg:grid-cols-5">
          <StatCard label="Total Trades" value={stats.trades.total.toLocaleString()} />
          <StatCard label="Completed" value={stats.trades.completed.toLocaleString()} accent="text-green-600 dark:text-green-400" sub={`${completionRate}% done`} />
          <StatCard label="Active Now" value={stats.trades.active.toLocaleString()} accent="text-blue-600 dark:text-blue-400" />
          <StatCard label="Disputed" value={stats.trades.disputed.toLocaleString()} accent={stats.trades.disputed > 0 ? 'text-red-600 dark:text-red-400' : undefined} />
          <StatCard label="Expired" value={stats.trades.expired.toLocaleString()} />
        </div>
      </div>

      {/* Volume + listings */}
      <div>
        <h2 className="mb-2 text-sm font-semibold text-text-primary">Market</h2>
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          <StatCard label="Volume (PKR)" value={Number(stats.totalVolumePkr).toLocaleString()} />
          <StatCard label="Active Listings" value={stats.listings.active.toLocaleString()} />
          <StatCard label="Open Disputes" value={stats.openDisputes} accent={stats.openDisputes > 0 ? 'text-red-600 dark:text-red-400' : undefined} />
        </div>
      </div>

      {/* Merchants */}
      <div>
        <h2 className="mb-2 text-sm font-semibold text-text-primary">Merchants</h2>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-4">
          <StatCard label="Active" value={stats.merchants.active.toLocaleString()} />
          <StatCard label="To approve" value={stats.merchants.pendingApproval.toLocaleString()} accent={stats.merchants.pendingApproval > 0 ? 'text-yellow-600 dark:text-yellow-400' : undefined} />
          {Object.entries(stats.merchants.byTier).map(([tier, count]) => (
            <div key={tier} className="bg-surface shadow-card border border-border rounded-xl p-3 sm:p-4">
              <p className="mb-1 text-xs text-text-muted">Tier</p>
              <div className="flex items-center gap-2">
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${TIER_COLORS[tier] ?? 'bg-surface-alt text-text-secondary'}`}>{tier}</span>
                <span className="text-xl font-bold text-text-primary">{count}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Top tokens */}
      {(stats.topTokens ?? []).length > 0 && (
        <div>
          <h2 className="mb-2 text-sm font-semibold text-text-primary">Top Tokens by Volume</h2>
          <div className="bg-surface shadow-card border border-border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
            <table className="rec w-full text-sm">
              <thead className="bg-surface border-b border-border">
                <tr>
                  <th className="text-left px-4 py-3 text-text-muted font-medium">Token</th>
                  <th className="text-right px-4 py-3 text-text-muted font-medium">Trades</th>
                  <th className="text-right px-4 py-3 text-text-muted font-medium">Volume (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(stats.topTokens ?? []).map((t) => (
                  <tr key={t.id} className="hover:bg-surface/50">
                    <td className="r-6 r-bare px-4 py-3">
                      <div className="flex items-center gap-2">
                        <EntityLogo type="token" slug={t.symbol} size="sm" logoUrl={t.logoUrl} />
                        <span className="min-w-0 truncate font-medium text-text-primary">{t.name}</span>
                        <span className="text-text-muted text-xs">{t.symbol}</span>
                      </div>
                    </td>
                    <td className="r-2 px-4 py-3 text-right text-text-primary">{t.totalTrades.toLocaleString()}</td>
                    <td className="r-4 px-4 py-3 text-right font-medium text-text-primary">PKR {Number(t.totalVolumePkr).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
        </div>
      )}

      {/* Quick action links */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 sm:gap-3">
        {[
          { href: '/admin/ctm/tokens', label: 'Tokens' },
          { href: '/admin/ctm/tokens/queue', label: 'Token Queue' },
          // Phase 3: Merchant Queue hidden from platform direction; route kept for re-enable
          { href: '/admin/ctm/proofs', label: 'Proof Review' },
        ].map((item) => (
          <Link key={item.href} href={item.href} className="bg-surface shadow-card border border-border rounded-xl px-2 py-3 text-center text-sm font-medium sm:p-4 text-text-primary hover:shadow-sm hover:border-primary/30 transition-all">
            {item.label}
          </Link>
        ))}
      </div>
    </div>
  )
}
