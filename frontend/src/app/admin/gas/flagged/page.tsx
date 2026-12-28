'use client'
import { cn } from '@/lib/utils'
import { humanize, fmtDateTime } from '@/lib/fmt'
import { AddressText } from '@/components/ui/AddressText'
import { AddressFlag } from '@/components/admin/AddressFlag'
import Link from 'next/link'
import { Hint } from '@/components/ui/Hint'
import { useState, useCallback, useEffect } from 'react'
import { adminApi } from '@/lib/api'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { EmptyState } from '@/components/ui/EmptyState'
import { Button } from '@/components/ui/Button'
import { Flag } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { useAuthStore } from '@/store/auth.store'
import { Modal } from '@/components/ui/Modal'
import { PageHeader } from '@/components/ui/PageHeader'

type FlaggedOrder = {
  id: string
  orderId: string
  reasons: string
  riskScore: number
  status: string
  reviewedBy: string | null
  reviewedAt: string | null
  adminNote: string | null
  createdAt: string
  order: {
    orderRef: string
    chain: string
    status: string
    toAddress: string
    gasAmountUSD: number
    paymentAmount: number
    createdAt: string
    ipAddress: string | null
  }
}

function riskColor(score: number) {
  if (score >= 80) return 'text-danger font-bold'
  if (score >= 50) return 'text-warning font-semibold'
  return 'text-text-muted'
}

function statusVariant(s: string): 'warning' | 'success' | 'danger' | 'default' {
  if (s === 'pending_review') return 'warning'
  if (s === 'reviewed_ok') return 'success'
  if (s === 'reviewed_blocked') return 'danger'
  return 'default'
}

function parseReasons(raw: string): string[] {
  try { return JSON.parse(raw) as string[] } catch { return [raw] }
}

/** The codes the risk check stores, in words. */
const REASON: Record<string, string> = {
  UNUSUAL_ADDRESS: 'Unusual address',
  LOOKALIKE_ADDRESS: 'Copy of a known address',
  KNOWN_EXCHANGE_WALLET: 'Exchange wallet',
  HIGH_DEST_FREQUENCY: 'Many orders to this address',
  SUSPICIOUS_VELOCITY: 'Many orders in one hour',
  GUEST_LIMIT_CYCLING: 'Guest at the daily limit',
}
const reasonText = (r: string) => REASON[r] ?? humanize(r)

const STATUS_LABEL: Record<string, string> = { pending_review: 'To review', reviewed_ok: 'Approved', reviewed_blocked: 'Blocked' }

function Reasons({ raw }: { raw: string }) {
  return (
    <span className="flex flex-wrap gap-1">
      {parseReasons(raw).map((r) => <Badge key={r} variant="warning" size="sm" className="max-w-full whitespace-normal">{reasonText(r)}</Badge>)}
    </span>
  )
}

export default function GasFlaggedPage() {
  const user = useAuthStore((s) => s.user)
  const isAdmin = user?.role === 'admin' || user?.role === 'super_admin'

  const [items, setItems] = useState<FlaggedOrder[]>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  const [reviewing, setReviewing] = useState<FlaggedOrder | null>(null)
  const [reviewAction, setReviewAction] = useState<'reviewed_ok' | 'reviewed_blocked'>('reviewed_ok')
  const [reviewNote, setReviewNote] = useState('')
  const [reviewSaving, setReviewSaving] = useState(false)

  const LIMIT = 20

  const fetchItems = useCallback(async (p = 1, status = statusFilter) => {
    setLoading(true)
    setError(null)
    try {
      const res = await adminApi.listFlaggedOrders(status || undefined, p, LIMIT)
      setItems(res.flagged)
      setTotal(res.total)
      setPage(p)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load flagged orders')
    } finally {
      setLoading(false)
    }
  }, [statusFilter])

  useEffect(() => { fetchItems(1) }, [fetchItems])

  function flash(msg: string) {
    setSuccessMsg(msg)
    setTimeout(() => setSuccessMsg(null), 3500)
  }

  function openReview(item: FlaggedOrder) {
    setReviewing(item)
    setReviewAction('reviewed_ok')
    setReviewNote('')
  }

  async function submitReview() {
    if (!reviewing) return
    setReviewSaving(true)
    try {
      await adminApi.reviewFlaggedOrder(reviewing.id, reviewAction, reviewNote || undefined)
      flash(`Order ${reviewing.order.orderRef} ${reviewAction === 'reviewed_ok' ? 'approved' : 'blocked'}.`)
      setReviewing(null)
      fetchItems(page)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to submit review')
    } finally {
      setReviewSaving(false)
    }
  }

  const totalPages = Math.ceil(total / LIMIT)

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-2 [&>select]:w-40">
        <PageHeader
          title="Flagged Orders"
          hint={<Hint title="Flagged Orders">Gas orders the risk check found unusual. They wait here until you approve or block them.</Hint>}
        />
        <select
          aria-label="Status"
          className="border border-border rounded-lg px-3 py-2 text-sm"
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); fetchItems(1, e.target.value) }}
        >
          <option value="">All statuses</option>
          <option value="pending_review">To review</option>
          <option value="reviewed_ok">Approved</option>
          <option value="reviewed_blocked">Blocked</option>
        </select>
      </div>

      {successMsg && (
        <div className="px-4 py-3 bg-success/10 border border-success/20 rounded-xl text-success text-sm">{successMsg}</div>
      )}
      {error && (
        <div className="px-4 py-3 bg-danger/10 border border-danger/20 rounded-xl text-danger text-sm">{error}</div>
      )}

      {loading && <LoadingState message="Loading flagged orders..." />}
      {!loading && error && <ErrorState title={error} onRetry={() => fetchItems(1)} />}
      {!loading && !error && items.length === 0 && (
        <EmptyState icon={Flag} title="No flagged orders" description={statusFilter ? 'No orders with this status.' : 'No orders have been flagged.'} />
      )}

      {!loading && items.length > 0 && (
        <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
          <table className="rec w-full text-sm">
            <thead className="border-b border-border bg-surface">
              <tr>
                {['Order', 'Destination', 'Risk', 'Reasons', 'Status', 'Flagged', 'Actions'].map((h) => (
                  <th key={h} className="px-4 py-3 text-left font-medium text-text-muted last:text-right">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {items.map((item) => (
                <tr key={item.id} className="transition-colors hover:bg-surface-alt/40">
                  <td className="r-8 r-bare r-first px-4 py-3">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <EntityLogo type="chain" slug={item.order.chain} size="xs" />
                      <Link href={`/admin/gas/orders/${item.order.orderRef}`} className="min-w-0 truncate font-mono text-xs text-primary hover:underline">{item.order.orderRef}</Link>
                      <span className="shrink-0 text-xs text-text-muted">{usd(item.order.gasAmountUSD)}</span>
                    </span>
                  </td>
                  <td className="r-12 r-bare px-4 py-3">
                    <span className="flex min-w-0 items-center gap-1 lg:max-w-[15rem]"><AddressText value={item.order.toAddress} label="destination address" /><AddressFlag address={item.order.toAddress} /></span>
                  </td>
                  <td className="r-2 px-4 py-3"><span className={riskColor(item.riskScore)}>{item.riskScore}</span></td>
                  <td className="r-7 r-bare px-4 py-3"><Reasons raw={item.reasons} /></td>
                  <td className="r-4 r-bare r-end r-second px-4 py-3"><Badge variant={statusVariant(item.status)} size="sm">{STATUS_LABEL[item.status] ?? humanize(item.status)}</Badge></td>
                  <td className="r-hide whitespace-nowrap px-4 py-3 text-xs text-text-muted">{fmtDateTime(item.createdAt)}</td>
                  <td className="r-3 r-bare r-end px-4 py-3 text-right">
                    {item.status === 'pending_review' && isAdmin && <Button size="sm" variant="secondary" onClick={() => openReview(item)}>Review</Button>}
                    {item.status !== 'pending_review' && item.adminNote && <Hint kind="info" title="Admin note">{item.adminNote}</Hint>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-2">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => fetchItems(page - 1)}>Prev</Button>
          <span className="text-sm text-text-muted">Page {page} / {totalPages}</span>
          <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => fetchItems(page + 1)}>Next</Button>
        </div>
      )}

      {/* Review Modal */}
      <Modal
        isOpen={!!reviewing}
        onClose={() => setReviewing(null)}
        title="Review Flagged Order"
        size="md"
        footer={
          <div className="flex gap-3">
            <Button variant="secondary" className="flex-1" onClick={() => setReviewing(null)} disabled={reviewSaving}>Cancel</Button>
            <Button className="flex-1" onClick={submitReview} disabled={reviewSaving}>
              {reviewSaving ? 'Saving...' : 'Submit Review'}
            </Button>
          </div>
        }
      >
        {reviewing && (
          <div className="space-y-4">
            <div className="bg-surface rounded-xl p-4 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-text-muted">Order Ref</span>
                <span className="font-medium">{reviewing.order.orderRef}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Chain</span>
                <span className="font-medium inline-flex items-center gap-1.5">
                  <EntityLogo type="chain" slug={reviewing.order.chain} size="xs" />
                  {reviewing.order.chain}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Amount</span>
                <span className="font-medium">{usd(reviewing.order.gasAmountUSD)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Risk Score</span>
                <span className={riskColor(reviewing.riskScore)}>{reviewing.riskScore} / 100</span>
              </div>
              <div>
                <span className="mb-1 block text-text-muted">Destination</span>
                <span className="flex items-center gap-1"><AddressText value={reviewing.order.toAddress} label="destination address" /><AddressFlag address={reviewing.order.toAddress} /></span>
              </div>
              <div>
                <span className="mb-1 block text-text-muted">Reasons</span>
                <Reasons raw={reviewing.reasons} />
              </div>
              {reviewing.order.ipAddress && (
                <div className="flex justify-between">
                  <span className="text-text-muted">IP</span>
                  <code className="text-xs bg-surface-alt px-1 rounded">{reviewing.order.ipAddress}</code>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-text-muted">Decision</p>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Decision">
                {([['reviewed_ok', 'Approve', 'border-success bg-success/10 text-success'], ['reviewed_blocked', 'Block', 'border-danger bg-danger/10 text-danger']] as const).map(([id, label, on]) => (
                  <button key={id} type="button" role="radio" aria-checked={reviewAction === id} onClick={() => setReviewAction(id)}
                    className={cn('min-h-[44px] rounded-lg border text-sm font-semibold', reviewAction === id ? on : 'border-border text-text-secondary')}>{label}</button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-text-muted block mb-1">Admin Note (optional)</label>
              <textarea
                className="w-full border border-border rounded-lg px-3 py-2 text-sm resize-none"
                rows={2}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder="Internal note..."
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}

function usd(v: number) {
  return `$${Number(v).toFixed(2)}`
}
