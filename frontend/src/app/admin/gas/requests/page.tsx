'use client'
import { Suspense, useEffect, useState } from 'react'
import Link from 'next/link'
import { adminApi, type GasCustomRequest } from '@/lib/api'
import { humanize, fmtDate } from '@/lib/fmt'
import { useLiveData } from '@/hooks/useLiveData'
import { useUrlParams } from '@/hooks/useGasRange'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { EmptyState } from '@/components/ui/EmptyState'
import { Badge } from '@/components/ui/Badge'
import { Hint } from '@/components/ui/Hint'
import { Fuel, Plus } from 'lucide-react'
import { UserChip } from '@/components/admin/UserChip'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/Button'

// ─── Helpers ──────────────────────────────────────────────────────────────────

const STATUS_LABELS: Record<GasCustomRequest['status'], string> = {
  pending:   'Pending',
  reviewing: 'Reviewing',
  completed: 'Completed',
  rejected:  'Rejected',
}

function statusVariant(s: GasCustomRequest['status']): 'warning' | 'default' | 'success' | 'danger' {
  if (s === 'pending')   return 'warning'
  if (s === 'reviewing') return 'default'
  if (s === 'completed') return 'success'
  return 'danger'
}

const URGENCY_LABELS: Record<string, string> = { low: 'Low', normal: 'Normal', urgent: 'Urgent' }

const ADD_BTN = 'inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-border px-3 text-sm font-medium text-text-primary hover:bg-surface-alt'
const TEXTAREA = 'w-full px-3 py-2 rounded-xl border border-border bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 resize-none'

const READY_REPLIES: [string, string][] = [
  ['Accepted', 'We accepted your request. We will message you here as soon as your gas is ready.'],
  ['Processing', 'Your request is being processed. We will update you here shortly.'],
  ['Already available', 'This gas is already available. Open the Gas page and pick the network to buy it.'],
  ['Not possible', 'Sorry, we cannot process this request right now.'],
]

function SavedText({ label, text }: { label: string; text: string }) {
  return (
    <div className="rounded-lg bg-surface-alt px-2.5 py-1.5">
      <p className="text-[11px] text-text-muted">{label}</p>
      <p className="whitespace-pre-line text-xs text-text-primary [overflow-wrap:anywhere]">{text}</p>
    </div>
  )
}

// ─── Detail Row ───────────────────────────────────────────────────────────────

function DetailRow({ label, value }: { label: string; value: string | null }) {
  if (!value) return null
  return (
    <div className="flex items-start gap-3 py-1.5 sm:py-2 border-b border-border last:border-0">
      <span className="w-20 shrink-0 text-xs sm:w-32 text-text-muted font-medium">{label}</span>
      <span className="min-w-0 flex-1 text-xs text-text-primary [overflow-wrap:anywhere]">{value}</span>
    </div>
  )
}

// ─── Request Card ─────────────────────────────────────────────────────────────

function RequestCard({
  req, onStatusChange, onReplied,
}: {
  req: GasCustomRequest
  onStatusChange: (id: string, status: GasCustomRequest['status'], notes?: string) => void | Promise<void>
  onReplied: () => void | Promise<void>
}) {
  const [expanded, setExpanded]   = useState(false)
  const [notes, setNotes]         = useState(req.adminNotes ?? '')
  const [saving, setSaving]       = useState(false)
  const [box, setBox]             = useState<'note' | 'reply' | null>(null)
  const [answer, setAnswer]       = useState('')
  const [sending, setSending]     = useState(false)

  async function send() {
    setSending(true)
    try {
      await adminApi.replyGasCustomRequest(req.id, answer.trim())
      toast.success('Reply sent', 'It is in their RupChain Support chat.')
      setAnswer('')
      setBox(null)
      await onReplied()
    } catch (err) {
      toast.error('Reply not sent', err instanceof Error ? err.message : 'Please try again')
    } finally { setSending(false) }
  }

  async function save(status: GasCustomRequest['status']) {
    setSaving(true)
    try { await onStatusChange(req.id, status, notes) }
    finally { setSaving(false) }
  }

  return (
    <div className={`bg-surface shadow-card border rounded-xl overflow-hidden transition-all ${
      req.status === 'pending' ? 'border-warning/40' : 'border-border'
    }`}>
      {/* Summary row */}
      <div className="flex items-center gap-2 px-3 py-2.5 cursor-pointer sm:gap-3 sm:px-5 sm:py-4" onClick={() => setExpanded(e => !e)}>
        <div className="flex-1 min-w-0">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <span className="truncate text-sm font-bold text-text-primary">{req.blockchainName}</span>
            {req.urgency !== 'normal' && <Badge variant={req.urgency === 'urgent' ? 'danger' : req.urgency === 'normal' ? 'default' : 'outline'} size="sm">
              {URGENCY_LABELS[req.urgency] ?? req.urgency}
            </Badge>}
          </div>
          <p className="mt-0.5 truncate text-xs text-text-muted">{req.amount ? `${req.amount} ` : ''}{req.token} · {humanize(req.purpose)} · {fmtDate(req.createdAt)}</p>
        </div>
        <Badge variant={statusVariant(req.status)} size="sm">{STATUS_LABELS[req.status]}</Badge>
        <svg className={`w-4 h-4 text-text-muted transition-transform ${expanded ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </div>

      {/* Expanded detail */}
      {expanded && (
        <div className="border-t border-border px-3 py-3 space-y-3 sm:px-5 sm:py-4">
          <div>
            {req.user && (
              <div className="flex items-center gap-3 border-b border-border py-1.5 sm:py-2">
                <span className="w-20 shrink-0 text-xs font-medium text-text-muted sm:w-32">User</span>
                <UserChip id={req.user.id} name={req.user.username} avatarUrl={req.user.avatarUrl} className="text-xs" />
                {req.user.byEmailOnly && (
                  <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-xs text-warning">Same email only
                    <Hint kind="info" title="Not confirmed">The sender was not signed in. They typed this account&apos;s email, which anyone can do, so this may not be the same person.</Hint>
                  </span>
                )}
              </div>
            )}
            <DetailRow label="Purpose"     value={humanize(req.purpose)} />
            <DetailRow label="Urgency"     value={URGENCY_LABELS[req.urgency] ?? req.urgency} />
            <DetailRow label="Details"     value={req.details} />
            <DetailRow label="Contact"     value={req.contactEmail} />
            <DetailRow label="Sent"        value={fmtDate(req.createdAt)} />
            <DetailRow label="IP Address"  value={req.ipAddress} />
          </div>

          {/* Two separate texts: a note only the team sees, and a reply the person gets from RupChain Support. */}
          <div className="space-y-2">
            {req.adminNotes && box !== 'note' && <SavedText label="Internal note" text={req.adminNotes} />}
            {req.userReply && <SavedText label={`Sent to user${req.repliedAt ? ` · ${fmtDate(req.repliedAt)}` : ''}`} text={req.userReply} />}
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-expanded={box === 'note'} onClick={() => setBox(b => b === 'note' ? null : 'note')} className={ADD_BTN}>
                <Plus className={cn('h-3.5 w-3.5 transition-transform', box === 'note' && 'rotate-45')} aria-hidden />{req.adminNotes ? 'Edit note' : 'Internal note'}
              </button>
              {req.user && !req.user.byEmailOnly ? (
                <button type="button" aria-expanded={box === 'reply'} onClick={() => setBox(b => b === 'reply' ? null : 'reply')} className={ADD_BTN}>
                  <Plus className={cn('h-3.5 w-3.5 transition-transform', box === 'reply' && 'rotate-45')} aria-hidden />Reply to user
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs text-text-muted">Not signed in
                  <Hint kind="info" title="Sent without signing in">There is no confirmed account behind this request, so there is no Support chat to reply in. Use email instead.</Hint>
                </span>
              )}
            </div>
            {box === 'note' && (
              <div className="space-y-2">
                <textarea rows={2} maxLength={1000} value={notes} onChange={e => setNotes(e.target.value)} aria-label="Internal note" placeholder="Only the team sees this" className={TEXTAREA} />
                <Button size="sm" variant="secondary" disabled={saving || notes === (req.adminNotes ?? '')} onClick={() => void save(req.status).then(() => setBox(null))}>Save note</Button>
              </div>
            )}
            {box === 'reply' && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {READY_REPLIES.map(([name, text]) => (
                    <button key={name} type="button" onClick={() => setAnswer(text)} className="rounded-full border border-border px-2.5 py-1 text-xs text-text-secondary hover:bg-surface-alt">{name}</button>
                  ))}
                </div>
                <textarea rows={3} maxLength={1000} value={answer} onChange={e => setAnswer(e.target.value)} aria-label="Reply to user" placeholder="Sent as RupChain Support" className={TEXTAREA} />
                <Button size="sm" variant="primary" disabled={!answer.trim()} loading={sending} onClick={() => void send()}>Send</Button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {req.contactEmail && (
              <a href={`mailto:${req.contactEmail}?subject=${encodeURIComponent(`Your RupChain gas request: ${req.blockchainName}`)}`}
                className="inline-flex min-h-[36px] items-center rounded-lg border border-border px-3 text-sm font-medium text-text-primary hover:bg-surface-alt">
                Email
              </a>
            )}
            {req.status === 'pending' && (
              <Button size="sm" variant="primary" disabled={saving} onClick={() => save('reviewing')}>
                Start Reviewing
              </Button>
            )}
            {req.status !== 'completed' && req.status !== 'rejected' && (
              <Button size="sm" variant="primary" disabled={saving} onClick={() => save('completed')}>
                Mark Completed
              </Button>
            )}
            {req.status !== 'rejected' && (
              <Button size="sm" variant="ghost" disabled={saving} onClick={() => save('rejected')}>
                Reject
              </Button>
            )}
            {req.status !== 'pending' && req.status !== 'reviewing' && (
              <Button size="sm" variant="secondary" disabled={saving} onClick={() => save('pending')}>
                Reopen
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

type StatusFilter = 'all' | GasCustomRequest['status']
const FILTERS: StatusFilter[] = ['all', 'pending', 'reviewing', 'completed', 'rejected']
const isFilter = (v: string | null): v is StatusFilter => !!v && (FILTERS as string[]).includes(v)
const LIMIT = 20

function GasRequestsInner() {
  // The selected tab lives in the URL so it survives refresh and back/forward navigation.
  const url = useUrlParams()
  const rawStatus = url.get('status')
  const statusFilter: StatusFilter = isFilter(rawStatus) ? rawStatus : 'all'
  const [pageState, setPageState] = useState({ key: statusFilter, page: 1 })
  const page = pageState.key === statusFilter ? pageState.page : 1
  const setPage = (p: number | ((n: number) => number)) =>
    setPageState({ key: statusFilter, page: typeof p === 'function' ? p(page) : p })
  const [actionMsg, setActionMsg] = useState<string | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)

  // The status filter is applied by the server BEFORE pagination, and the key changes with
  // the tab/page, so a tab switch always refetches (and discards any older in-flight response).
  const q = useLiveData(() => {
    const params: Record<string, string | number | undefined> = { page, limit: LIMIT }
    if (statusFilter !== 'all') params.status = statusFilter
    return adminApi.getGasCustomRequests(params)
  }, `requests|${statusFilter}|${page}`, 60_000)

  const data = q.data
  const requests = data?.requests ?? []
  const counts = data?.counts
  const total = data?.pagination.total ?? 0
  const totalPages = data?.pagination.totalPages ?? 1

  // A status change on the last item of the last page can leave the current page empty.
  useEffect(() => {
    if (data && data.requests.length === 0 && page > 1) setPageState({ key: statusFilter, page: Math.max(1, data.pagination.totalPages) })
  }, [data, page, statusFilter])

  function selectTab(s: StatusFilter) {
    if (s === statusFilter) return
    url.set({ status: s === 'all' ? null : s })
  }

  async function handleStatusChange(id: string, status: GasCustomRequest['status'], adminNotes?: string) {
    setActionErr(null)
    try {
      await adminApi.updateGasCustomRequest(id, { status, adminNotes })
    } catch (err) {
      // Nothing was changed locally, so the card and counts keep their original state.
      setActionErr(`Couldn't update the request: ${err instanceof Error ? err.message : 'unknown error'}`)
      return
    }
    setActionMsg(`Request updated to ${STATUS_LABELS[status]}.`)
    setTimeout(() => setActionMsg(null), 3000)
    // Reconcile list and counts right away: a request that no longer matches this tab disappears.
    await q.refresh()
  }

  const label = statusFilter === 'all' ? 'All' : STATUS_LABELS[statusFilter]

  if (q.error && !data) return <ErrorState title={q.error} onRetry={() => { void q.refresh() }} />

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-text-primary sm:text-2xl">Custom Gas Requests <Hint title="Custom Gas Requests">People who asked for gas on a blockchain we do not support yet. Open one to read the details, add an internal note, reply to the person in their RupChain Support chat (or by email) and set its status.</Hint></h1>
          <p className="text-text-muted text-sm mt-0.5" aria-live="polite">
            {!data ? 'Loading…' : statusFilter === 'all'
              ? `${total} total`
              : `${total} ${label.toLowerCase()} of ${counts?.all ?? total} total`}
          </p>
        </div>
        <Link href="/admin/gas">
          <Button size="sm" variant="secondary">← Gas<span className="hidden sm:inline">&nbsp;Operations</span></Button>
        </Link>
      </div>

      {actionMsg && (
        <div className="px-4 py-3 bg-success/10 border border-success/20 rounded-xl text-success text-sm">{actionMsg}</div>
      )}
      {actionErr && (
        <div role="alert" className="px-4 py-3 bg-danger/10 border border-danger/20 rounded-xl text-danger text-sm">{actionErr}</div>
      )}
      {q.stale && (
        <div className="px-4 py-2 bg-warning/10 border border-warning/20 rounded-xl text-warning text-xs">
          Couldn&apos;t refresh just now — showing the last loaded results. {q.error}
        </div>
      )}

      {/* Status filter tabs, each with its count over the full dataset */}
      <div className="admin-toolbar gap-2" role="group" aria-label="Filter by status">
        {FILTERS.map((s) => (
          <button key={s} type="button" onClick={() => selectTab(s)} aria-pressed={statusFilter === s}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors border focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
              statusFilter === s ? 'bg-primary text-white border-primary' : 'bg-surface text-text-secondary border-border hover:bg-surface-alt'
            }`}>
            {s === 'all' ? 'All' : STATUS_LABELS[s]}
            {counts && <span className={`ml-1.5 tabular-nums ${statusFilter === s ? 'text-white/80' : 'text-text-muted'}`}>{counts[s]}</span>}
          </button>
        ))}
      </div>

      {/* Cards */}
      {!data ? (
        <LoadingState message="Loading custom requests..." />
      ) : requests.length === 0 ? (
        <EmptyState
          icon={Fuel}
          title={statusFilter === 'all' ? 'No requests yet' : `No ${label.toLowerCase()} requests`}
          description={statusFilter === 'all' ? 'Custom gas requests from users will appear here.' : `There are no requests with the status “${label}”.`}
        />
      ) : (
        <div className="space-y-3">
          {requests.map(req => (
            <RequestCard key={req.id} req={req} onStatusChange={handleStatusChange} onReplied={async () => { await q.refresh() }} />
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between bg-surface border border-border rounded-xl px-4 py-3">
          <p className="text-text-muted text-sm">Page {page} of {totalPages} · {total} {statusFilter === 'all' ? '' : `${label.toLowerCase()} `}requests</p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Prev</Button>
            <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Next</Button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function GasRequestsPage() {
  return (
    <Suspense fallback={<LoadingState message="Loading custom requests..." />}>
      <GasRequestsInner />
    </Suspense>
  )
}
