'use client'
import { UserChip } from '@/components/admin/UserChip'
import { useState, useCallback } from 'react'
import Link from 'next/link'
import { adminApi, type ScammerListRow } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { fmtDate, fmtDateTime, humanize } from '@/lib/fmt'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { EmptyState } from '@/components/ui/EmptyState'
import { Badge } from '@/components/ui/Badge'
import { Section } from '@/components/ui/Section'
import { Check, Lock, RotateCcw, ShieldAlert } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { toast } from '@/lib/toast'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Hint } from '@/components/ui/Hint'
import { LinkedAccounts } from '@/components/admin/LinkedAccounts'

type Filter = 'all' | 'suspected' | 'hold' | 'disputes' | 'linked'

const hasLink = (r: ScammerListRow) => r.blockedAddressLink !== null || !!r.unusualAddress
const isSuspected = (r: ScammerListRow) => hasLink(r) && !r.cleared
/** Marked fine, and listed for nothing else. */
const isFine = (r: ScammerListRow) => !!r.cleared && !r.tradingHold && !r.isBanned && r.openDisputes.length === 0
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

  const [holding, setHolding] = useState<ScammerListRow | null>(null)
  const act = async (run: () => Promise<unknown>, done: string) => {
    try {
      await run()
      toast.success(done)
      await load()
    } catch (err) {
      toast.error('Not saved', err instanceof Error ? err.message : 'Please try again')
    }
  }
  const clear = (r: ScammerListRow) => act(() => adminApi.setLinkCleared(r.id, true), 'Marked as fine')
  const review = (r: ScammerListRow) => act(() => adminApi.setLinkCleared(r.id, false), 'Back in review')

  if (error && !rows) return <ErrorState title={error} onRetry={load} />
  if (!rows) return <LoadingState message="Loading scammer list..." />

  const fine = rows.filter(isFine)
  const listed = rows.length - fine.length
  const shown = rows.filter((r) => !isFine(r)).filter((r) => filter === 'all' || (filter === 'suspected' ? isSuspected(r) : filter === 'hold' ? r.tradingHold : r.openDisputes.length > 0))
  const loose = rows.filter((r) => isSuspected(r) && !r.tradingHold && !r.isBanned).length
  const heldCount = rows.filter((r) => r.tradingHold).length

  return (
    <div className="sm:p-6 max-w-5xl mx-auto">
      <PageHeader
        className="mb-4"
        title={<><ShieldAlert className="mr-2 inline h-5 w-5 align-[-3px] text-danger" aria-hidden />Scammer List</>}
        hint={
          <Hint title="Who is listed here">
            <p>Accounts tied to a blocked or made-up wallet address, accounts on hold or banned, and accounts with an open dispute against them.</p>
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

      <div className="mb-3 grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap sm:gap-2">
        {([
          ['all', `All (${listed})`],
          ['suspected', `Suspected (${rows.filter(isSuspected).length})`],
          ['hold', `On hold (${heldCount})`],
          ['disputes', `Disputes (${rows.filter((r) => r.openDisputes.length > 0).length})`],
          ['linked', 'Linked'],
        ] as Array<[Filter, string]>).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            aria-pressed={filter === key}
            className={`whitespace-nowrap rounded-full border px-1 py-1.5 text-xs font-medium sm:px-3 transition-colors ${filter === key ? 'bg-primary text-white border-primary' : 'bg-surface text-text-secondary border-border hover:border-primary/40'}`}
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
            <li key={r.id} className="rounded-xl border border-border bg-surface p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="flex min-w-0 items-center gap-1">
                  <UserChip id={r.id} name={r.username} avatarUrl={r.avatarUrl} kycLevel={r.kycLevel} />
                  <Hint kind="info" title="Why this account is listed">
                    {r.blockedAddressLink && <p>{LINK_TEXT[r.blockedAddressLink]}</p>}
                    {r.unusualAddress && <p>Gave an address no real wallet has: <span className="break-all font-mono text-xs">{r.unusualAddress}</span></p>}
                    {r.tradingHold && <p>On hold{r.tradingHoldSince ? ` since ${fmtDateTime(r.tradingHoldSince)}` : ''}: {r.tradingHoldReason || 'no reason given'}</p>}
                    {r.openDisputes.length > 0 && <p>{r.openDisputes.length} open dispute{r.openDisputes.length === 1 ? '' : 's'} against them</p>}
                    <p>KYC: {humanize(r.kycStatus === 'approved' ? r.kycLevel : r.kycStatus)}</p>
                  </Hint>
                </span>
                <div className="flex flex-wrap justify-end gap-1.5">
                  {r.tradingHold && <Badge variant="danger" size="sm">On hold</Badge>}
                  {r.openDisputes.length > 0 && <Badge variant="warning" size="sm">{r.openDisputes.length} open dispute{r.openDisputes.length === 1 ? '' : 's'}</Badge>}
                  {isSuspected(r) && <Badge variant="danger" size="sm">Suspected</Badge>}
                  {r.isTrusted && <Badge variant="default" size="sm">Trusted</Badge>}
                  {r.isBanned && <Badge variant="danger" size="sm">Banned</Badge>}
                  {r.isSuspended && <Badge variant="warning" size="sm">Suspended</Badge>}
                  {r.cleared && hasLink(r) && !r.tradingHold && !r.isBanned && (
                    <button type="button" onClick={() => void review(r)} aria-label={`Review ${r.username ?? r.email} again`} title="Marked fine. Tap to review again" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border text-text-muted"><RotateCcw className="h-4 w-4" aria-hidden /></button>
                  )}
                  {isSuspected(r) && !r.tradingHold && !r.isBanned && (
                    <span className="flex gap-1.5">
                      <button type="button" onClick={() => setHolding(r)} aria-label={`Hold ${r.username ?? r.email}`} title="Hold" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-danger/40 bg-danger/10 text-danger"><Lock className="h-4 w-4" aria-hidden /></button>
                      <button type="button" onClick={() => void clear(r)} aria-label={`Mark ${r.username ?? r.email} as not suspicious`} title="Not suspicious" className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-success/40 bg-success/10 text-success"><Check className="h-4 w-4" aria-hidden /></button>
                    </span>
                  )}
                </div>
              </div>

              {r.openDisputes.length > 0 && (
                <ul className="mt-2 text-xs text-text-secondary space-y-1">
                  {r.openDisputes.map((d) => (
                    <li key={`${d.market}-${d.tradeId}`} className="flex items-baseline justify-between gap-2">
                      <Link
                        href={d.market === 'ctm' ? `/admin/ctm/trades/${d.tradeRef ?? d.tradeId}` : `/admin/trades/${d.tradeId}`}
                        className="min-w-0 truncate text-primary hover:underline"
                      >
                        {d.market === 'ctm' ? 'CTM' : 'USDT'} {d.tradeRef ?? d.tradeId}
                      </Link>
                      <span className="shrink-0 text-text-muted">{fmtDate(d.openedAt)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {fine.length > 0 && (filter === 'all' || filter === 'suspected') && (
        <Section title={`Marked fine (${fine.length})`} className="mt-3">
          <ul className="divide-y divide-border px-3">
            {fine.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-2 py-1.5">
                <UserChip id={r.id} name={r.username} avatarUrl={r.avatarUrl} kycLevel={r.kycLevel} />
                <button type="button" onClick={() => void review(r)} aria-label={`Review ${r.username ?? r.email} again`} className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-text-secondary hover:text-text-primary"><RotateCcw className="h-3.5 w-3.5" aria-hidden />Review again</button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <ConfirmModal
        isOpen={holding !== null}
        onClose={() => setHolding(null)}
        onConfirm={async () => { if (holding) await act(() => adminApi.holdLinkedAccounts([holding.id]), 'Account on hold'); setHolding(null) }}
        title={`Hold ${holding?.username ?? 'this account'}?`}
        description="They will not be able to trade, post ads or withdraw. They can still log in and contact support."
        confirmLabel="Hold account"
        confirmVariant="danger"
      />
    </div>
  )
}
