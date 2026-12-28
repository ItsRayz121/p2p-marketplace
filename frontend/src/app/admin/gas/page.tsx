'use client'
import { Fact, Facts } from '@/components/ui/Facts'
import { Hint } from '@/components/ui/Hint'
import { AddressText } from '@/components/ui/AddressText'
import { useState, useCallback, useEffect } from 'react'
import { Suspense } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { adminApi, apiRequest, type GasFinancialKpi } from '@/lib/api'
import { fmtDate } from '@/lib/fmt'
import { usePolling } from '@/hooks/usePolling'
import { LoadingState } from '@/components/ui/LoadingState'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Modal } from '@/components/ui/Modal'
import { useAuthStore } from '@/store/auth.store'
import { chainDisplayName } from '@/lib/chainDisplayName'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { paymentOrdersHref, parseGasOrderFilters } from '@/lib/adminRoutes'
import { PageHeader } from '@/components/ui/PageHeader'

// ─── Types ────────────────────────────────────────────────────────────────────

interface GasWallet {
  chain: string
  address: string
  friendlyAddress?: string | null
  isActive: boolean
  balance: number | null
  balanceUsd: number | null
  nativeSymbol: string
  status: 'healthy' | 'low' | 'paused' | 'unavailable' | 'rpc_error' | 'price_unavailable'
  pauseReason: 'manual' | 'low_balance' | null
  alertThresholdUsd: number | null
  pauseThresholdUsd: number | null
  lastBalanceRefreshAt: string | null
}

interface GasStats {
  todayOrders: number
  todayRevenue: string | number
  pendingCount: number
  failedCount: number
  refundPendingCount: number
  pendingCustomRequests: number
  wallet: GasWallet | null
  wallets: GasWallet[]
  aptosGas?: { address: string; balance: number | null; minApt: number; lowApt: boolean } | null
  today:   GasFinancialKpi
  allTime: GasFinancialKpi
}

interface RpcTestResult {
  chain: string
  rpc: { reachable: boolean; blockNumber: number | null; latencyMs: number; isStale: boolean; error: string | null }
  signer: { ok: boolean; derivedAddress: string | null; walletAddress: string; addressMatch: boolean | null; error: string | null }
  allClear: boolean
}


// ─── Helpers ──────────────────────────────────────────────────────────────────


function fmtNative(amount: string | number): string {
  const n = parseFloat(String(amount))
  return n >= 1 ? String(Math.round(n)) : n.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
}

function fmtRelativeTime(iso: string | null): string {
  if (!iso) return 'Never'
  const diff = Date.now() - new Date(iso).getTime()
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  return fmtDate(iso)
}

function walletStatusVariant(s: string): 'success' | 'warning' | 'danger' | 'default' {
  if (s === 'healthy') return 'success'
  if (s === 'low') return 'warning'
  if (s === 'price_unavailable') return 'warning'
  if (s === 'paused' || s === 'rpc_error') return 'danger'
  return 'default'
}

function walletStatusLabel(s: string, pauseReason?: string | null): string {
  if (s === 'paused' && pauseReason === 'manual') return 'Manually Paused'
  if (s === 'paused' && pauseReason === 'low_balance') return 'Low Balance Paused'
  const labels: Record<string, string> = {
    healthy:           'Healthy',
    low:               'Low Balance',
    paused:            'Paused',
    unavailable:       'Balance Unknown',
    rpc_error:         'RPC Error',
    price_unavailable: 'Price Unavailable',
  }
  return labels[s] ?? s
}

function walletHealthDot(s: string): string {
  if (s === 'healthy') return 'bg-green-500'
  if (s === 'low') return 'bg-yellow-400'
  if (s === 'price_unavailable') return 'bg-orange-400'
  if (s === 'paused' || s === 'rpc_error') return 'bg-red-500'
  return 'bg-border-strong'
}

function estimatedDeliveries(wallet: GasWallet): number | null {
  if (wallet.balanceUsd === null || wallet.balanceUsd <= 0) return null
  // Heuristic average gas cost per delivery: $0.15 (covers all chains)
  // This is a rough estimate — replace with chain-specific actuals once tracked
  const AVG_GAS_COST_USD = 0.15
  return Math.floor(wallet.balanceUsd / AVG_GAS_COST_USD)
}

// ─── RPC Test Modal ───────────────────────────────────────────────────────────

function RpcTestModal({ result, onClose }: { result: RpcTestResult; onClose: () => void }) {
  const row = (label: string, ok: boolean | null, value: string) => (
    <div className="flex items-start gap-3 py-2 border-b border-border last:border-0">
      <span className={`mt-0.5 w-4 h-4 rounded-full flex-shrink-0 ${ok === true ? 'bg-success' : ok === false ? 'bg-danger' : 'bg-text-muted'}`} />
      <div>
        <p className="text-sm font-medium text-text-primary">{label}</p>
        <p className="text-xs text-text-muted">{value}</p>
      </div>
    </div>
  )

  return (
    <Modal
      isOpen={!!result}
      onClose={onClose}
      title={`RPC Health: ${result.chain}`}
      size="md"
      footer={<Button variant="secondary" onClick={onClose} className="w-full">Close</Button>}
    >
      <div className={`-mx-6 -mt-5 px-6 py-3 mb-4 ${result.allClear ? 'bg-success/10' : 'bg-danger/10'}`}>
        <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${result.allClear ? 'bg-success/20 text-success' : 'bg-danger/20 text-danger'}`}>
          {result.allClear ? 'All Clear' : 'Issues Found'}
        </span>
      </div>
      <div className="space-y-1">
        {row('RPC Reachable', result.rpc.reachable, result.rpc.reachable ? `Block #${result.rpc.blockNumber?.toLocaleString()} · ${result.rpc.latencyMs}ms` : (result.rpc.error ?? 'Unreachable'))}
        {result.rpc.isStale && row('Stale Node', false, 'Block number has not advanced in 5+ minutes')}
        {row('Signer Available', result.signer.ok, result.signer.ok ? 'Private key or mnemonic is accessible' : (result.signer.error ?? 'No key found'))}
        {row('Address Derivation', result.signer.addressMatch, result.signer.derivedAddress ? `Derived: ${result.signer.derivedAddress.slice(0, 10)}… matches DB` : 'Legacy key — no derivation check')}
        {row('Latest Block Reachable', result.rpc.reachable && result.rpc.blockNumber !== null, result.rpc.blockNumber !== null ? `Block #${result.rpc.blockNumber.toLocaleString()}` : 'N/A')}
      </div>
    </Modal>
  )
}

// ─── WalletCard ───────────────────────────────────────────────────────────────

// Chains that settle USDT refunds on their own network — their native hot-wallet
// balance doubles as the "refund gas" that pays those refund tx fees. (Aptos is
// surfaced separately via its own card.)
const REFUND_GAS_CHAINS = new Set(['TRON', 'BSC', 'ETH'])

function WalletCard({
  wallet, isSuperAdmin, toggling, onToggle, onRefresh, refreshing, onTestRpc, testingRpc,
}: {
  wallet: GasWallet
  isSuperAdmin: boolean
  toggling: boolean
  onToggle: () => void
  onRefresh: () => void
  refreshing: boolean
  onTestRpc: () => void
  testingRpc: boolean
}) {
  const estDeliveries = estimatedDeliveries(wallet)

  return (
    <div className={`bg-surface border rounded-xl p-3 sm:p-4 ${
      wallet.status === 'paused' || wallet.status === 'rpc_error' ? 'border-danger/40 bg-red-500/10'
      : wallet.status === 'low' ? 'border-warning/40 bg-yellow-500/10'
      : wallet.status === 'price_unavailable' ? 'border-orange-500/50 bg-orange-500/10'
      : 'border-border'
    }`}>
      <div className="flex items-center gap-2">
        <EntityLogo type="chain" slug={wallet.chain} size="sm" />
        <h2 className="min-w-0 truncate text-sm font-semibold text-text-primary">
          <Link href={`/admin/gas/wallet/${wallet.chain}`} className="hover:underline">{chainDisplayName(wallet.chain)}</Link>
        </h2>
        {REFUND_GAS_CHAINS.has(wallet.chain) && (
          <Hint kind="info" title="Also pays for refunds">USDT refunds on this network are paid with {wallet.nativeSymbol} from this wallet.</Hint>
        )}
        <span className="ml-auto shrink-0 whitespace-nowrap">
          <Badge variant={walletStatusVariant(wallet.status)} size="sm">
            {walletStatusLabel(wallet.status, wallet.pauseReason)}
          </Badge>
        </span>
      </div>

      {/* TON shows its user-friendly UQ… form */}
      <AddressText value={wallet.chain === 'TON' && wallet.friendlyAddress ? wallet.friendlyAddress : wallet.address} label="wallet address" />

      <Facts className="mt-1.5 text-xs sm:grid-cols-5" cols={3}>
        <Fact label="Balance">
          <span className={`font-bold ${
            wallet.balance === null ? 'text-text-muted'
            : wallet.status === 'paused' ? 'text-danger'
            : wallet.status === 'low' ? 'text-warning'
            : 'text-success'
          }`}>
            {wallet.balance !== null ? `${fmtNative(wallet.balance)} ${wallet.nativeSymbol}` : 'Unknown'}
          </span>
        </Fact>
        <Fact label="Worth">
          {wallet.balanceUsd != null && wallet.balanceUsd > 0 ? `$${wallet.balanceUsd.toFixed(2)}`
            : wallet.balance !== null && wallet.status === 'price_unavailable' ? 'No price yet' : '—'}
        </Fact>
        <Fact label="Deliveries left"><span className={estDeliveries !== null && estDeliveries < 20 ? 'text-warning' : ''}>{estDeliveries !== null ? `~${estDeliveries.toLocaleString()}` : '—'}</span></Fact>
        <Fact label="Alert / pause at">{wallet.alertThresholdUsd != null ? `$${wallet.alertThresholdUsd}` : '—'} / {wallet.pauseThresholdUsd != null ? `$${wallet.pauseThresholdUsd}` : '—'}</Fact>
        <Fact label="Checked">{fmtRelativeTime(wallet.lastBalanceRefreshAt)}</Fact>
      </Facts>

      <div className={`mt-2.5 grid gap-1.5 [&>*]:whitespace-nowrap max-sm:[&>*]:!px-1 max-sm:[&>*]:text-xs ${isSuperAdmin ? 'grid-cols-4' : 'grid-cols-3'}`}>
        <Link
          href={`/admin/gas/wallet/${wallet.chain}`}
          className="inline-flex items-center justify-center rounded-lg border border-border px-3 text-sm font-medium text-text-primary transition-colors hover:bg-surface-alt"
        >
          Tokens
        </Link>
        <Button size="sm" variant="secondary" onClick={onRefresh} disabled={refreshing}>{refreshing ? '…' : 'Refresh'}</Button>
        <Button size="sm" variant="secondary" onClick={onTestRpc} disabled={testingRpc}>{testingRpc ? '…' : 'Test RPC'}</Button>
        {isSuperAdmin && (
          <Button size="sm" variant={wallet.isActive ? 'danger' : 'primary'} onClick={onToggle} disabled={toggling}>
            {wallet.isActive ? 'Pause' : 'Resume'}
          </Button>
        )}
      </div>
    </div>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

interface PollerHealthNetwork {
  network: string
  configured: boolean
  status: 'green' | 'yellow' | 'red'
  ok: boolean | null
  lastTickAt: string | null
  lastSuccessAt: string | null
  lastErrorAt: string | null
  lastError: string | null
  lastFound: number | null
  currentBlock: number | null
  syncedBlock: number | null
  ageSeconds: number | null
  successAgeSeconds: number | null
  healthy: boolean
}

const STATUS_DOT: Record<PollerHealthNetwork['status'], string> = {
  green: 'bg-success',
  yellow: 'bg-warning',
  red: 'bg-danger',
}
const STATUS_LABEL: Record<PollerHealthNetwork['status'], string> = {
  green: 'Healthy',
  yellow: 'Delayed',
  red: 'Offline',
}

// At-a-glance health of each gas payment poller (see GET /admin/gas/poller-health).
function PollerHealthCard() {
  const [data, setData] = useState<PollerHealthNetwork[] | null>(null)
  const [err, setErr] = useState(false)

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<{ networks: PollerHealthNetwork[] }>('/admin/gas/poller-health')
      setData(res.networks)
      setErr(false)
    } catch {
      setErr(true)
    }
  }, [])

  useEffect(() => {
    load()
    const id = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 60_000)
    return () => clearInterval(id)
  }, [load])

  if (err && !data) return null // stay quiet on transient errors

  return (
    <div className="border border-border rounded-xl p-4 bg-surface">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-text-primary">Payment Detection Health</h2>
        <div className="flex items-center gap-3">
          <span className="hidden sm:flex items-center gap-2 text-[11px] text-text-muted">
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-success" /> Healthy</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-warning" /> Delayed</span>
            <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-danger" /> Offline</span>
          </span>
          <span className="text-xs text-text-muted">updates every minute</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {(data ?? []).map((n) => {
          const lag = n.currentBlock != null && n.syncedBlock != null ? n.currentBlock - n.syncedBlock : null
          return (
            <div key={n.network} className="min-w-0 rounded-lg border border-border p-2 space-y-1 sm:p-3 sm:space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="font-semibold text-sm text-text-primary">{n.network}</span>
                <span className="inline-flex items-center gap-1.5 text-xs">
                  <span className={`w-2 h-2 rounded-full ${STATUS_DOT[n.status]}`} />
                  <span className="text-text-secondary">{!n.configured ? 'Not configured' : STATUS_LABEL[n.status]}</span>
                </span>
              </div>
              <div className="text-[11px] text-text-muted space-y-0.5">
                <p>Last scan: {n.lastTickAt ? fmtRelativeTime(n.lastTickAt) : 'never'}</p>
                <p>Last success: {n.lastSuccessAt ? fmtRelativeTime(n.lastSuccessAt) : 'never'}{typeof n.lastFound === 'number' ? ` · ${n.lastFound} found` : ''}</p>
                {n.currentBlock != null && (
                  <p>Block: {n.syncedBlock?.toLocaleString() ?? '—'} / {n.currentBlock.toLocaleString()}{lag != null && lag > 0 ? ` (−${lag.toLocaleString()})` : ''}</p>
                )}
                {n.lastError && (
                  <p className="text-danger truncate" title={n.lastError}>⚠ {n.lastError}</p>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

interface ChainHealth {
  chain: string; name: string; nativeSymbol: string; networkLabel: string
  status: 'green' | 'yellow' | 'red'; reachable: boolean; blockNumber: number | null
  latencyMs: number; isStale: boolean; error: string | null; usingFallback?: string | null; deliveryImplemented: boolean
}

// Live RPC health for every supported gas chain (see GET /admin/gas/chain-health).
function ChainHealthCard() {
  const [data, setData] = useState<{ chains: ChainHealth[]; summary: { green: number; yellow: number; red: number } } | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try { const res = await adminApi.getChainHealth(); setData({ chains: res.chains, summary: res.summary }); setErr(false) }
    catch { setErr(true) }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load(); const id = setInterval(() => { if (document.visibilityState !== 'hidden') void load() }, 120_000); return () => clearInterval(id) }, [load])

  if (err && !data) return null

  return (
    <div className="border border-border rounded-xl p-4 bg-surface">
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <h2 className="text-sm font-semibold text-text-primary">Chain RPC Health</h2>
        <div className="flex items-center gap-3">
          {data && (
            <span className="text-[11px] text-text-muted flex items-center gap-2">
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-success" /> {data.summary.green}</span>
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-warning" /> {data.summary.yellow}</span>
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-danger" /> {data.summary.red}</span>
            </span>
          )}
          <Button size="sm" variant="ghost" onClick={load} loading={loading}>Refresh</Button>
        </div>
      </div>
      <div className="grid gap-x-6 divide-y divide-border sm:grid-cols-2 sm:divide-y-0">
        {(data?.chains ?? []).map((c) => (
          <div key={c.chain} className="flex min-w-0 items-center gap-2 py-1.5 text-xs">
            <span className={`h-2 w-2 shrink-0 rounded-full ${c.status === 'green' ? 'bg-success' : c.status === 'yellow' ? 'bg-warning' : 'bg-danger'}`} role="img" aria-label={c.status === 'green' ? 'Healthy' : c.status === 'yellow' ? 'Slow' : 'Down'} />
            <span className="min-w-0 truncate text-sm font-medium text-text-primary">{c.name}</span>
            {(c.error || c.usingFallback) && (
              <Hint kind="issue" title={c.reachable ? 'Using the backup connection' : 'Not reachable'}>
                {c.reachable ? `The main connection is down. Using ${c.usingFallback}.` : c.error}
              </Hint>
            )}
            <span className="ml-auto shrink-0 whitespace-nowrap font-mono text-text-muted">
              {c.reachable ? `${c.blockNumber?.toLocaleString() ?? '—'} · ${c.latencyMs}ms${c.isStale ? ' · stale' : ''}` : 'not reachable'}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

export default function GasAdminPage() {
  return (
    <Suspense fallback={<LoadingState message="Loading gas orders..." />}>
      <GasAdminPageInner />
    </Suspense>
  )
}

function GasAdminPageInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const user = useAuthStore((s) => s.user)
  const isSuperAdmin = user?.role === 'super_admin'

  // Stats state
  const [stats, setStats] = useState<GasStats | null>(null)
  const [statsError, setStatsError] = useState<string | null>(null)

  // Global pause state
  const [globalPaused, setGlobalPaused] = useState(false)
  const [globalPauseReason, setGlobalPauseReason] = useState<string | null>(null)
  const [heldOrders, setHeldOrders] = useState(0)
  const [confirmGlobalPause, setConfirmGlobalPause] = useState<boolean | null>(null) // true=pause, false=resume
  const [globalPauseReasonInput, setGlobalPauseReasonInput] = useState('')
  const [togglingGlobalPause, setTogglingGlobalPause] = useState(false)

  // RPC test state
  const [rpcTestResult, setRpcTestResult] = useState<RpcTestResult | null>(null)
  const [testingRpc, setTestingRpc] = useState<string | null>(null)

  // Action state
  const [confirmToggle, setConfirmToggle] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)
  const [toggling, setToggling] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState<string | null>(null)

  // Legacy deep links (/admin/gas?status=…&paymentType=…) now live on Payment Orders.
  useEffect(() => {
    const f = parseGasOrderFilters(searchParams)
    if (f.status !== 'all' || f.paymentType !== 'all') router.replace(paymentOrdersHref(f))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const fetchStats = useCallback(async () => {
    try {
      const data = await adminApi.getGasStats()
      setStats(data)
      setStatsError(null)
    } catch (err) {
      setStatsError(err instanceof Error ? err.message : 'Failed to load stats')
    }
  }, [])

  const fetchGlobalPause = useCallback(async () => {
    try {
      const data = await adminApi.getGasGlobalPause()
      setGlobalPaused(data.paused)
      setGlobalPauseReason(data.reason)
      setHeldOrders(data.heldOrders ?? 0)
    } catch { /* non-critical */ }
  }, [])

  const refresh = useCallback(async () => {
    await Promise.all([fetchStats(), fetchGlobalPause()])
  }, [fetchStats, fetchGlobalPause])

  usePolling(refresh, 30_000)

  async function handleToggleChain(chain: string) {
    setToggling(chain)
    setActionError(null)
    try {
      const res = await adminApi.toggleGasChain(chain)
      setConfirmToggle(null)
      setActionSuccess(`${chain} chain is now ${res.isActive ? 'active' : 'paused'}.`)
      void fetchStats()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to toggle chain')
    } finally {
      setToggling(null)
    }
  }

  async function handleRefreshBalance(chain: string) {
    setRefreshing(chain)
    setActionError(null)
    try {
      const res = await adminApi.refreshGasWalletBalance(chain)
      setActionSuccess(`${chain} balance refreshed: ${res.balance.toFixed(6)} ${res.nativeSymbol}${res.balanceUsd !== null ? ` (~$${res.balanceUsd.toFixed(2)})` : ''}`)
      void fetchStats()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Failed to refresh ${chain} balance`)
    } finally {
      setRefreshing(null)
    }
  }

  async function handleTestRpc(chain: string) {
    setTestingRpc(chain)
    setActionError(null)
    try {
      const res = await adminApi.testRpcHealth(chain)
      setRpcTestResult(res)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Failed to test ${chain} RPC`)
    } finally {
      setTestingRpc(null)
    }
  }

  async function handleGlobalPauseToggle() {
    if (confirmGlobalPause === null) return
    setTogglingGlobalPause(true)
    setActionError(null)
    try {
      const reason = confirmGlobalPause ? globalPauseReasonInput || undefined : undefined
      await adminApi.setGasGlobalPause(confirmGlobalPause, reason)
      setGlobalPaused(confirmGlobalPause)
      setGlobalPauseReason(confirmGlobalPause ? (reason ?? null) : null)
      setConfirmGlobalPause(null)
      setGlobalPauseReasonInput('')
      setActionSuccess(confirmGlobalPause ? 'Gas delivery globally paused.' : 'Global pause lifted — delivery resumed.')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to change global pause state')
    } finally {
      setTogglingGlobalPause(false)
    }
  }

  if (!stats && !statsError) return <LoadingState message="Loading gas operations..." />

  return (
    <div className="space-y-5">
      {/* ── Global Pause Banner ──────────────────────────────────────────────── */}
      {globalPaused && (
        <div className="flex items-center gap-3 rounded-xl bg-red-600 px-3 py-2.5 text-white shadow-md sm:px-5 sm:py-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-sm font-bold sm:text-base">
              All payouts are paused
              <Hint className="text-white hover:text-white/80" title="All payouts are paused">
                <p>Gas deliveries, refunds and withdrawals are all stopped until a super-admin resumes them.</p>
                {globalPauseReason && <p>Reason: {globalPauseReason}</p>}
              </Hint>
            </p>
            {(heldOrders > 0 || globalPauseReason) && (
              <p className="truncate text-xs opacity-90">{[heldOrders > 0 ? `${heldOrders} paid order${heldOrders === 1 ? '' : 's'} waiting` : null, globalPauseReason].filter(Boolean).join(' · ')}</p>
            )}
          </div>
          {isSuperAdmin && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setConfirmGlobalPause(false)}
              className="shrink-0 border-white bg-white font-semibold text-red-700 hover:bg-red-50"
            >
              Resume
            </Button>
          )}
        </div>
      )}

      {/* ── Header ───────────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <PageHeader
          title="Gas Fee Operations"
          subtitle="Hot wallets and chain health"
        />
        {/* Mobile: an even 2-column grid so every action is visible and aligned
            (was a hidden horizontal-scroll strip that clipped the later buttons).
            lg+: a normal inline row. */}
        <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-wrap lg:items-center lg:justify-end">
          {isSuperAdmin && !globalPaused && (
            <Button size="sm" variant="danger" fullWidth className="lg:w-auto" onClick={() => setConfirmGlobalPause(true)}>
              Emergency Pause
            </Button>
          )}
          <Link href="/admin/gas/requests" className="w-full lg:w-auto">
            <Button size="sm" variant="ghost" fullWidth className="max-lg:border max-lg:border-border lg:w-auto">Custom Requests</Button>
          </Link>
          <Link href="/admin/gas/diagnostics" className="w-full lg:w-auto">
            <Button size="sm" variant="ghost" fullWidth className="max-lg:border max-lg:border-border lg:w-auto">Token Diagnostics</Button>
          </Link>
          <Link href="/admin/gas/chains" className="w-full lg:w-auto">
            <Button size="sm" variant="secondary" fullWidth className="lg:w-auto">Chain &amp; Token Config</Button>
          </Link>
        </div>
      </div>

      {/* ── Payment Detection Health ─────────────────────────────────────────── */}
      <PollerHealthCard />

      {/* ── Chain RPC Health (all supported chains) ──────────────────────────── */}
      <ChainHealthCard />

      {/* ── Alerts ───────────────────────────────────────────────────────────── */}
      {actionSuccess && (
        <div className="px-4 py-3 bg-success/10 border border-success/20 rounded-xl text-success text-sm">
          {actionSuccess}
        </div>
      )}
      {actionError && (
        <div className="px-4 py-3 bg-danger/10 border border-danger/20 rounded-xl text-danger text-sm">
          {actionError}
        </div>
      )}
      {statsError && (
        <div className="px-4 py-3 bg-warning/10 border border-warning/20 rounded-xl text-warning text-sm">
          Stats unavailable: {statsError}
        </div>
      )}

      {/* ── Operational Quick Stats (clickable → filtered orders / requests) ──── */}
      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Link
            href={paymentOrdersHref({ status: 'active' })}
            className="text-left bg-surface shadow-card border border-border rounded-xl p-4 cursor-pointer hover:border-primary/40 hover:shadow-md transition-all"
          >
            <p className="text-xs text-text-muted font-medium uppercase tracking-wide">Active Orders <span className="text-primary ml-1">→</span></p>
            <p className="text-2xl font-bold text-warning mt-1">{stats.pendingCount}</p>
          </Link>
          <Link
            href={paymentOrdersHref({ status: 'failed' })}
            className="text-left bg-surface shadow-card border border-border rounded-xl p-4 cursor-pointer hover:border-primary/40 hover:shadow-md transition-all"
          >
            <p className="text-xs text-text-muted font-medium uppercase tracking-wide">Failed Orders <span className="text-primary ml-1">→</span></p>
            <p className={`text-2xl font-bold mt-1 ${stats.failedCount > 0 ? 'text-danger' : 'text-text-primary'}`}>{stats.failedCount}</p>
          </Link>
          <Link
            href={paymentOrdersHref({ status: 'refund_pending' })}
            className={`text-left bg-surface shadow-card rounded-xl p-4 cursor-pointer hover:shadow-md transition-all ${(stats.refundPendingCount ?? 0) > 0 ? 'border border-warning/40 hover:border-warning' : 'border border-border hover:border-primary/40'}`}
          >
            <p className="text-xs text-text-muted font-medium uppercase tracking-wide">Refund Pending <span className="text-primary ml-1">→</span></p>
            <p className={`text-2xl font-bold mt-1 ${(stats.refundPendingCount ?? 0) > 0 ? 'text-warning' : 'text-text-primary'}`}>{stats.refundPendingCount ?? 0}</p>
          </Link>
          <Link
            href="/admin/gas/requests"
            className="block bg-surface shadow-card border border-border rounded-xl p-4 cursor-pointer hover:border-primary/40 hover:shadow-md transition-all"
          >
            <p className="text-xs text-text-muted font-medium uppercase tracking-wide">Custom Requests <span className="text-primary ml-1">→</span></p>
            <p className={`text-2xl font-bold mt-1 ${(stats.pendingCustomRequests ?? 0) > 0 ? 'text-warning' : 'text-text-primary'}`}>{stats.pendingCustomRequests ?? 0}</p>
          </Link>
        </div>
      )}

      {/* ── Custom Gas Requests Alert ────────────────────────────────────────── */}
      {(stats?.pendingCustomRequests ?? 0) > 0 && (
        <div className="flex items-center gap-3 px-4 py-3 bg-blue-500/10 border border-blue-500/30 rounded-xl text-sm text-blue-800 dark:text-blue-300">
          <svg className="w-5 h-5 flex-shrink-0 text-blue-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" /></svg>
          <span><strong>{stats!.pendingCustomRequests} custom gas request{stats!.pendingCustomRequests > 1 ? 's' : ''} pending review.</strong></span>
          <Link href="/admin/gas/requests" className="ml-auto shrink-0 whitespace-nowrap text-xs font-bold border border-blue-500/50 rounded-lg px-2.5 py-1 hover:bg-blue-500/15">
            Review →
          </Link>
        </div>
      )}

      {/* ── Critical Wallet Alert ────────────────────────────────────────────── */}
      {stats?.wallets?.some(w => w.status === 'paused') && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-300">
          <span className="min-w-0"><strong>Hot wallet paused:</strong> {stats.wallets.filter(w => w.status === 'paused').map(w => `${chainDisplayName(w.chain)} (${w.pauseReason === 'manual' ? 'by hand' : 'low balance'})`).join(', ')}</span>
          <Hint className="text-current" title="Hot wallet paused">New orders are paused on these networks until the wallet is refilled or resumed.</Hint>
        </div>
      )}

      {/* ── Price Unavailable Warning ────────────────────────────────────────── */}
      {stats?.wallets?.some(w => w.status === 'price_unavailable') && (
        <div className="flex items-center gap-2 rounded-xl border border-orange-500/30 bg-orange-500/10 px-3 py-2 text-sm text-orange-800 dark:text-orange-300">
          <span className="min-w-0"><strong>No price yet:</strong> {stats.wallets.filter(w => w.status === 'price_unavailable').map(w => chainDisplayName(w.chain)).join(', ')}</span>
          <Hint className="text-current" title="No price yet">The balance is read correctly, but its dollar value cannot be worked out until the price feed syncs. That happens on its own.</Hint>
        </div>
      )}

      {/* ── RPC Error Warning ────────────────────────────────────────────────── */}
      {stats?.wallets?.some(w => w.status === 'rpc_error') && (
        <div className="flex items-center gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-800 dark:text-red-300">
          <span className="min-w-0"><strong>Balance not read:</strong> {stats.wallets.filter(w => w.status === 'rpc_error').map(w => chainDisplayName(w.chain)).join(', ')}</span>
          <Hint className="text-current" title="Balance not read">The network connection (RPC) failed. Use Test RPC on that wallet to see why.</Hint>
        </div>
      )}

      {/* ── Aptos Hot Wallet Card ────────────────────────────────────────────── */}
      {stats?.aptosGas && (
        <div className={`bg-surface border rounded-xl p-3 sm:p-4 ${stats.aptosGas.lowApt ? 'border-warning/40 bg-yellow-500/10' : 'border-border'}`}>
          <div className="flex items-center gap-2">
            <EntityLogo type="chain" slug="APT" size="sm" />
            <h2 className="text-sm font-semibold text-text-primary"><Link href="/admin/gas/wallet/APT" className="hover:underline">Aptos</Link></h2>
            <Hint kind={stats.aptosGas.lowApt ? 'issue' : 'info'} title={stats.aptosGas.lowApt ? 'Low on APT' : 'Also pays for refunds'}>
              USDT refunds on Aptos need APT for the network fee.{stats.aptosGas.lowApt && ' Top up this wallet so refunds do not fail.'}
            </Hint>
            <span className="ml-auto shrink-0 whitespace-nowrap"><Badge variant={stats.aptosGas.lowApt ? 'warning' : 'success'} size="sm">{stats.aptosGas.lowApt ? 'Low balance' : 'Healthy'}</Badge></span>
          </div>
          <AddressText value={stats.aptosGas.address} label="wallet address" />
          <Facts className="mt-1.5 text-xs">
            <Fact label="Balance"><span className={`font-bold ${stats.aptosGas.lowApt ? 'text-warning' : 'text-success'}`}>{stats.aptosGas.balance !== null ? `${stats.aptosGas.balance.toFixed(4)} APT` : 'Unknown'}</span></Fact>
            <Fact label="Keep at least">{stats.aptosGas.minApt} APT</Fact>
            <Fact label="Tokens"><Link href="/admin/gas/wallet/APT" className="text-primary hover:underline">View</Link></Fact>
          </Facts>
        </div>
      )}

      {/* ── Hot Wallet Cards ─────────────────────────────────────────────────── */}
      {(stats?.wallets?.length ?? 0) > 0 && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {stats!.wallets.map((w) => (
            <WalletCard
              key={w.chain}
              wallet={w}
              isSuperAdmin={isSuperAdmin}
              toggling={toggling === w.chain}
              onToggle={() => { setActionError(null); setConfirmToggle(w.chain) }}
              onRefresh={() => handleRefreshBalance(w.chain)}
              refreshing={refreshing === w.chain}
              onTestRpc={() => handleTestRpc(w.chain)}
              testingRpc={testingRpc === w.chain}
            />
          ))}
        </div>
      )}

      {/* ── Modals ───────────────────────────────────────────────────────────── */}
      {confirmToggle && (() => {
        const toggleWallet = stats?.wallets?.find((w) => w.chain === confirmToggle)
        if (!toggleWallet) return null
        return (
          <ConfirmModal
            isOpen={true}
            onClose={() => setConfirmToggle(null)}
            onConfirm={() => handleToggleChain(confirmToggle)}
            title={toggleWallet.isActive ? `Pause ${toggleWallet.chain} Chain` : `Resume ${toggleWallet.chain} Chain`}
            description={
              toggleWallet.isActive
                ? `Pausing ${toggleWallet.chain} will prevent new gas orders from being created. Existing orders continue processing.`
                : `Resuming ${toggleWallet.chain} will allow new gas orders again. Ensure the hot wallet has sufficient balance first.`
            }
            confirmLabel={toggleWallet.isActive ? 'Pause Chain' : 'Resume Chain'}
            confirmVariant={toggleWallet.isActive ? 'danger' : 'primary'}
          />
        )
      })()}

      {/* Global pause confirm modal */}
      <Modal
        isOpen={confirmGlobalPause !== null}
        onClose={() => { setConfirmGlobalPause(null); setGlobalPauseReasonInput('') }}
        title={confirmGlobalPause ? 'Emergency Global Pause' : 'Resume Gas Delivery'}
        size="sm"
        footer={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => { setConfirmGlobalPause(null); setGlobalPauseReasonInput('') }} className="flex-1">
              Cancel
            </Button>
            <Button
              variant={confirmGlobalPause ? 'danger' : 'primary'}
              onClick={handleGlobalPauseToggle}
              disabled={togglingGlobalPause}
              className="flex-1"
            >
              {togglingGlobalPause ? 'Saving…' : confirmGlobalPause ? 'Pause All' : 'Resume All'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-text-secondary">
            {confirmGlobalPause
              ? 'This stops all gas deliveries, refunds and withdrawals now, and refuses new ones. Paid orders wait until you resume.'
              : `${heldOrders > 0 ? `${heldOrders} paid order${heldOrders === 1 ? '' : 's'} will be sent right away, so cancel any bad ones first. ` : ''}Gas, refunds and withdrawals start again. You need a 2FA code.`}
          </p>
          {confirmGlobalPause && (
            <div>
              <label className="block text-xs font-medium text-text-muted mb-1">Reason (optional)</label>
              <input
                type="text"
                value={globalPauseReasonInput}
                onChange={(e) => setGlobalPauseReasonInput(e.target.value)}
                placeholder="e.g. Hot wallet drained — investigating"
                className="w-full px-3 py-2 text-sm border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-danger/40"
              />
            </div>
          )}
        </div>
      </Modal>

      {/* RPC test result modal */}
      {rpcTestResult && <RpcTestModal result={rpcTestResult} onClose={() => setRpcTestResult(null)} />}
    </div>
  )
}
