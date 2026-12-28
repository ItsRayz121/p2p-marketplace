'use client'
import { Button } from '@/components/ui/Button'
import { BadgeCheck, Globe } from 'lucide-react'
import { UserChip } from '@/components/admin/UserChip'
import { fmtDate, humanize } from '@/lib/fmt'
import { useState, useCallback, useEffect } from 'react'
import { ctmApi } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { Modal } from '@/components/ui/Modal'

interface TokenRequest {
  id: string; tokenName: string; tokenSymbol: string; description: string
  officialWebsite?: string; evidenceUrl?: string; status: string; adminNote?: string
  reviewedAt?: string; createdAt: string; user: { id: string; username: string; avatarUrl?: string | null; email: string }
}

const SETTLEMENT_TYPES = ['MANUAL', 'ON_CHAIN', 'HYBRID']
const RISK_TIERS = ['low', 'medium', 'high', 'extreme']

// Status filter tabs — "All" first + default so the admin sees the full history
// (pending, approved, rejected), not just the actionable queue.
const STATUS_TABS: { value: string; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
]

const STATUS_BADGE: Record<string, string> = {
  pending:  'bg-yellow-500/15 text-yellow-700 dark:text-yellow-300',
  approved: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  rejected: 'bg-red-500/15 text-red-700 dark:text-red-300',
}
const statusBadgeClass = (s: string) => STATUS_BADGE[s] ?? 'bg-surface-alt text-text-secondary'

export default function AdminTokenQueuePage() {
  const [requests, setRequests] = useState<TokenRequest[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [statusTab, setStatusTab] = useState('all')
  const [approveModal, setApproveModal] = useState<TokenRequest | null>(null)
  const [rejectModal, setRejectModal] = useState<TokenRequest | null>(null)
  const [rejectNote, setRejectNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({
    slug: '', symbol: '', name: '', description: '', settlementType: 'MANUAL',
    riskTier: 'high', network: '', officialWebsite: '', logoUrl: '',
    maxListingAmount: '', minTradeAmountPkr: '',
  })

  const fetchQueue = useCallback(async () => {
    try {
      const res = await ctmApi.adminGetTokenQueue({ status: statusTab, page, limit: 20 })
      const data = res as { requests: TokenRequest[]; total: number }
      setRequests(data.requests ?? [])
      setTotal(data.total ?? 0)
    } catch {
      // ignore
    } finally {
      setLoading(false)
    }
  }, [statusTab, page])

  // Immediate refetch when the tab or page changes (usePolling only refreshes on
  // its interval, so without this a filter change would lag up to 30s).
  useEffect(() => { void fetchQueue() }, [fetchQueue])

  usePolling(fetchQueue, 30000)

  const handleApprove = async () => {
    if (!approveModal) return
    setSubmitting(true)
    try {
      await ctmApi.adminApproveTokenRequest(approveModal.id, {
        ...form,
        maxListingAmount: form.maxListingAmount ? parseFloat(form.maxListingAmount) : undefined,
        minTradeAmountPkr: form.minTradeAmountPkr ? parseFloat(form.minTradeAmountPkr) : undefined,
      })
      setApproveModal(null)
      await fetchQueue()
    } catch (err: unknown) {
      alert((err as Error).message ?? 'Failed to approve')
    } finally {
      setSubmitting(false)
    }
  }

  const handleReject = async () => {
    if (!rejectModal || !rejectNote.trim()) return
    setSubmitting(true)
    try {
      await ctmApi.adminRejectTokenRequest(rejectModal.id, { adminNote: rejectNote })
      setRejectModal(null); setRejectNote('')
      await fetchQueue()
    } catch (err: unknown) {
      alert((err as Error).message ?? 'Failed to reject')
    } finally {
      setSubmitting(false)
    }
  }

  const openApprove = (r: TokenRequest) => {
    // The request form saves the network as its own line in the description.
    const network = /^Network: (.+)$/m.exec(r.description)?.[1]?.trim() ?? ''
    const description = r.description.replace(/^Network: .+$\n?/m, '').trim()
    setForm({ slug: r.tokenSymbol.toLowerCase(), symbol: r.tokenSymbol, name: r.tokenName, description, settlementType: 'MANUAL', riskTier: 'high', network, officialWebsite: r.officialWebsite ?? '', logoUrl: '', maxListingAmount: '', minTradeAmountPkr: '' })
    setApproveModal(r)
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl sm:text-2xl font-bold text-text-primary">Token Request Queue ({total})</h1>
      </div>

      {/* Status filter tabs */}
      <div className="grid grid-cols-4 gap-1.5 sm:flex sm:gap-2">
        {STATUS_TABS.map((t) => (
          <button
            key={t.value}
            onClick={() => { setStatusTab(t.value); setPage(1) }}
            className={`rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors sm:px-3 sm:text-sm ${
              statusTab === t.value
                ? 'bg-primary text-white border-primary'
                : 'bg-surface text-text-secondary border-border hover:bg-surface-alt'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <div key={i} className="bg-surface shadow-card border border-border rounded-xl h-24 animate-pulse" />)}</div>
      ) : requests.length === 0 ? (
        <div className="text-center py-16 text-text-muted">
          {statusTab === 'all' ? 'No token requests yet.' : `No ${statusTab} token requests.`}
        </div>
      ) : (
        <div className="space-y-2.5">
          {requests.map((r) => (
            <article key={r.id} className="rounded-xl border border-border bg-surface p-3 shadow-card sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="min-w-0 truncate font-semibold text-text-primary">{r.tokenName} <span className="font-normal text-text-muted">{r.tokenSymbol}</span></h3>
                <span className={`shrink-0 text-xs px-2 py-0.5 rounded-full capitalize ${statusBadgeClass(r.status)}`}>{humanize(r.status)}</span>
              </div>
              <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-text-secondary [overflow-wrap:anywhere]">{r.description}</p>
              <div className="mt-2 flex items-center gap-3 border-t border-border pt-2 text-xs text-text-muted">
                <UserChip id={r.user.id} name={r.user.username} avatarUrl={r.user.avatarUrl} />
                <span className="ml-auto shrink-0">{fmtDate(r.createdAt)}</span>
                {r.officialWebsite && <a href={r.officialWebsite} target="_blank" rel="noopener noreferrer" aria-label="Official website" title="Official website" className="shrink-0 text-primary"><Globe className="h-4 w-4" aria-hidden /></a>}
                {r.evidenceUrl && <a href={r.evidenceUrl} target="_blank" rel="noopener noreferrer" aria-label="Proof link" title="Proof link" className="shrink-0 text-primary"><BadgeCheck className="h-4 w-4" aria-hidden /></a>}
              </div>
              {r.status === 'rejected' && r.adminNote && (
                <p className="mt-2 text-xs text-danger"><span className="font-semibold">Why:</span> {r.adminNote}{r.reviewedAt && ` (${fmtDate(r.reviewedAt)})`}</p>
              )}
              {r.status === 'pending' && (
                <div className="mt-2.5 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
                  <Button size="sm" variant="secondary" onClick={() => { setRejectModal(r); setRejectNote('') }}>Reject</Button>
                  <Button size="sm" variant="primary" onClick={() => openApprove(r)}>Approve and create</Button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      {total > 20 && (
        <div className="flex justify-center gap-2">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} className="px-4 py-2 border border-border rounded-lg text-sm disabled:opacity-40">Prev</button>
          <span className="px-4 py-2 text-sm text-text-muted">Page {page}</span>
          <button onClick={() => setPage((p) => p + 1)} disabled={requests.length < 20} className="px-4 py-2 border border-border rounded-lg text-sm disabled:opacity-40">Next</button>
        </div>
      )}

      {/* Approve modal */}
      <Modal
        isOpen={!!approveModal}
        onClose={() => setApproveModal(null)}
        title={approveModal ? `Create Token: ${approveModal.tokenName}` : 'Create Token'}
        size="lg"
        footer={
          <div className="flex gap-3">
            <button onClick={() => setApproveModal(null)} className="flex-1 border border-border py-2.5 rounded-xl text-sm font-medium">Cancel</button>
            <button onClick={handleApprove} disabled={submitting} className="flex-1 bg-green-600 text-white py-2.5 rounded-xl text-sm font-semibold disabled:opacity-60">
              {submitting ? 'Creating…' : 'Create & Approve'}
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          {[['slug', 'Slug (URL-safe)*'], ['symbol', 'Symbol*'], ['name', 'Name*']].map(([key, label]) => (
            <div key={key} className={key === 'name' ? 'col-span-2' : ''}>
              <label className="block text-xs font-medium text-text-primary mb-1">{label}</label>
              <input type="text" value={(form as Record<string, string>)[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2 text-sm focus:outline-none" />
            </div>
          ))}
          <div className="col-span-2">
            <label className="block text-xs font-medium text-text-primary mb-1">Description*</label>
            <textarea rows={3} value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2 text-sm focus:outline-none resize-none" />
          </div>
          <div>
            <label className="block text-xs font-medium text-text-primary mb-1">Settlement Type</label>
            <select value={form.settlementType} onChange={(e) => setForm((f) => ({ ...f, settlementType: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2 text-sm bg-surface text-text-primary focus:outline-none">
              {SETTLEMENT_TYPES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-text-primary mb-1">Risk Tier</label>
            <select value={form.riskTier} onChange={(e) => setForm((f) => ({ ...f, riskTier: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2 text-sm bg-surface text-text-primary focus:outline-none">
              {RISK_TIERS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-text-primary mb-1">Network</label>
            <input type="text" value={form.network} onChange={(e) => setForm((f) => ({ ...f, network: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2 text-sm focus:outline-none" placeholder="e.g. Pi Mainnet" />
          </div>
          <div>
            <label className="block text-xs font-medium text-text-primary mb-1">Logo URL</label>
            <input type="url" value={form.logoUrl} onChange={(e) => setForm((f) => ({ ...f, logoUrl: e.target.value }))} className="w-full border border-border rounded-xl px-3 py-2 text-sm focus:outline-none" />
          </div>
        </div>
      </Modal>

      {/* Reject modal */}
      <Modal
        isOpen={!!rejectModal}
        onClose={() => setRejectModal(null)}
        title={rejectModal ? `Reject: ${rejectModal.tokenName}` : 'Reject Request'}
        size="md"
        footer={
          <div className="flex gap-3">
            <button onClick={() => setRejectModal(null)} className="flex-1 border border-border py-2.5 rounded-xl text-sm font-medium">Cancel</button>
            <button onClick={handleReject} disabled={submitting || !rejectNote.trim()} className="flex-1 bg-red-600 text-white py-2.5 rounded-xl text-sm font-semibold disabled:opacity-60">
              {submitting ? 'Rejecting…' : 'Reject Request'}
            </button>
          </div>
        }
      >
        <div>
          <label className="block text-sm font-medium text-text-primary mb-1.5">Admin Note *</label>
          <textarea rows={3} value={rejectNote} onChange={(e) => setRejectNote(e.target.value)} placeholder="Reason for rejection…" className="w-full border border-border rounded-xl px-3 py-2.5 text-sm focus:outline-none resize-none" />
        </div>
      </Modal>
    </div>
  )
}
