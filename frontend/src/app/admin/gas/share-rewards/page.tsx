'use client'
import { humanize, fmtDateTime } from '@/lib/fmt'
import { UserChip } from '@/components/admin/UserChip'
import Link from 'next/link'
import { useState, useEffect, useCallback } from 'react'
import { shareApi } from '@/lib/api'
import type { ShareRewardAdminRow } from '@/lib/api'
import { toast } from '@/lib/toast'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { ExternalLink } from 'lucide-react'
import { PromotionsNav } from '@/components/admin/promotions/PromotionsNav'
import { XVerificationSettings } from '@/components/admin/promotions/XVerificationSettings'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'

const FILTERS = ['submitted', 'changes_required', 'approved', 'used', 'rejected', 'all'] as const

export default function AdminShareRewardsPage() {
  const [status, setStatus] = useState<(typeof FILTERS)[number]>('submitted')
  const [rows, setRows] = useState<ShareRewardAdminRow[] | null>(null)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError('')
    try { setRows(await shareApi.adminList(status)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Failed to load') }
  }, [status])

  useEffect(() => { setRows(null); void load() }, [load])

  async function approve(id: string) {
    setBusyId(id)
    try {
      const r = await shareApi.adminApprove(id)
      toast.success(`Approved. Drew a ${r.discountPct}% discount.`)
      await load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Approve failed') }
    finally { setBusyId(null) }
  }

  async function recheck(id: string) {
    setBusyId(id)
    try {
      const r = await shareApi.adminRecheck(id)
      if (r.ran) toast.success(`Check finished: ${r.outcome ?? 'done'}`)
      else toast.error(r.reason ?? 'Could not run the check')
      await load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Check failed') }
    finally { setBusyId(null) }
  }

  async function reject(id: string) {
    const reason = window.prompt('Reason shown to the user (optional):', 'The post is missing the required details or is not public.')
    if (reason === null) return
    setBusyId(id)
    try {
      await shareApi.adminReject(id, reason)
      toast.success('Rejected')
      await load()
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Reject failed') }
    finally { setBusyId(null) }
  }

  return (
    <div className="max-w-4xl mx-auto sm:px-4 sm:py-6 space-y-4">
      <PromotionsNav active="rewards" current="/admin/gas/share-rewards" />
      <PageHeader
        title={<>Share &amp; Earn posts</>}
        hint={<Hint title="Share x Earn posts">Open each X post and check it is public and about the order. Approving draws a random fee discount (default 20–50%, high end rare) for the user&apos;s next gas order. Limits and the test-account list are in Config → Share &amp; Earn.</Hint>}
      />

      <XVerificationSettings />

      <div className="admin-toolbar gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f}
            onClick={() => setStatus(f)}
            className={`rounded-full px-3 py-1 text-xs font-medium capitalize ${status === f ? 'bg-primary text-white' : 'bg-surface-alt text-text-secondary hover:text-text-primary'}`}
          >
            {humanize(f)}
          </button>
        ))}
      </div>

      {error && <ErrorState description={error} onRetry={() => void load()} />}
      {!error && rows === null && <LoadingState />}
      {rows && rows.length === 0 && <p className="text-sm text-text-muted py-8 text-center">Nothing here.</p>}

      <div className="space-y-3">
        {rows?.map((r) => (
          <div key={r.id} className="space-y-1.5 rounded-xl border border-border bg-surface p-3 sm:p-4">
            <div className="flex items-center justify-between gap-2">
              <UserChip id={r.user.id} name={r.user.username} />
              <Badge variant={r.status === 'approved' || r.status === 'used' ? 'success' : r.status === 'rejected' ? 'outline' : 'default'} size="sm">
                {humanize(r.status)}{r.discountPct ? ` · ${r.discountPct}%` : ''}
              </Badge>
            </div>
            <div className="flex items-center justify-between gap-2 text-xs text-text-muted">
              {r.order
                ? <span className="flex min-w-0 items-center gap-1.5"><Link href={`/admin/gas/orders/${r.order.orderRef}`} className="truncate font-mono text-primary hover:underline">{r.order.orderRef}</Link><span className="shrink-0">{r.order.amount} {r.order.chain}</span></span>
                : <span>Order not found</span>}
              <span className="shrink-0 whitespace-nowrap">{fmtDateTime(r.createdAt)}</span>
            </div>
            <a href={r.postUrl} target="_blank" rel="noopener noreferrer" className="flex min-w-0 items-center gap-1 text-sm text-primary hover:underline">
              <span className="truncate">{r.postUrl.replace(/^https?:\/\//, '')}</span><ExternalLink className="h-3.5 w-3.5 flex-shrink-0" aria-hidden />
            </a>
            {r.verifyStatus && (
              <div className={`rounded-lg border p-2 text-xs ${r.verifyStatus === 'passed' ? 'border-success/30 bg-success/10 text-success' : r.verifyStatus === 'failed' ? 'border-warning/30 bg-warning/10 text-warning' : 'border-border bg-surface-alt text-text-secondary'}`}>
                <p className="font-semibold">
                  Automated check: {r.verifyStatus === 'passed' ? 'all requirements found' : r.verifyStatus === 'failed' ? 'needs changes' : 'inconclusive, check by hand'}
                  {r.postAuthor ? ` · by @${r.postAuthor}` : ''}{r.postCreatedAt ? ` · posted ${fmtDateTime(r.postCreatedAt)}` : ''}
                </p>
                {r.verifyIssues.length > 0 && <ul className="mt-1 list-disc pl-4">{r.verifyIssues.map((i) => <li key={i}>{i}</li>)}</ul>}
                {r.verifyStatus === 'passed' && <p className="mt-1 opacity-80">The post carries this order&apos;s link, but it cannot prove who wrote it. Glance at the author before approving.</p>}
              </div>
            )}
            {r.rejectionReason && <p className="text-xs text-danger">Reason: {r.rejectionReason}</p>}
            {(r.status === 'submitted' || r.status === 'changes_required') && (
              <div className="grid grid-cols-3 gap-2 pt-1 sm:flex">
                <Button size="sm" loading={busyId === r.id} onClick={() => approve(r.id)}>Approve</Button>
                <Button size="sm" variant="secondary" disabled={busyId === r.id} onClick={() => reject(r.id)}>Reject</Button>
                <Button size="sm" variant="secondary" disabled={busyId === r.id} onClick={() => recheck(r.id)}>Re-check</Button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
