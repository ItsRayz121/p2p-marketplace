'use client'
import { useCallback, useRef, useState } from 'react'
import { adminApi } from '@/lib/api'
import { usePolling } from '@/hooks/usePolling'
import { fmtDate, humanize } from '@/lib/fmt'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'

// ─── Types (mirror the api.ts payloads) ─────────────────────────────────────
type Traffic = 'green' | 'yellow' | 'red'

type PollerNet = Awaited<ReturnType<typeof adminApi.getPollerHealth>>['networks'][number]
type ChainRow = Awaited<ReturnType<typeof adminApi.getChainHealth>>['chains'][number]
type SystemHealth = Awaited<ReturnType<typeof adminApi.getSystemHealth>>
type DetectionNet = Awaited<ReturnType<typeof adminApi.getDetectionProviders>>['networks'][number]

// ─── Small presentational helpers ───────────────────────────────────────────
const DOT: Record<Traffic, string> = {
  green: 'bg-emerald-500',
  yellow: 'bg-amber-500',
  red: 'bg-red-500',
}

function Dot({ status }: { status: Traffic }) {
  return <span className={cn('inline-block w-2.5 h-2.5 rounded-full flex-shrink-0', DOT[status])} />
}

function Card({ title, hint, children, right }: { title: string; hint?: React.ReactNode; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="bg-surface border border-border rounded-xl p-3 sm:p-4">
      <div className="flex flex-wrap gap-1 items-center justify-between mb-2">
        <h2 className="text-sm font-bold text-text-primary">{title}{hint && <span className="ml-1.5 inline-flex align-middle">{hint}</span>}</h2>
        {right}
      </div>
      {children}
    </section>
  )
}

function Tile({ label, ok, detail }: { label: string; ok: boolean | null; detail?: string }) {
  const status: Traffic = ok === null ? 'yellow' : ok ? 'green' : 'red'
  return (
    <div className="flex flex-col items-start gap-1.5 bg-surface-alt rounded-lg p-2 min-w-0">
      <Dot status={status} />
      <div className="min-w-0">
        <p className="text-xs font-semibold text-text-primary">{label}</p>
        {detail && <p className="text-[11px] text-text-muted break-words">{detail}</p>}
      </div>
    </div>
  )
}

const ago = (s: number | null) =>
  s === null ? '—' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`

// One job-queue row with an expandable failed-job drill-down + retry/clear.
type QueueHealthRow = SystemHealth['queueHealth'][number]
function QueueRow({ q, onChanged }: { q: QueueHealthRow; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<'retry' | 'clean' | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const hasFailures = q.failed > 0

  async function retry() {
    if (!window.confirm(`Retry failed jobs in ${q.name}? Check payment records first to avoid repeating a transfer.`)) return
    setBusy('retry'); setMsg(null)
    try {
      const r = await adminApi.retryQueueFailed(q.name)
      setMsg(`Re-enqueued ${r.retried}/${r.total} failed job(s).`)
      onChanged()
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Retry failed') }
    finally { setBusy(null) }
  }
  async function clean() {
    if (!window.confirm(`Clear failed job records in ${q.name}? This removes the failure history.`)) return
    setBusy('clean'); setMsg(null)
    try {
      const r = await adminApi.cleanQueueFailed(q.name)
      setMsg(`Cleared ${r.removed} failed job(s).`)
      onChanged()
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Clear failed') }
    finally { setBusy(null) }
  }

  return (
    <div className={cn('rounded-lg border', hasFailures ? 'border-red-500/30 bg-red-500/10' : 'border-border bg-surface-alt')}>
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button
          aria-expanded={hasFailures ? open : undefined}
          disabled={!hasFailures}
          onClick={() => hasFailures && setOpen((o) => !o)}
          className={cn('text-left flex-1 min-w-[8rem]', hasFailures && 'cursor-pointer')}
          title={hasFailures ? 'Click to view failed-job errors' : undefined}
        >
          <span className="text-xs font-semibold text-text-primary">{q.name}{hasFailures && <span className="ml-1 text-red-600 dark:text-red-300">{open ? '▴' : '▾'}</span>}</span>
          {q.lastError && !open && (
            <p className="text-[10px] text-red-500 truncate" title={q.lastError}>{q.lastError}</p>
          )}
        </button>
        <div className="flex items-center gap-3 text-[11px] shrink-0">
          <span className="text-text-muted" title="Queued, waiting for a worker">w <b className="text-text-secondary">{q.waiting < 0 ? '—' : q.waiting}</b></span>
          <span className="text-text-muted" title="Running now">a <b className="text-text-secondary">{q.active < 0 ? '—' : q.active}</b></span>
          <span className={cn(hasFailures ? 'text-red-500' : 'text-text-muted')} title="Failed after all retries">
            f <b>{q.failed < 0 ? '—' : q.failed}</b>
          </span>
          {hasFailures && open && (
            <div className="flex items-center gap-1">
              <button onClick={retry} disabled={busy !== null}
                className="px-2 min-h-9 rounded border border-amber-500/50 text-amber-800 dark:text-amber-300 text-[10px] font-bold hover:bg-amber-500/15 disabled:opacity-50">
                {busy === 'retry' ? '…' : 'Retry'}
              </button>
              <button onClick={clean} disabled={busy !== null}
                className="px-2 min-h-9 rounded border border-border text-text-muted text-[10px] font-bold hover:bg-surface disabled:opacity-50">
                {busy === 'clean' ? '…' : 'Clear'}
              </button>
            </div>
          )}
        </div>
      </div>
      {msg && <p className="px-3 pb-1.5 text-[10px] text-text-secondary">{msg}</p>}
      {open && q.failedJobs.length > 0 && (
        <div className="border-t border-red-500/30 divide-y divide-red-500/20">
          {q.failedJobs.map((j) => (
            <div key={j.id} className="px-3 py-1.5">
              <div className="flex items-center justify-between gap-2 text-[10px] text-text-muted">
                <span className="font-mono">#{j.id} · {j.name} · {j.attemptsMade} attempt(s)</span>
                <span>{j.failedAt ? fmtDate(j.failedAt) : '—'}</span>
              </div>
              <p className="text-[10px] text-red-600 dark:text-red-400 font-mono break-words">{j.failedReason}</p>
            </div>
          ))}
          <p className="px-3 py-1 text-[9px] text-text-muted">Showing latest {q.failedJobs.length} of {q.failed}.</p>
        </div>
      )}
    </div>
  )
}

// ─── Page ───────────────────────────────────────────────────────────────────
export default function SystemHealthPage() {
  const [poller, setPoller] = useState<PollerNet[] | null>(null)
  const [detection, setDetection] = useState<DetectionNet[] | null>(null)
  const [chains, setChains] = useState<ChainRow[] | null>(null)
  const [sys, setSys] = useState<SystemHealth | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastRefreshed, setLastRefreshed] = useState<string | null>(null)

  const fetching = useRef(false)
  const fetchAll = useCallback(async () => {
    if (fetching.current) return
    fetching.current = true
    try {
      const [p, d, c, s] = await Promise.all([
        adminApi.getPollerHealth(),
        adminApi.getDetectionProviders(),
        adminApi.getChainHealth(),
        adminApi.getSystemHealth(),
      ])
      setPoller(p.networks)
      setDetection(d.networks)
      setChains(c.chains)
      setSys(s)
      setError(null)
      setLastRefreshed(new Date().toISOString())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load system health')
    } finally {
      fetching.current = false
      setLoading(false)
    }
  }, [])

  usePolling(fetchAll, 30_000)

  if (loading && !sys) {
    return (
      <div className="flex items-center justify-center h-64 text-text-muted gap-3">
        <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        <span className="text-sm">Loading system health…</span>
      </div>
    )
  }

  if (error && !sys) {
    return (
      <div className="bg-red-500/10 border border-red-500/30 rounded-xl p-4 text-sm text-red-700 dark:text-red-300">
        {error}
        <button onClick={() => void fetchAll()} className="ml-3 underline font-medium">Retry</button>
      </div>
    )
  }

  return (
    <div className="space-y-3 max-w-6xl [overflow-wrap:anywhere]">
      {/* Header */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <PageHeader
          title="System Health"
          hint={<Hint title="System Health">Payment pollers, RPC connectivity, hot wallets and job queues. Refreshes every 30s. A failed connection is tried again on its own, and other providers take over, before anything is called critical.</Hint>}
        />
        <div className="flex items-center gap-3">

          <button
            onClick={() => void fetchAll()}
            className="px-3 py-1.5 rounded-lg border border-border text-sm text-text-secondary hover:bg-surface-alt transition-colors"
          >
            Refresh
          </button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">Refresh failed. Showing the last available readings. {error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-text-muted">
        {lastRefreshed && <span>Updated {new Date(lastRefreshed).toLocaleTimeString()}</span>}
        {sys && <span className={cn('font-semibold', sys.globallyPaused && 'text-amber-700 dark:text-amber-300')}>{sys.globallyPaused ? 'Gas paused' : 'Gas switch enabled'}</span>}
      </div>
      {/* Overall status banner */}
      {sys && !error && (
        <div
          className={cn(
            'rounded-xl p-4 border',
            sys.overallHealthy
              ? 'bg-emerald-500/10 border-emerald-500/30'
              : 'bg-red-500/10 border-red-500/30',
          )}
        >
          <div className="flex items-center gap-2.5">
            <Dot status={sys.overallHealthy ? 'green' : 'red'} />
            <span className={cn('text-sm font-bold', sys.overallHealthy ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300')}>
              {sys.overallHealthy ? 'No critical alerts' : `${sys.criticalIssues.length} critical issue${sys.criticalIssues.length === 1 ? '' : 's'}`}
            </span>
          </div>
          {(sys.notes ?? []).length > 0 && (
            <p className="mt-1 ml-5 flex items-center gap-1.5 text-xs text-text-muted">
              {sys.notes.length} note{sys.notes.length === 1 ? '' : 's'} on networks that are switched off
              <Hint kind="info" title="Nothing to do now">
                {sys.notes.map((n) => <p key={n}>{n}</p>)}
              </Hint>
            </p>
          )}
          {!sys.overallHealthy && sys.criticalIssues.length > 0 && (
            <ul className="mt-2 ml-5 list-disc text-xs text-red-700 dark:text-red-300 space-y-0.5">
              {sys.criticalIssues.map((issue, i) => <li key={i}>{issue}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {sys && chains && (
          <Card title="Chain health" hint={<Hint title="Chain health">RPC shows network access. Wallet shows the monitored balance status. Open a row for block height, latency and delivery support. Neither check guarantees a payout.</Hint>}
            right={<span className="text-xs text-text-muted">{chains.filter(c => c.status === 'green').length}/{chains.length} RPCs healthy</span>}>
            <div className="grid grid-cols-3 px-1 pb-1 text-xs text-text-muted"><span>Network</span><span>RPC</span><span>Wallet</span></div>
            <div className="divide-y divide-border">
              {[...chains].sort((a, b) => Number(a.status === 'green') - Number(b.status === 'green')).map(c => {
                const wallet = sys.walletHealth.find(w => w.chain === (c.chain === 'ETHEREUM' ? 'ETH' : c.chain))
                const state = wallet?.isPaused ? 'paused' : wallet?.status
                return (
                  <details key={c.chain}>
                    <summary className="grid grid-cols-3 items-center min-h-11 lg:min-h-9 px-1 cursor-pointer text-xs text-text-secondary gap-y-1">
                      <span className="font-semibold text-text-primary pr-1">{c.name}</span>
                      <span className="flex items-center gap-1.5"><Dot status={c.status} />{!c.reachable ? 'Offline' : c.isStale ? 'Stale' : 'Online'}</span>
                      <span className={cn('flex justify-between gap-1 capitalize', state === 'paused' || state === 'low' ? 'text-amber-700 dark:text-amber-300' : 'text-text-secondary')}>
                        {state ?? 'Unknown'}<span aria-hidden="true">⌄</span>
                      </span>
                    </summary>
                    <div className="rounded-lg bg-surface-alt p-2 text-xs text-text-secondary space-y-1">
                      <p>Block {c.blockNumber?.toLocaleString() ?? '—'} · {c.reachable ? c.latencyMs + ' ms' : 'No response'}</p>
                      <p>Delivery {c.deliveryImplemented ? 'supported' : 'unsupported'} · Global switch {sys.globallyPaused ? 'off' : 'on'}</p>
                      {wallet && <p>Balance {wallet.balance ?? '—'} {wallet.nativeSymbol} · {wallet.lastRefreshedAt ? fmtDate(wallet.lastRefreshedAt) : 'No reading'}</p>}
                      {c.error && <p className="text-red-600 dark:text-red-300">{c.error}</p>}
                    </div>
                  </details>
                )
              })}
            </div>
          </Card>
        )}
        <div className="min-w-0 space-y-3">
          {/* Core services */}
          {sys && (
            <Card title="Core Services">
              <div className="grid grid-cols-3 gap-2">
                <Tile label="Redis" ok={sys.redis.ok} detail={sys.redis.error ?? 'Connected'} />
                <Tile label="Signing key" ok={sys.mnemonic.configured} detail={sys.mnemonic.configured ? 'Configured' : 'Not configured'} />
                <Tile label="Gas switch" ok={sys.globallyPaused ? null : true} detail={sys.globallyPaused ? 'Paused' : 'Enabled'} />
              </div>
              {sys.staleRates.length > 0 && (
                <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">
                  ⚠ Stale price rates: {sys.staleRates.join(', ')}
                </p>
              )}
            </Card>
          )}

          {sys && sys.queueHealth.some(q => q.failed > 0) && (
            <Card title="Failed jobs" hint={<Hint title="Failed jobs">W means waiting, A means active and F means failed. Open a queue to review errors before retrying or clearing it.</Hint>}>
              <div className="space-y-2">
                {sys.queueHealth.filter(q => q.failed > 0).map(q => <QueueRow key={q.name} q={q} onChanged={() => void fetchAll()} />)}
              </div>
            </Card>
          )}

          {/* Payment detection pollers */}
          {poller && poller.length > 0 && (
            <Card title="Payment Detection Pollers">
              <div className="grid grid-cols-2 gap-2">
                {poller.map((n) => (
                  <div key={n.network} className="bg-surface-alt rounded-lg p-3">
                    <div className="flex flex-wrap items-center gap-2 mb-1.5">
                      <Dot status={n.status} />
                      <span className="text-sm font-bold text-text-primary">{n.network}</span>
                      {!n.configured && <span className="text-[10px] text-red-500 font-medium">unconfigured</span>}
                    </div>
                    <dl className="text-[11px] text-text-muted space-y-0.5">
                      <div className="flex justify-between"><dt>Last scan</dt><dd className="text-text-secondary">{ago(n.ageSeconds)}</dd></div>
                      <div className="flex justify-between"><dt>Last success</dt><dd className="text-text-secondary">{ago(n.successAgeSeconds)}</dd></div>
                      {n.syncedBlock !== null && (
                        <div className="flex justify-between"><dt>Block</dt><dd className="text-text-secondary">{n.syncedBlock.toLocaleString()}</dd></div>
                      )}
                    </dl>
                    {n.lastError && <p className="mt-1.5 text-[10px] text-red-500 line-clamp-2" title={n.lastError}>{n.lastError}</p>}
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>

      {/* Payment detection providers — per-network, with active provider + fallbacks */}
      {detection && detection.length > 0 && (
        <Card
          title="Payment Detection Providers"
          hint={<Hint title="Payment Detection Providers">Which provider sees incoming USDT right now. A network is healthy as long as at least one provider can detect; the others are its backup.</Hint>}
          right={
            <span className={cn('text-[11px] font-semibold', detection.every((n) => n.canDetect) ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500')}>
              {detection.every((n) => n.canDetect) ? 'All networks detecting' : 'Detection gap — see below'}
            </span>
          }
        >
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {detection.map((n) => (
              <div key={n.network} className={cn('rounded-lg border p-3', n.canDetect ? 'border-border bg-surface-alt' : 'border-red-500/40 bg-red-500/10')}>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Dot status={n.canDetect ? 'green' : 'red'} />
                    <span className="text-sm font-bold text-text-primary">{n.network}</span>
                    <span className="text-[11px] text-text-muted truncate">{n.label}</span>
                  </div>
                  <span className="text-[10px] shrink-0">
                    {n.canDetect
                      ? <span className="text-text-muted">via <b className="text-emerald-600 dark:text-emerald-400">{n.activeProvider}</b></span>
                      : <span className="text-red-500 font-bold">NOT DETECTING</span>}
                  </span>
                </div>
                <div className="space-y-1">
                  {n.providers.map((p) => {
                    const st: Traffic = p.status === 'green' ? 'green' : p.status === 'red' ? 'red' : 'yellow'
                    const isActive = p.name === n.activeProvider
                    return (
                      <div key={p.name} className="flex items-center gap-2 text-[11px]">
                        <Dot status={st} />
                        <span className={cn('font-semibold w-24 shrink-0', isActive ? 'text-emerald-700 dark:text-emerald-300' : 'text-text-primary')}>
                          {p.name}{isActive && ' ✓'}
                        </span>
                        <span className="text-text-muted shrink-0 w-28 hidden sm:block">{p.role}</span>
                        <span className={cn('truncate', p.status === 'red' ? 'text-red-500' : 'text-text-muted')} title={p.detail}>{p.detail}</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Hot wallet health */}
      {sys && sys.walletHealth.length > 0 && (
        <details className="rounded-xl border border-border bg-surface p-3">
          <summary className="cursor-pointer text-sm font-bold text-text-primary">Wallet balances ({sys.walletHealth.length})</summary>
          <div className="mt-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {sys.walletHealth.map((w) => {
              const status: Traffic = w.isPaused ? 'red' : w.status === 'healthy' ? 'green' : w.status === 'low' ? 'yellow' : w.status === 'paused' ? 'red' : 'yellow'
              return (
                <div key={w.chain} className="flex items-center justify-between bg-surface-alt rounded-lg px-3 py-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Dot status={status} />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-text-primary">{w.chain}</p>
                      <p className="text-[11px] text-text-muted capitalize">{w.isPaused ? 'Paused' : humanize(w.status)}</p>
                    </div>
                  </div>
                  <div className="text-right flex-shrink-0">
                    <p className="text-sm font-medium text-text-primary">
                      {w.balance !== null ? `${w.balance.toFixed(4)} ${w.nativeSymbol}` : '—'}
                    </p>
                    {w.balanceUsd !== null && <p className="text-[11px] text-text-muted">${w.balanceUsd.toFixed(2)}</p>}
                  </div>
                </div>
              )
            })}
          </div>
          </div>
        </details>
      )}

      {/* Job queues */}
      {sys && sys.queueHealth.some(q => q.failed <= 0) && (
        <Card title="Job queues" hint={<Hint title="Queue counts">W means waiting, A means active and F means failed. A dash means the count is unavailable.</Hint>}>
          <div className="space-y-1.5">
            {sys.queueHealth.filter(q => q.failed <= 0).map((q) => (
              <QueueRow key={q.name} q={q} onChanged={() => void fetchAll()} />
            ))}
          </div>
        </Card>
      )}

      {/* Gas delivery pipeline */}
      {sys && Object.keys(sys.deliveryHealth).length > 0 && (
        <Card title="Gas Delivery Pipeline">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {Object.entries(sys.deliveryHealth).map(([chain, d]) => (
              <div key={chain} className="flex items-center justify-between bg-surface-alt rounded-lg px-3 py-2.5">
                <span className="text-sm font-semibold text-text-primary">{chain}</span>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="text-text-muted">pending <b className="text-text-secondary">{d.pending}</b></span>
                  <span className={cn(d.failed24h > 0 ? 'text-red-500' : 'text-text-muted')}>
                    failed 24h <b>{d.failed24h}</b>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  )
}
