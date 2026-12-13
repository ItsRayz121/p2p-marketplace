'use client'
import { useEffect, useState } from 'react'
import { apiRequest } from '@/lib/api'
import { ResponsiveTable } from '@/components/ui/ResponsiveTable'

interface RankPerk {
  badge: string
  rankLabel: string
  gasDiscountPct: number
  pointsBonusPct: number
  listingPriority: boolean
  gasOpenOrderLimit?: number
}

/** Live rank perks (admin-tuned). Renders nothing until loaded, and nothing if no rank has a perk. */
export function RankPerksTable() {
  const [ladder, setLadder] = useState<RankPerk[] | null>(null)

  useEffect(() => {
    let alive = true
    apiRequest<{ ladder: RankPerk[] }>('/users/rank-perks')
      .then((r) => { if (alive) setLadder(r.ladder) })
      .catch(() => { /* perks are informational; stay hidden on error */ })
    return () => { alive = false }
  }, [])

  const rows = (ladder ?? []).filter((p) => p.gasDiscountPct > 0 || p.pointsBonusPct > 0 || p.listingPriority || (p.gasOpenOrderLimit ?? 0) > 0)
  if (rows.length === 0) return null

  return (
    <div className="space-y-3">
      <h3 className="text-base font-bold text-text-primary">Rank perks</h3>
      <ResponsiveTable
        className="rounded-xl border border-border bg-surface max-md:border-0 max-md:bg-transparent"
        caption="Rank perks"
        rows={rows}
        rowKey={(p) => p.badge}
        columns={[
          { key: 'rank', header: 'Rank', primary: true, cell: (p) => <span className="font-semibold text-text-primary">{p.rankLabel}</span> },
          { key: 'gas', header: 'Gas fee discount', className: 'text-text-secondary', cell: (p) => (p.gasDiscountPct > 0 ? `${p.gasDiscountPct}% off our margin` : '—') },
          { key: 'open', header: 'Open gas orders', className: 'text-text-secondary', cell: (p) => (p.gasOpenOrderLimit ? `Up to ${p.gasOpenOrderLimit} at a time` : '—') },
          { key: 'points', header: 'Points earning', className: 'text-text-secondary', cell: (p) => (p.pointsBonusPct > 0 ? `+${p.pointsBonusPct}% on trades & gas orders` : '—') },
          { key: 'listing', header: 'Ad listing', className: 'text-text-secondary', cell: (p) => (p.listingPriority ? 'Priority placement' : '—') },
        ]}
      />
      <p className="text-xs text-text-muted">
        The gas discount does not stack with other loyalty offers: the single best one applies. Daily points caps still apply.
      </p>
    </div>
  )
}
