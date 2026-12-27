'use client'
import { useState, useCallback } from 'react'
import Link from 'next/link'
import { adminApi, type ScammerListRow } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { fmtDateTime } from '@/lib/fmt'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { EmptyState } from '@/components/ui/EmptyState'
import { Badge } from '@/components/ui/Badge'
import { ShieldAlert } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'
import { LinkedAccounts } from '@/components/admin/LinkedAccounts'

type Filter = 'all' | 'suspected' | 'hold' | 'disputes' | 'linked'

const isSuspected = (r: ScammerListRow) => r.blockedAddressLink !== null
const LINK_TEXT = {
  address: 'Used a blocked wallet address',
  ip: 'Same IP and name as an account that used a blocked address',
  name: 'Same name as an account that used a blocked address. Check first.',
} as const

export default function ScammerListPage() {
  const [rows, setRows] = useState<ScammerListRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')

  const load = useCallback(async () => {
    try {
      setRows(await adminApi.getScammerList())
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load the list')
    }
  }, [])

  usePolling(load, 60_000)

  if (error && !rows) return <ErrorState title={error} onRetry={load} />
  if (!rows) return <LoadingState message="Loading scammer list..." />

  const shown = rows.filter((r) => filter === 'all' || (filter === 'suspected' ? isSuspected(r) : filter === 'hold' ? r.tradingHold : r.openDisputes.length > 0))
  const loose = rows.filter((r) => isSuspected(r) && !r.tradingHold && !r.isBanned).length
  const heldCount = rows.filter((r) => r.tradingHold).length

  return (
    <div className="sm:p-6 max-w-5xl mx-auto">
      <PageHeader
        className="mb-4"
        title={<><ShieldAlert className="mr-2 inline h-5 w-5 align-[-3px] text-danger" aria-hidden />Scammer List</>}
        hint={
          <Hint title="Who is listed here">
            <p>Accounts tied to a blocked wallet address, accounts on hold or banned, and accounts with an open dispute against them.</p>
            <p>Being listed does not stop anyone. Use Linked accounts to put a whole group on hold, or open a user to apply or release a hold.</p>
          </Hint>
        }
      />

      {loose > 0 && filter !== 'linked' && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/30 bg-danger/5 px-3 py-2 text-sm text-text-primary">
          <span>{loose} suspected account{loose === 1 ? ' is' : 's are'} not on hold.</span>
          <button type="button" onClick={() => setFilter('linked')} className="min-h-[36px] font-semibold text-danger hover:underline">Review and hold</button>
        </div>
      )}

      <div className="admin-toolbar mb-4 gap-2">
        {([
          ['all', `All (${rows.length})`],
          ['suspected', `Suspected (${rows.filter(isSuspected).length})`],
          ['hold', `On hold (${heldCount})`],
          ['disputes', `Open disputes (${rows.filter((r) => r.openDisputes.length > 0).length})`],
          ['linked', 'Linked accounts'],
        ] as Array<[Filter, string]>).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            aria-pressed={filter === key}
            className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${filter === key ? 'bg-primary text-white border-primary' : 'bg-surface text-text-secondary border-border hover:border-primary/40'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {filter === 'linked' ? (
        <LinkedAccounts onHeld={load} />
      ) : shown.length === 0 ? (
        <EmptyState title="Nothing here" description="No accounts match this filter." />
      ) : (
        <ul className="space-y-2 sm:space-y-3">
          {shown.map((r) => (
            <li key={r.id} className="bg-surface border border-border rounded-xl p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <Link href={`/admin/users/${r.id}`} className="font-semibold text-text-primary hover:text-primary hover:underline">
                    {r.username ?? r.email}
                  </Link>
                  <p className="text-xs text-text-muted truncate">{r.email} · KYC {r.kycStatus === 'approved' ? r.kycLevel : r.kycStatus}</p>
                </div>
                <div className="flex gap-1.5 flex-wrap">
                  {r.tradingHold && <Badge variant="danger" size="sm">On hold</Badge>}
                  {r.openDisputes.length > 0 && <Badge variant="warning" size="sm">{r.openDisputes.length} open dispute{r.openDisputes.length === 1 ? '' : 's'}</Badge>}
                  {isSuspected(r) && <Badge variant="danger" size="sm">Suspected</Badge>}
                  {r.isTrusted && <Badge variant="default" size="sm">Trusted</Badge>}
                  {r.isBanned && <Badge variant="danger" size="sm">Banned</Badge>}
                  {r.isSuspended && <Badge variant="warning" size="sm">Suspended</Badge>}
                </div>
              </div>

              {r.blockedAddressLink && <p className="mt-1 text-xs text-text-secondary">{LINK_TEXT[r.blockedAddressLink]}</p>}

              {r.tradingHold && (
                <p className="mt-1 text-xs text-text-secondary">
                  <span className="text-text-muted">Held for:</span> {r.tradingHoldReason || '—'}
                  {r.tradingHoldSince && <span className="text-xs text-text-muted"> · since {fmtDateTime(r.tradingHoldSince)}</span>}
                </p>
              )}

              {r.openDisputes.length > 0 && (
                <ul className="mt-2 text-xs text-text-secondary space-y-1">
                  {r.openDisputes.map((d) => (
                    <li key={`${d.market}-${d.tradeId}`} className="flex flex-wrap gap-x-2">
                      <Link
                        href={d.market === 'ctm' ? `/admin/ctm/trades/${d.tradeRef ?? d.tradeId}` : `/admin/trades/${d.tradeId}`}
                        className="text-primary hover:underline"
                      >
                        {d.market === 'ctm' ? 'CTM trade' : 'USDT trade'} {d.tradeRef ?? d.tradeId.slice(0, 8)}
                      </Link>
                      <span className="text-text-muted">opened {fmtDateTime(d.openedAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
