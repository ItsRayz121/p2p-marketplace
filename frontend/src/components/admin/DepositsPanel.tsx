'use client'
import { Hint } from '@/components/ui/Hint'
import { FullAddress } from '@/components/ui/AddressText'
import { UserChip } from '@/components/admin/UserChip'
import { useState, useCallback } from 'react'
import { adminApi } from '@/lib/api'
import { fmtDate, fmtDateTime } from '@/lib/fmt'
import { chainTxId } from '@/lib/explorers'
import { usePolling } from '@/hooks/usePolling'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { EmptyState } from '@/components/ui/EmptyState'
import { Badge } from '@/components/ui/Badge'
import { ArrowDownToLine } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { toast } from '@/lib/toast'

// ─── Types ─────────────────────────────────────────────────────────────────────

type DepositStatus = 'detected' | 'credited' | 'rejected'

interface Deposit {
  id: string
  txHash: string
  chain: string
  asset: string
  symbol: string
  fromAddress: string
  toAddress: string
  amount: string
  confirmations: number
  userId: string | null
  user?: { id: string; username: string; email: string } | null
  status: DepositStatus
  rejectionReason?: string | null
  detectedAt: string
  creditedAt?: string | null
}

interface DepositsResponse {
  deposits: Deposit[]
  pagination: { page: number; limit: number; total: number; pages: number }
}

// ─── Display helpers ─────────────────────────────────────────────────────────────

type StatusFilter = 'all' | 'detected' | 'credited' | 'rejected'

const STATUS_TABS: { value: StatusFilter; label: string }[] = [
  { value: 'all',      label: 'All' },
  { value: 'credited', label: 'Credited' },
  { value: 'detected', label: 'Pending' },
  { value: 'rejected', label: 'Rejected' },
]

const statusVariant = (s: DepositStatus): 'default' | 'success' | 'warning' | 'danger' | 'outline' => {
  if (s === 'credited') return 'success'
  if (s === 'detected') return 'warning'
  if (s === 'rejected') return 'danger'
  return 'outline'
}

const statusLabel = (s: DepositStatus): string => {
  const labels: Record<DepositStatus, string> = {
    detected: 'Pending',
    credited: 'Credited',
    rejected: 'Rejected',
  }
  return labels[s] ?? s
}

// Deposit.chain is the ChainConfig id (ethereum, bsc, polygon, …), not a network label.
const EXPLORER_TX_BASE: Record<string, string> = {
  bsc:      'https://bscscan.com/tx',
  ethereum: 'https://etherscan.io/tx',
  polygon:  'https://polygonscan.com/tx',
  arbitrum: 'https://arbiscan.io/tx',
  optimism: 'https://optimistic.etherscan.io/tx',
  base:     'https://basescan.org/tx',
  aptos:    'https://explorer.aptoslabs.com/txn',
  tron:     'https://tronscan.org/#/transaction',
}

const explorerTxUrl = (chain: string, txHash: string): string | null => {
  const base = EXPLORER_TX_BASE[chain.toLowerCase()]
  return base ? `${base}/${chainTxId(txHash)}${chain.toLowerCase() === 'aptos' ? '?network=mainnet' : ''}` : null
}

// ─── Component ─────────────────────────────────────────────────────────────────

export default function DepositsPanel() {
  const [deposits, setDeposits] = useState<Deposit[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('credited')

  const [selected, setSelected] = useState<Deposit | null>(null)
  const [modalOpen, setModalOpen] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [creditReason, setCreditReason] = useState('')
  const [rejectReason, setRejectReason] = useState('')
  const [confirmCredit, setConfirmCredit] = useState(false)
  const [confirmReject, setConfirmReject] = useState(false)

  const limit = 20

  // Detection-path liveness (Moralis webhook vs RPC poller backstop).
  const [health, setHealth] = useState<Awaited<ReturnType<typeof adminApi.getDepositDetectionHealth>> | null>(null)
  const fetchHealth = useCallback(async () => {
    try { setHealth(await adminApi.getDepositDetectionHealth()) } catch { /* banner is best-effort */ }
  }, [])
  usePolling(fetchHealth, 60_000)

  const [aptosSweepBusy, setAptosSweepBusy] = useState(false)
  const runAptosSweep = async () => {
    setAptosSweepBusy(true)
    try {
      const s = await adminApi.runAptosStragglerSweep()
      toast.success('Aptos sweep run', `scanned ${s.scanned}, swept ${s.swept} (${s.totalUsdt} USDT), failed ${s.failed}`)
      void fetchHealth()
    } catch (err) {
      if ((err as { code?: string })?.code === 'TOTP_REQUIRED') return
      toast.error('Aptos sweep failed', (err as Error)?.message ?? 'Unknown error')
    } finally {
      setAptosSweepBusy(false)
    }
  }

  const fetchDeposits = useCallback(async () => {
    try {
      const params: Record<string, string | number | undefined> = { page, limit }
      if (statusFilter !== 'all') params.status = statusFilter
      const data = await adminApi.getDeposits(params) as DepositsResponse
      setDeposits(data.deposits ?? [])
      setTotal(data.pagination?.total ?? 0)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load deposits')
    } finally {
      setLoading(false)
    }
  }, [page, statusFilter])

  usePolling(fetchDeposits, 30_000, true, [page, statusFilter])

  function openModal(d: Deposit) {
    setSelected(d)
    setCreditReason('')
    setRejectReason('')
    setActionError(null)
    setModalOpen(true)
  }

  async function handleForceCredit() {
    if (!selected || !creditReason.trim()) return
    setBusy(true)
    setActionError(null)
    try {
      await adminApi.forceCreditDeposit(selected.id, { reason: creditReason.trim() })
      setConfirmCredit(false)
      setModalOpen(false)
      fetchDeposits()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to credit deposit')
    } finally {
      setBusy(false)
    }
  }

  async function handleReject() {
    if (!selected || !rejectReason.trim()) return
    setBusy(true)
    setActionError(null)
    try {
      await adminApi.rejectDeposit(selected.id, { reason: rejectReason.trim() })
      setConfirmReject(false)
      setModalOpen(false)
      fetchDeposits()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to reject deposit')
    } finally {
      setBusy(false)
    }
  }

  async function handleRefresh() {
    if (!selected) return
    setBusy(true)
    setActionError(null)
    try {
      await adminApi.refreshDepositConfirmations(selected.id)
      fetchDeposits()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to refresh confirmations')
    } finally {
      setBusy(false)
    }
  }

  const totalPages = Math.ceil(total / limit)

  if (loading) return <LoadingState message="Loading deposits..." />
  if (error && deposits.length === 0) return <ErrorState title={error} onRetry={fetchDeposits} />

  return (
    <div className="space-y-5">
      {/* Detection-path liveness: stale Moralis + healthy poller = stream broken,
          backstop carrying detection. */}
      {health && (() => {
        const moralisAt = health.moralisLastWebhookAt ? new Date(health.moralisLastWebhookAt) : null
        const moralisAgeH = moralisAt ? (Date.now() - moralisAt.getTime()) / 3_600_000 : null
        const pollerAt = health.evmPoller?.at ? new Date(health.evmPoller.at) : null
        const pollerAgeMin = pollerAt ? (Date.now() - pollerAt.getTime()) / 60_000 : null
        const pollerStale = pollerAgeMin === null || pollerAgeMin > 10
        const moralisStale = moralisAgeH === null || moralisAgeH > 24
        const aptosAt = health.aptosPoller?.at ? new Date(health.aptosPoller.at) : null
        const aptosStale = !aptosAt || (Date.now() - aptosAt.getTime()) / 60_000 > 10
        const sweep = health.aptosDepositSweep
        const sweepDisabled = !!sweep?.disabled
        const sweepAt = sweep?.at ? new Date(sweep.at) : null
        const sweepStale = !sweepDisabled && (!sweepAt || (Date.now() - sweepAt.getTime()) / 60_000 > 20)
        const checks = [
          {
            name: 'Moralis webhook', stale: moralisStale, serious: false,
            value: moralisAt ? fmtDateTime(moralisAt) : 'No delivery yet',
            help: moralisStale ? 'Nothing arrived in the last 24 hours. The network scanner is finding deposits instead.' : 'Moralis tells us about new deposits as they happen.',
          },
          {
            name: 'EVM scanner', stale: pollerStale, serious: true,
            value: pollerStale ? 'Not running' : fmtDateTime(pollerAt),
            help: pollerStale ? `Deposits may be missed. Check the workers. Last run: ${pollerAt ? fmtDateTime(pollerAt) : 'never'}.` : 'Backup check that reads the networks directly.',
          },
          {
            name: 'Aptos scanner', stale: aptosStale, serious: true,
            value: aptosStale ? 'Not running' : fmtDateTime(aptosAt),
            help: aptosStale ? `Aptos deposits may be missed. Check the workers. Last run: ${aptosAt ? fmtDateTime(aptosAt) : 'never'}.` : 'Reads Aptos for new deposits.',
          },
          {
            name: 'Aptos sweep', stale: sweepStale, serious: true,
            value: sweepDisabled ? 'Off' : sweepStale ? 'Not running' : fmtDateTime(sweepAt),
            help: sweepDisabled
              ? 'Automatic sweeping is off. Deposited USDT stays on user addresses; use Collect Aptos to top up the hot wallet when needed.'
              : `${sweepStale ? 'Aptos withdrawals may fail with "insufficient balance". Check the workers. ' : 'Moves Aptos deposits to the hot wallet. '}Last run: ${sweepAt ? fmtDateTime(sweepAt) : 'never'}${typeof sweep?.swept === 'number' ? `, swept ${sweep.swept}, failed ${sweep.failed ?? 0}` : ''}.`,
          },
        ]
        const problems = checks.filter((c) => c.stale)
        const serious = problems.some((c) => c.serious)
        return (
          <div className={`rounded-xl border px-3 py-2 text-sm ${serious ? 'border-danger/40 bg-danger/5' : problems.length > 0 ? 'border-warning/40 bg-warning/5' : 'border-border bg-surface'}`}>
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 shrink-0 rounded-full ${serious ? 'bg-danger' : problems.length > 0 ? 'bg-warning' : 'bg-success'}`} aria-hidden />
              <span className="whitespace-nowrap font-medium text-text-primary"><span className="max-sm:hidden">Deposit detection</span><span className="sm:hidden">Detection</span></span>
              <span className={`whitespace-nowrap text-xs ${serious ? 'font-semibold text-danger' : 'text-text-muted'}`}>{problems.length === 0 ? 'Healthy' : `${problems.length} issue${problems.length === 1 ? '' : 's'}`}</span>
              <Hint kind={problems.length > 0 ? 'issue' : 'info'} title="Deposit detection">
                {checks.map((c) => <p key={c.name}><b>{c.name}:</b> {c.value}. {c.help}</p>)}
              </Hint>
              <span className="ml-auto flex items-center gap-0.5">
                <Button size="sm" variant="secondary" className="whitespace-nowrap" onClick={runAptosSweep} disabled={aptosSweepBusy}>
                  {aptosSweepBusy ? 'Moving…' : 'Collect Aptos'}
                </Button>
                <Hint title="Collect Aptos deposits">
                  <p>Moves USDT that users sent to their own Aptos deposit addresses into our Aptos hot wallet, so there is enough there to pay Aptos withdrawals.</p>
                  <p>User balances do not change. It asks for your 2FA code.</p>
                </Hint>
              </span>
            </div>
          </div>
        )
      })()}

      {/* Status filter tabs */}
      <div className="admin-toolbar max-w-full gap-1 sm:rounded-xl sm:border sm:border-border sm:bg-surface sm:p-1">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.value}
            onClick={() => { setStatusFilter(tab.value); setPage(1); setLoading(true) }}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              statusFilter === tab.value
                ? 'bg-primary text-white'
                : 'text-text-muted hover:text-text-primary'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {deposits.length === 0 ? (
        <EmptyState
          icon={ArrowDownToLine}
          title="No deposits"
          description={`No ${statusFilter === 'all' ? '' : STATUS_TABS.find((t) => t.value === statusFilter)?.label.toLowerCase() ?? ''} deposits found.`}
        />
      ) : (
        <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="rec w-full text-sm">
              <thead className="bg-surface border-b border-border">
                <tr>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">User</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Amount</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Chain</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Confirms</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Status</th>
                  <th className="text-left px-4 py-3 font-medium text-text-muted">Date</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {deposits.map((d) => (
                  <tr key={d.id} className="hover:bg-surface/50 transition-colors">
                    {/* Phones: who, how much, status and View on one line; the whole transaction under it. */}
                    <td className="r-12 r-bare r-first lg:hidden">
                      <div className="flex items-center gap-2 text-xs">
                        <UserChip id={d.userId} name={d.user?.username ?? (d.userId ? undefined : 'Unknown')} className="flex-1" />
                        <span className="shrink-0 whitespace-nowrap font-semibold text-text-primary">{d.amount} {d.symbol}</span>
                        <span className="max-w-[4rem] shrink-0 truncate text-[10px] uppercase text-text-muted" title={d.chain}>{d.chain}</span>
                        <Badge variant={statusVariant(d.status)} size="sm">{statusLabel(d.status)}</Badge>
                        <button type="button" onClick={() => openModal(d)} className="rec-btn shrink-0 rounded-lg border border-border px-2.5 text-xs font-medium text-text-primary">{d.status === 'credited' ? 'View' : 'Review'}</button>
                      </div>
                    </td>
                    <td className="r-hide px-4 py-3" data-label="User">
                      <UserChip id={d.userId} name={d.user?.username ?? (d.userId ? undefined : 'Unknown address')} />
                    </td>
                    <td className="r-hide px-4 py-3" data-label="Amount">
                      <p className="font-semibold text-text-primary">{d.amount} {d.symbol}</p>
                    </td>
                    <td className="r-12 r-bare r-last px-4 py-3 text-sm text-text-secondary lg:w-[34%]" data-label="Chain">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="w-14 shrink-0 truncate text-[11px] uppercase max-lg:hidden" title={d.chain}>{d.chain}</span>
                        {d.txHash && <FullAddress value={chainTxId(d.txHash)} href={explorerTxUrl(d.chain, d.txHash)} label="transaction" max={11} copy={false} />}
                      </div>
                    </td>
                    <td className="r-hide px-4 py-3 text-text-secondary text-xs" data-label="Confirms">
                      {d.confirmations}
                    </td>
                    <td className="r-hide px-4 py-3" data-label="Status">
                      <Badge variant={statusVariant(d.status)} size="sm">
                        {statusLabel(d.status)}
                      </Badge>
                    </td>
                    <td className="r-hide px-4 py-3 text-text-secondary text-xs" data-label="Date">
                      <div className="min-w-0">
                        <p>{fmtDate(d.detectedAt)}</p>
                        {d.creditedAt && (
                          <p className="text-text-muted">credited: {fmtDate(d.creditedAt)}</p>
                        )}
                      </div>
                    </td>
                    <td className="r-hide px-4 py-3 text-right">
                      <Button size="sm" variant="secondary" className="rec-btn" onClick={() => openModal(d)}>
                        {d.status === 'credited' ? 'View' : 'Review'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-between px-4 py-3 border-t border-border">
              <p className="text-text-muted text-sm">Page {page} of {totalPages} ({total} total)</p>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Prev</Button>
                <Button size="sm" variant="secondary" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Next</Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Detail / Review Modal ───────────────────────────────────────────── */}
      <Modal isOpen={modalOpen} onClose={() => setModalOpen(false)} title="Deposit Details" size="lg">
        {selected && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-4 p-4 bg-surface rounded-xl text-sm">
              <div>
                <p className="text-text-muted">User</p>
                <UserChip id={selected.userId} name={selected.user?.username} />
              </div>
              <div>
                <p className="text-text-muted">Amount</p>
                <p className="font-semibold text-text-primary">{selected.amount} {selected.symbol}</p>
                <p className="text-text-muted mt-2">Chain</p>
                <p className="text-text-primary uppercase">{selected.chain}</p>
              </div>
              <div>
                <p className="text-text-muted">Status</p>
                <Badge variant={statusVariant(selected.status)}>{statusLabel(selected.status)}</Badge>
              </div>
              <div>
                <p className="text-text-muted">Confirmations</p>
                <p className="text-text-secondary">{selected.confirmations}</p>
              </div>
              <div className="col-span-2">
                <p className="text-text-muted">To Address</p>
                <FullAddress value={selected.toAddress} label="address" />
              </div>
              <div className="col-span-2">
                <p className="text-text-muted">Transaction</p>
                <FullAddress value={chainTxId(selected.txHash)} href={explorerTxUrl(selected.chain, selected.txHash)} label="transaction" />
              </div>
              <div>
                <p className="text-text-muted">Detected</p>
                <p className="text-text-secondary">{fmtDateTime(selected.detectedAt)}</p>
              </div>
              {selected.creditedAt && (
                <div>
                  <p className="text-text-muted">Credited</p>
                  <p className="text-text-secondary">{fmtDateTime(selected.creditedAt)}</p>
                </div>
              )}
            </div>

            {selected.rejectionReason && (
              <div className="px-4 py-3 bg-danger/5 border border-danger/20 rounded-xl text-sm text-danger">
                Rejection reason: {selected.rejectionReason}
              </div>
            )}

            {actionError && (
              <div className="px-3 py-2 bg-danger/10 border border-danger/20 rounded-lg text-danger text-sm">
                {actionError}
              </div>
            )}

            {selected.status === 'credited' ? (
              <p className="text-text-muted text-sm text-center">This deposit has been credited to the user&apos;s balance.</p>
            ) : (
              <div className="space-y-4">
                {selected.userId ? (
                  <div>
                    <label className="block text-sm font-medium text-text-primary mb-1.5">
                      Force-credit reason (10–500 chars)
                    </label>
                    <textarea
                      value={creditReason}
                      onChange={(e) => setCreditReason(e.target.value)}
                      rows={2}
                      placeholder="e.g. Verified on-chain via block explorer — RPC was down when detected"
                      className="w-full px-3 py-2 border border-border rounded-lg text-sm text-text-primary bg-surface focus:outline-none focus:ring-2 focus:ring-primary resize-none"
                    />
                    <p className="text-xs text-text-muted mt-1">
                      Credits the deposit to the user&apos;s balance after on-chain verification. Use only for stuck/pending deposits.
                    </p>
                  </div>
                ) : (
                  <div className="px-4 py-3 bg-warning/5 border border-warning/20 rounded-xl text-sm text-warning">
                    This deposit has no associated user (unknown deposit address) — it cannot be credited.
                  </div>
                )}

                <div>
                  <label className="block text-sm font-medium text-text-primary mb-1.5">
                    Reject reason (10–500 chars)
                  </label>
                  <textarea
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    rows={2}
                    placeholder="e.g. Duplicate / spam token / tx reverted"
                    className="w-full px-3 py-2 border border-border rounded-lg text-sm text-text-primary bg-surface focus:outline-none focus:ring-2 focus:ring-danger resize-none"
                  />
                </div>

                <div className="flex gap-3 pt-1">
                  <Button
                    variant="secondary"
                    onClick={handleRefresh}
                    disabled={busy}
                    className="flex-1"
                  >
                    Refresh Confirms
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => { if (rejectReason.trim().length >= 10) setConfirmReject(true) }}
                    disabled={busy || rejectReason.trim().length < 10}
                    className="flex-1"
                  >
                    Reject
                  </Button>
                  {selected.userId && (
                    <Button
                      variant="primary"
                      onClick={() => { if (creditReason.trim().length >= 10) setConfirmCredit(true) }}
                      disabled={busy || creditReason.trim().length < 10}
                      className="flex-1"
                    >
                      Force Credit
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <ConfirmModal
        isOpen={confirmCredit}
        onClose={() => setConfirmCredit(false)}
        onConfirm={handleForceCredit}
        title="Force-Credit Deposit"
        description={`Credit ${selected?.amount} ${selected?.symbol} to ${selected?.user?.username ?? 'the user'}? This verifies the tx on-chain and adds the balance. This cannot be undone.`}
        confirmLabel="Force Credit"
        confirmVariant="primary"
      />

      <ConfirmModal
        isOpen={confirmReject}
        onClose={() => setConfirmReject(false)}
        onConfirm={handleReject}
        title="Reject Deposit"
        description={`Reject this ${selected?.amount} ${selected?.symbol} deposit? It will not be credited.`}
        confirmLabel="Reject"
        confirmVariant="danger"
      />
    </div>
  )
}
