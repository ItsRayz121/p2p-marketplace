'use client'
import { PayMethods } from '@/components/admin/PayMethods'
import { UserChip } from '@/components/admin/UserChip'
import { useState, useCallback, useEffect } from 'react'
import Link from 'next/link'
import { ctmApi } from '@/lib/api'
import { fmtDate, humanize } from '@/lib/fmt'
import { usePolling } from '@/hooks/usePolling'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { EmptyState } from '@/components/ui/EmptyState'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Megaphone, ExternalLink } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'

interface CtmToken {
  id: string
  symbol: string
  name: string
}

interface CtmListingRow {
  id: string
  side: 'buy' | 'sell'
  pricePerUnit: string
  availableAmount: string
  totalAmount: string
  minOrderTokens: string
  maxOrderTokens: string
  status: string
  createdAt: string
  token: { id: string; symbol: string; name: string }
  merchantProfile: { user: { id: string; username: string; avatarUrl?: string | null } }
  resolvedPaymentMethods?: Array<{ label: string }>
}

interface ListingsResponse {
  listings: CtmListingRow[]
  total: number
  page: number
  limit: number
  totalPages: number
}

const statusVariant = (s: string) => {
  if (s === 'active') return 'success'
  if (s === 'paused') return 'warning'
  if (s === 'expired' || s === 'cancelled') return 'danger'
  return 'default'
}

export default function AdminCtmAdsPage() {
  const [tokens, setTokens] = useState<CtmToken[]>([])
  const [tokenId, setTokenId] = useState<string>('all')
  const [side, setSide] = useState<'buy' | 'sell'>('buy')
  const [statusFilter, setStatusFilter] = useState('active')
  const [page, setPage] = useState(1)

  const [listings, setListings] = useState<CtmListingRow[]>([])
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const limit = 20

  useEffect(() => {
    ctmApi.adminListTokens({ limit: 200 })
      .then((data) => setTokens((data.tokens ?? []) as CtmToken[]))
      .catch(() => {})
  }, [])

  const fetchListings = useCallback(async () => {
    try {
      const params: Record<string, string | number> = { side, page, limit }
      if (statusFilter !== 'all') params.status = statusFilter
      if (tokenId !== 'all') params.tokenId = tokenId
      const data = await ctmApi.adminGetListings(params) as unknown as ListingsResponse
      setListings(data.listings ?? [])
      setTotal(data.total ?? 0)
      setTotalPages(data.totalPages ?? 1)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load listings')
    } finally {
      setLoading(false)
    }
  }, [side, statusFilter, tokenId, page])

  usePolling(fetchListings, 30_000, true, [side, statusFilter, tokenId, page])

  if (loading) return <LoadingState message="Loading CTM listings..." />
  if (error && listings.length === 0) return <ErrorState title={error} onRetry={fetchListings} />

  return (
    <div className="space-y-5">
      <PageHeader
        title="CTM Marketplace"
        subtitle={<>{total.toLocaleString()} {side} {total === 1 ? 'listing' : 'listings'}</>}
      />

      <div className="bg-surface shadow-card p-4 rounded-xl border border-border admin-filters flex flex-wrap items-center gap-3">
        <div className="grid grid-cols-2 overflow-hidden rounded-lg border border-border max-lg:!col-span-full max-lg:!w-full lg:inline-grid">
          {(['buy', 'sell'] as const).map((s) => (
            <button
              key={s}
              onClick={() => { setSide(s); setPage(1); setLoading(true) }}
              className={`px-4 py-1.5 text-sm font-medium capitalize transition-colors ${
                side === s ? (s === 'buy' ? 'bg-success text-white' : 'bg-danger text-white') : 'bg-surface text-text-muted hover:text-text-secondary'
              }`}
            >
              {s} tokens
            </button>
          ))}
        </div>
        <select
          value={tokenId}
          onChange={(e) => { setTokenId(e.target.value); setPage(1); setLoading(true) }}
          className="px-3 py-2 border border-border rounded-lg text-sm text-text-primary bg-surface focus:outline-none focus:ring-2 focus:ring-primary"
        >
          <option value="all">All Tokens</option>
          {tokens.map((t) => (
            <option key={t.id} value={t.id}>{t.symbol} — {t.name}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value); setPage(1); setLoading(true) }}
          className="px-3 py-2 border border-border rounded-lg text-sm text-text-primary bg-surface focus:outline-none focus:ring-2 focus:ring-primary"
        >
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="completed">Completed</option>
          <option value="expired">Expired</option>
          <option value="cancelled">Cancelled</option>
          <option value="all">All Statuses</option>
        </select>
      </div>

      {listings.length === 0 ? (
        <EmptyState icon={Megaphone} title="No listings found" description="No listings match the current filters." />
      ) : (
        <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="rec w-full text-sm">
              <thead className="bg-surface border-b border-border">
                <tr>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Token</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Merchant</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Price</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Available</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Limits (PKR)</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Payment Methods</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Status</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {listings.map((l) => (
                  <tr key={l.id} className="hover:bg-surface/50 transition-colors">
                    <td className="r-5 r-bare r-first px-4 py-3 font-medium text-text-primary" data-label="Token">{l.token.symbol}<span className="ml-1.5 text-xs font-normal text-text-muted lg:hidden">{fmtDate(l.createdAt)}</span></td>
                    <td className="r-4 px-4 py-3" data-label="Merchant"><UserChip id={l.merchantProfile.user.id} name={l.merchantProfile.user.username} avatarUrl={l.merchantProfile.user.avatarUrl} /></td>
                    <td className="r-2 px-4 py-3 text-text-primary" data-label="Price/Unit">{Number(l.pricePerUnit).toLocaleString()}</td>
                    <td className="r-2 px-4 py-3 text-text-primary" data-label="Available">{Number(l.availableAmount).toLocaleString()}<span className="max-lg:hidden"> / {Number(l.totalAmount).toLocaleString()} {l.token.symbol}</span></td>
                    <td className="r-4 px-4 py-3 text-text-secondary" data-label="Order Limits">{(Number(l.minOrderTokens) * Number(l.pricePerUnit)).toLocaleString()} – {(Number(l.maxOrderTokens) * Number(l.pricePerUnit)).toLocaleString()}</td>
                    <td className="r-4 r-bare r-second px-4 py-3 text-text-secondary" data-label="Payment Methods"><PayMethods names={l.resolvedPaymentMethods?.map((m) => m.label)} /></td>
                    <td className="r-3 r-bare r-end r-third px-4 py-3" data-label="Status">
                      <Badge variant={statusVariant(l.status)} size="sm">{humanize(l.status)}</Badge>
                    </td>
                    <td className="r-hide px-4 py-3 text-text-secondary" data-label="Created">{fmtDate(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-border">
              <p className="text-text-muted text-sm">Page {page} of {totalPages}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => { setPage((p) => p - 1); setLoading(true) }}>Prev</Button>
                <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => { setPage((p) => p + 1); setLoading(true) }}>Next</Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
