'use client'
import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { toast } from '@/lib/toast'
import { fmtDate } from '@/lib/fmt'
import { LoadingState } from '@/components/ui/LoadingState'
import { EmptyState } from '@/components/ui/EmptyState'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { promoGiveawayApi, type PromoGiveaway } from '@/lib/promoGiveaway'
import { PromoEntriesManager } from '@/components/referral/PromoEntriesManager'
import { ExternalLink } from 'lucide-react'
import { PromotionsNav } from '@/components/admin/promotions/PromotionsNav'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'

export default function AdminPromoGiveawaysPage() {
  const [rows, setRows] = useState<PromoGiveaway[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await promoGiveawayApi.adminList())
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Failed to load giveaways')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function toggleActive(g: PromoGiveaway) {
    setBusyId(g.id)
    try {
      await promoGiveawayApi.adminSetActive(g.id, !g.isActive)
      toast.success(g.isActive ? 'Giveaway disabled' : 'Giveaway re-enabled')
      await load()
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Action failed')
    } finally {
      setBusyId(null)
    }
  }

  function viewEntries(g: PromoGiveaway) {
    setExpanded((cur) => (cur === g.id ? null : g.id))
  }

  if (loading) return <LoadingState message="Loading giveaways..." />

  return (
    <div className="space-y-4">
      <PromotionsNav active="giveaways" current="/admin/promo-giveaways" />
      <PageHeader
        title="Community Giveaways"
        hint={<Hint title="Community Giveaways">Every affiliate & admin giveaway. Review entrant collection and disable anything that looks wrong.</Hint>}
      />

      {rows.length === 0 ? (
        <EmptyState title="No giveaways yet" description="Affiliate and admin giveaways will appear here." />
      ) : (
        <div className="space-y-3">
          {rows.map((g) => {
            const shareUrl = `${typeof window !== 'undefined' ? window.location.origin : ''}/giveaway/${g.code}`
            return (
              <div key={g.id} className="bg-surface border border-border rounded-xl p-3 sm:p-4">
                <div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-text-primary truncate">{g.title}</p>
                      <Badge variant={!g.isActive ? 'danger' : g.status === 'open' ? 'success' : 'default'} size="sm">
                        {!g.isActive ? 'Disabled' : g.status === 'open' ? 'Open' : 'Closed'}
                      </Badge>
                      <span className="ml-auto shrink-0 text-xs text-text-muted">{fmtDate(g.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-text-muted">
                      By{' '}
                      {g.createdById ? (
                        <Link href={`/admin/users/${g.createdById}`} className="text-primary hover:underline font-medium">
                          {g.createdByName ?? 'user'}
                        </Link>
                      ) : (
                        g.createdByName ?? '—'
                      )}
                      {' '}· {g.entryCount} entered ·{' '}
                      {g.rewardAll ? 'all win' : `${g.winnerCount} winners`}
                    </p>
                    <a href={shareUrl} target="_blank" rel="noopener noreferrer" className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-primary hover:underline">
                      <span className="truncate">{shareUrl.replace(/^https?:\/\//, '')}</span> <ExternalLink size={11} className="shrink-0" />
                    </a>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:flex">
                    <Button size="sm" variant="secondary" onClick={() => toggleActive(g)} loading={busyId === g.id}>
                      {g.isActive ? 'Disable' : 'Enable'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => viewEntries(g)}>
                      {expanded === g.id ? 'Hide' : 'Entries'}
                    </Button>
                  </div>
                </div>

                {expanded === g.id && (
                  <div className="mt-3 border-t border-border pt-3">
                    <PromoEntriesManager giveaway={g} onChanged={load} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
