'use client'

import { Hint } from '@/components/ui/Hint'
import { useEffect, useState, useCallback } from 'react'
import { Mail, Download, Search } from 'lucide-react'
import { blogApi, ApiError, type NewsletterSubscriber } from '@/lib/api'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { toast } from '@/lib/toast'
import { useAuthStore } from '@/store/auth.store'

const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '')
const PAGE_SIZE = 50

function fmtDate(d: string): string {
  return new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

export default function AdminSubscribersPage() {
  const [rows, setRows] = useState<NewsletterSubscriber[]>([])
  const [total, setTotal] = useState(0)
  const [junkTotal, setJunkTotal] = useState(0)
  const [confirmJunk, setConfirmJunk] = useState(false)
  const [page, setPage] = useState(1)
  const [q, setQ] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const res = await blogApi.adminSubscribers({ page, pageSize: PAGE_SIZE, q: search || undefined })
      setRows(res.subscribers)
      setTotal(res.total)
      setJunkTotal(res.junkTotal ?? 0)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load subscribers')
    } finally {
      setLoading(false)
    }
  }, [page, search])

  useEffect(() => { void load() }, [load])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  function submitSearch(e: React.FormEvent) {
    e.preventDefault()
    setPage(1)
    setSearch(q.trim())
  }

  async function removeJunk() {
    try {
      const { removed } = await blogApi.adminRemoveJunkSubscribers()
      toast.success(`${removed} address${removed === 1 ? '' : 'es'} removed`)
      setPage(1)
      await load()
    } catch (err) {
      toast.error('Not removed', err instanceof Error ? err.message : 'Please try again')
    } finally {
      setConfirmJunk(false)
    }
  }

  async function exportCsv() {
    if (exporting) return
    setExporting(true)
    try {
      const token = useAuthStore.getState().accessToken
      const res = await fetch(`${API_BASE}/api/v1/blog/subscribers/export`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      })
      if (!res.ok) throw new Error('Export failed')
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `newsletter-subscribers-${new Date().toISOString().slice(0, 10)}.csv`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch {
      window.alert('Could not export CSV. Try again.')
    } finally {
      setExporting(false)
    }
  }

  return (
    <div className="max-w-5xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <h1 className="flex items-center gap-2 text-xl font-bold text-text-primary sm:text-2xl">
          <Mail size={22} className="text-primary" aria-hidden /> Newsletter Subscribers
          <Hint title="Newsletter Subscribers">Emails from the blog signup box. Rows marked &ldquo;Not real&rdquo; are test addresses or code typed in by scanning bots. New ones like that are refused.</Hint>
        </h1>
        <button
          onClick={exportCsv}
          disabled={exporting || total === 0}
          className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-semibold text-text-secondary hover:bg-surface-alt disabled:opacity-50"
        >
          <Download size={15} /> {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>

      <div className="admin-toolbar mb-4 flex flex-wrap items-center gap-3">
        <form onSubmit={submitSearch} className="relative flex-1 min-w-[200px] max-w-sm">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search email…"
            className="w-full rounded-lg border border-border bg-canvas py-2 pl-9 pr-3 text-sm text-text-primary placeholder:text-text-muted focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </form>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm text-text-muted">{total.toLocaleString('en-US')} total{junkTotal > 0 ? ` · ${junkTotal} not real` : ''}</span>
          {junkTotal > 0 && (
            <button type="button" onClick={() => setConfirmJunk(true)} className="min-h-[36px] text-sm font-semibold text-danger hover:underline">Remove {junkTotal} not real</button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="py-16 text-center text-sm text-text-muted">Loading…</div>
      ) : error ? (
        <div className="py-16 text-center text-sm text-rose-500">{error}</div>
      ) : rows.length === 0 ? (
        <div className="py-16 text-center text-text-muted">
          <p className="text-sm">{search ? 'No matching subscribers.' : 'No subscribers yet — signups from the blog will appear here.'}</p>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-border bg-surface">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-alt/50 text-left text-xs font-semibold uppercase tracking-wide text-text-muted">
                  <th className="px-4 py-3">Email</th>
                  <th className="hidden px-4 py-3 sm:table-cell">Source</th>
                  <th className="hidden px-4 py-3 sm:table-cell">Country</th>
                  <th className="px-4 py-3 text-right">Subscribed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-alt/40">
                    <td className="px-4 py-3 font-medium text-text-primary">
                      <a href={`mailto:${r.email}`} className="hover:text-primary hover:underline">{r.email}</a>
                      {r.looksFake && <span className="ml-2 rounded bg-danger/10 px-1.5 py-0.5 text-[11px] font-medium text-danger">Not real</span>}
                    </td>
                    <td className="hidden px-4 py-3 text-text-muted sm:table-cell">{r.source ?? '—'}</td>
                    <td className="hidden px-4 py-3 text-text-muted sm:table-cell">{r.country ?? '—'}</td>
                    <td className="px-4 py-3 text-right text-text-muted">{fmtDate(r.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="mt-6 flex items-center justify-center gap-3">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-text-secondary hover:bg-surface-alt disabled:opacity-50"
              >
                ← Previous
              </button>
              <span className="text-sm text-text-muted">Page {page} of {totalPages}</span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-text-secondary hover:bg-surface-alt disabled:opacity-50"
              >
                Next →
              </button>
            </div>
          )}
        </>
      )}

      <ConfirmModal
        isOpen={confirmJunk}
        onClose={() => setConfirmJunk(false)}
        onConfirm={removeJunk}
        title={`Remove ${junkTotal} address${junkTotal === 1 ? '' : 'es'} that cannot be real?`}
        description="Only rows marked “Not real” are deleted: test domains such as example.com and code typed in by scanning bots. This cannot be undone."
        confirmLabel="Remove"
        confirmVariant="danger"
      />
    </div>
  )
}
