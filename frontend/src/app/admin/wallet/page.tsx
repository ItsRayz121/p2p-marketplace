'use client'
import { useState, useCallback, useEffect } from 'react'
import { adminApi } from '@/lib/api'
import { fmtDateTime } from '@/lib/fmt'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Eye, EyeOff } from 'lucide-react'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'

type WalletStatus = Awaited<ReturnType<typeof adminApi.getWalletStatus>>

const ORDER_STATUS_LABELS: Record<string, { label: string; variant: 'success' | 'warning' | 'danger' | 'outline' | 'default' }> = {
  created:          { label: 'Created',          variant: 'outline' },
  payment_pending:  { label: 'Payment Pending',  variant: 'warning' },
  payment_uploaded: { label: 'Proof Uploaded',   variant: 'warning' },
  payment_detected: { label: 'Payment Detected', variant: 'warning' },
  sending:          { label: 'Sending Gas',       variant: 'warning' },
  delivered:        { label: 'Delivered',         variant: 'success' },
  expired:          { label: 'Expired',           variant: 'outline' },
  failed:           { label: 'Failed',            variant: 'danger' },
  refund_pending:   { label: 'Refund Pending',    variant: 'danger' },
  refunded:         { label: 'Refunded',          variant: 'outline' },
}

const WALLET_STATUS_VARIANT: Record<string, 'success' | 'warning' | 'danger' | 'outline'> = {
  healthy:     'success',
  low:         'warning',
  paused:      'outline',
  unavailable: 'outline',
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  function copy() {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }
  return (
    <button
      onClick={copy}
      className="ml-2 px-2 py-0.5 text-xs rounded border border-border text-text-muted hover:text-text-primary hover:border-primary transition-colors"
    >
      {copied ? 'Copied!' : 'Copy'}
    </button>
  )
}

type TreasuryData = Awaited<ReturnType<typeof adminApi.getTreasuryOverview>>

function money(n: number) {
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

// Aggregated treasury snapshot (Phase 6). Real balances only — live hot +
// treasury per chain, escrow (locked collateral), user custody, revenue.
function TreasuryOverview() {
  const [t, setT] = useState<TreasuryData | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  // Persist the hide/show choice so a page refresh keeps balances masked.
  const [hidden, setHidden] = useState(false)

  // Restore the saved preference on mount (localStorage is client-only, so this
  // runs after hydration to avoid an SSR mismatch).
  useEffect(() => {
    if (typeof window !== 'undefined' && window.localStorage.getItem('admin-treasury-hidden') === '1') {
      setHidden(true)
    }
  }, [])

  const toggleHidden = useCallback(() => {
    setHidden((h) => {
      const next = !h
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('admin-treasury-hidden', next ? '1' : '0')
      }
      return next
    })
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    try { setT(await adminApi.getTreasuryOverview()); setErr(null) }
    catch (e) { setErr(e instanceof Error ? e.message : 'Failed to load treasury overview') }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { load() }, [load])

  if (loading && !t) {
    return <div className="rounded-xl border border-border bg-surface p-5 text-sm text-text-muted animate-pulse">Loading treasury overview… (live on-chain balances)</div>
  }
  if (err && !t) {
    return <div className="rounded-xl border border-border bg-surface p-5 flex items-center justify-between text-sm"><span className="text-danger">{err}</span><Button size="sm" variant="secondary" onClick={load}>Retry</Button></div>
  }
  if (!t) return null

  const pkr = (usd: number) => money(usd * t.usdPkrRate)
  const mask = (s: string) => (hidden ? '••••••' : s)
  const maxChainUsd = Math.max(1, ...t.perChain.map((c) => c.usd))
  const maxTokenUsd = Math.max(1, ...t.perToken.map((c) => c.usd))

  const cards: Array<{ label: string; usd: number; sub?: string; tone: string }> = [
    { label: 'Hot Wallets', usd: t.categories.hot.usd, sub: hidden ? '••••••' : `native $${money(t.categories.hot.nativeUsd)} · USDT $${money(t.categories.hot.usdtUsd)}`, tone: 'text-orange-600 dark:text-orange-400' },
    { label: 'Escrow (locked)', usd: t.categories.escrow.usdt, sub: 'held in trades', tone: 'text-blue-600 dark:text-blue-400' },
    { label: 'User Custody', usd: t.categories.custody.usdt, sub: 'user balances', tone: 'text-text-secondary' },
    { label: 'Platform Revenue', usd: t.categories.revenue.usd, sub: 'all fees so far', tone: 'text-purple-600 dark:text-purple-400' },
  ]

  return (
    <div className="rounded-xl border border-border bg-surface p-5 space-y-5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-text-primary">Treasury Overview</h2>
          <p className="text-xs text-text-muted">Live balances · PKR {t.usdPkrRate.toFixed(2)} per USD</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleHidden}
            aria-label={hidden ? 'Show balances' : 'Hide balances'}
            title={hidden ? 'Show balances' : 'Hide balances'}
            aria-pressed={hidden}
            className="p-1.5 rounded-lg border border-border text-text-muted hover:text-text-primary hover:border-primary transition-colors"
          >
            {hidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
          <Button size="sm" variant="secondary" onClick={load} loading={loading}>Refresh</Button>
        </div>
      </div>

      {/* Total platform-controlled assets */}
      <div className="rounded-lg bg-gradient-to-br from-primary/10 to-primary/5 border border-primary/20 p-4">
        <p className="text-xs text-text-muted">Platform-controlled assets (hot wallets)</p>
        <p className="text-2xl font-bold text-text-primary mt-0.5 sm:text-3xl">{hidden ? '••••••' : `$${money(t.platformControlledUsd)}`}</p>
        <p className="text-xs text-text-muted sm:text-sm">PKR {mask(pkr(t.platformControlledUsd))}</p>
      </div>

      {/* Category cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-lg border border-border px-3 py-2 sm:p-3">
            <p className="text-xs text-text-muted">{c.label}</p>
            <p className={`text-lg font-bold ${c.tone}`}>{hidden ? '••••••' : `$${money(c.usd)}`}</p>
            <p className="text-[10px] text-text-muted">PKR {mask(pkr(c.usd))}</p>
            {c.sub && <p className="text-[10px] text-text-muted mt-0.5">{c.sub}</p>}
          </div>
        ))}
      </div>

      {/* Distribution: per-chain + per-token */}
      <div className="grid md:grid-cols-2 gap-5">
        <div>
          <h3 className="text-sm font-semibold text-text-primary mb-2">By chain</h3>
          {t.perChain.length === 0 ? <p className="text-xs text-text-muted">No active chains.</p> : (
            <div className="space-y-2">
              {t.perChain.map((c) => (
                <div key={c.chain}>
                  <div className="flex justify-between text-xs mb-0.5">
                    <span className="text-text-secondary">{c.chain} <span className="text-text-muted">({hidden ? '••••' : `${(c.hotNative + c.treasuryNative).toFixed(4)} ${c.symbol}`})</span></span>
                    <span className="text-text-primary font-medium">{hidden ? '••••••' : `$${money(c.usd)}`}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface-alt overflow-hidden sm:h-2">
                    {!hidden && <div className="h-full bg-primary rounded-full" style={{ width: `${Math.max(2, (c.usd / maxChainUsd) * 100)}%` }} />}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div>
          <h3 className="text-sm font-semibold text-text-primary mb-2">By token</h3>
          {t.perToken.length === 0 ? <p className="text-xs text-text-muted">No holdings.</p> : (
            <div className="space-y-2">
              {t.perToken.map((c) => (
                <div key={c.symbol}>
                  <div className="flex justify-between text-xs mb-0.5">
                    <span className="text-text-secondary">{c.symbol} <span className="text-text-muted">({hidden ? '••••' : c.amount.toFixed(4)})</span></span>
                    <span className="text-text-primary font-medium">{hidden ? '••••••' : `$${money(c.usd)}`}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface-alt overflow-hidden sm:h-2">
                    {!hidden && <div className="h-full bg-success rounded-full" style={{ width: `${Math.max(2, (c.usd / maxTokenUsd) * 100)}%` }} />}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {t.wallets.some((w) => w.error) && (
        <p className="text-[11px] text-warning">Some chains could not be reached for live balances — totals may be understated.</p>
      )}
    </div>
  )
}

export default function WalletPage() {
  const [data, setData] = useState<WalletStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState<Record<string, boolean>>({})
  const [refreshErrors, setRefreshErrors] = useState<Record<string, string | null>>({})

  const fetchData = useCallback(async () => {
    setLoading(true)
    try {
      const result = await adminApi.getWalletStatus()
      setData(result)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load wallet status')
    } finally {
      setLoading(false)
    }
  }, [])

  const refreshWalletBalance = useCallback(async (chain: string) => {
    setRefreshing((prev) => ({ ...prev, [chain]: true }))
    setRefreshErrors((prev) => ({ ...prev, [chain]: null }))
    try {
      const updated = await adminApi.refreshGasWalletBalance(chain)
      setData((prev) => prev ? {
        ...prev,
        hotWallets: prev.hotWallets.map((w) =>
          w.chain === chain ? { ...w, ...updated, lastFetchError: null } : w
        ),
      } : null)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Refresh failed'
      setRefreshErrors((prev) => ({ ...prev, [chain]: msg }))
    } finally {
      setRefreshing((prev) => ({ ...prev, [chain]: false }))
    }
  }, [])

  useEffect(() => { fetchData() }, [fetchData])

  if (loading) return <LoadingState message="Loading wallet status..." />
  if (error) return <ErrorState title={error} onRetry={fetchData} />
  if (!data) return null

  const { depositAddresses, hotWallets, orderSummary, configWarnings, mnemonicConfigured, evmHotWallet } = data
  const criticalWarnings = configWarnings.filter((w) => w.required)
  const totalOrders = Object.values(orderSummary).reduce((a, b) => a + b, 0)

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between">
        <PageHeader
          title="Platform Wallet Status"
          hint={
            <Hint kind="info" title="Notes">
              <p>Deposit addresses are where users send payment. Private keys are never shown.</p>
              <p>Hot wallet balances come from the last blockchain check and can be up to 30 minutes old.</p>
              <p>With the mnemonic system active, EVM deposit addresses are derived automatically: no env var needed for BSC or ETH. To override one, set its env var in Railway or add a DB entry on the Config page.</p>
              <p>Gas order counts refresh on page load; use Refresh for the latest.</p>
            </Hint>
          }
        />
        <Button variant="secondary" size="sm" onClick={fetchData}>Refresh</Button>
      </div>

      {/* Treasury Overview (Phase 6) */}
      <TreasuryOverview />

      {/* Mnemonic System Status */}
      {mnemonicConfigured ? (
        <div className="rounded-xl border border-success/20 bg-success/5 px-5 py-4 space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-success font-semibold text-sm">Mnemonic wallet system active</span>
            <Hint title="Mnemonic wallet system">All private keys come from one encrypted seed, so no key env vars are needed. The EVM hot wallet below serves ETH, BSC, Base, ARB, OP, Polygon and Avalanche.</Hint>
            <Badge variant="success" size="sm">HD Wallet</Badge>
          </div>
          {evmHotWallet && (
            <div>
              <p className="text-xs text-text-secondary font-medium">EVM hot wallet</p>
              <div className="flex items-center gap-1">
                <span className="min-w-0 truncate font-mono text-xs text-text-secondary sm:whitespace-normal sm:break-all" title={evmHotWallet}>{evmHotWallet}</span>
                <CopyButton text={evmHotWallet} />
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-warning/20 bg-warning/5 px-5 py-3">
          <p className="text-warning font-semibold text-sm">
            Mnemonic wallet system not configured
            <Hint kind="issue" className="ml-1.5" title="Legacy wallet mode" issueKey="wallet:legacy-mode" fix={<>Set <code>GAS_MASTER_KEY</code> and <code>GAS_SEED_CIPHERTEXT</code> in Railway.</>}>
              Running in legacy mode with <code>GAS_WALLET_PRIVATE_KEY_*</code> env vars.
            </Hint>
          </p>
        </div>
      )}

      {/* Configuration Warnings */}
      {configWarnings.length > 0 && (
        <div className={`rounded-xl border p-4 space-y-2 ${criticalWarnings.length > 0 ? 'bg-danger/5 border-danger/20' : 'bg-warning/5 border-warning/20'}`}>
          <p className={`text-sm font-semibold ${criticalWarnings.length > 0 ? 'text-danger' : 'text-warning'}`}>
            {criticalWarnings.length > 0 ? `${criticalWarnings.length} required environment variable(s) missing` : 'Optional environment variables not configured'}
          </p>
          <ul className="space-y-1">
            {configWarnings.map((w) => (
              <li key={w.key} className="flex min-w-0 items-center gap-2 text-xs text-text-secondary">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${w.required ? 'bg-danger' : 'bg-warning'}`} />
                <code className="min-w-0 truncate font-mono">{w.key}</code>
                <Hint kind="info" title={w.key}>{w.label}</Hint>
                {w.required && <Badge variant="danger" size="sm" className="ml-auto">Required</Badge>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Section 1: Deposit Addresses */}
      <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <h2 className="font-semibold text-text-primary">Deposit Addresses</h2>
          <span className="text-text-muted text-sm">{depositAddresses.filter((a) => a.configured).length} / {depositAddresses.length} configured</span>
        </div>
        <div className="divide-y divide-border">
          {depositAddresses.map((addr) => (
            <div key={`${addr.coin}_${addr.network}`} className="px-5 py-4 flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 mb-1">
                  <span className="font-semibold text-text-primary">{addr.coin}</span>
                  <Badge variant="outline" size="sm">{addr.network}</Badge>
                  {addr.chain !== addr.network && <Badge variant="outline" size="sm">{addr.chain}</Badge>}
                  {addr.source && (
                    <Badge
                      variant={addr.source === 'db' ? 'default' : addr.source === 'mnemonic' ? 'success' : 'outline'}
                      size="sm"
                    >
                      {addr.source === 'db' ? 'DB' : addr.source === 'mnemonic' ? 'MNEMONIC' : 'ENV'}
                    </Badge>
                  )}
                </div>
                {addr.configured && addr.address ? (
                  <div className="flex items-center">
                    <p className="min-w-0 truncate font-mono text-xs text-text-secondary sm:whitespace-normal sm:break-all" title={addr.address}>{addr.address}</p>
                    <CopyButton text={addr.address} />
                  </div>
                ) : (
                  <p className="text-xs text-text-muted italic">Not configured. Add it on the Config page.</p>
                )}
                {addr.updatedAt && (
                  <p className="hidden text-xs text-text-muted mt-1 sm:block">DB updated {fmtDateTime(addr.updatedAt)}</p>
                )}
              </div>
              <Badge variant={addr.configured ? 'success' : 'danger'} size="sm">
                {addr.configured ? 'Configured' : 'Missing'}
              </Badge>
            </div>
          ))}
        </div>
      </div>

      {/* Section 2: Hot Wallet Status */}
      <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <h2 className="font-semibold text-text-primary">Hot Wallet Status</h2>
          <span className="text-text-muted text-sm">{hotWallets.length} wallet(s)</span>
        </div>
        {hotWallets.length === 0 ? (
          <div className="px-5 py-8 text-center text-text-muted text-sm">
            No hot wallets configured. Add crypto gas fee chains via the Gas Fee page.
          </div>
        ) : (
          <div className="divide-y divide-border">
            {hotWallets.map((w) => {
              const isRefreshing = refreshing[w.chain] ?? false
              const refreshError = refreshErrors[w.chain] ?? null
              const fetchError = w.lastFetchError ?? null
              return (
                <div key={w.chain} className="px-5 py-4">
                  {/* Phones: title and button share the first line, the rest uses the full width. */}
                  <div className="relative sm:flex sm:items-start sm:justify-between sm:gap-4">
                    <div className="min-w-0 sm:flex-1">
                      <div className="mb-1 flex min-h-[2.25rem] flex-wrap items-center gap-1.5 pr-24 sm:mb-1.5 sm:min-h-0 sm:gap-2 sm:pr-0">
                        <span className="font-semibold text-text-primary">{w.chain}</span>
                        <Badge variant={WALLET_STATUS_VARIANT[w.status] ?? 'outline'} size="sm">
                          {w.status.charAt(0).toUpperCase() + w.status.slice(1)}
                        </Badge>
                        {!w.isActive && <Badge variant="outline" size="sm">Inactive</Badge>}
                      </div>
                      <div className="flex items-center gap-1 mb-1">
                        <p className="min-w-0 truncate font-mono text-xs text-text-secondary sm:whitespace-normal sm:break-all">
                          {w.chain === 'TON' && (w as { friendlyAddress?: string | null }).friendlyAddress
                            ? (w as { friendlyAddress?: string | null }).friendlyAddress
                            : w.address}
                        </p>
                        <CopyButton text={
                          w.chain === 'TON' && (w as { friendlyAddress?: string | null }).friendlyAddress
                            ? (w as { friendlyAddress?: string | null }).friendlyAddress!
                            : w.address
                        } />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-text-muted sm:gap-x-4">
                        <span>
                          Balance: {w.balance !== null ? `${w.balance.toLocaleString()} ${w.nativeSymbol}` : 'Not fetched'}
                          {w.balanceUsd != null && <span className="ml-1 text-text-muted">(${w.balanceUsd.toFixed(2)})</span>}
                        </span>
                        {w.alertThresholdUsd != null && <span>Alert at: ${w.alertThresholdUsd}</span>}
                        {w.pauseThresholdUsd != null && <span>Pause at: ${w.pauseThresholdUsd}</span>}
                      </div>
                      {w.balanceUsd != null && w.alertThresholdUsd != null && w.balanceUsd <= w.alertThresholdUsd && (
                        <p className={`text-xs mt-1 font-medium ${w.pauseThresholdUsd != null && w.balanceUsd <= w.pauseThresholdUsd ? 'text-danger' : 'text-warning'}`}>
                          {w.pauseThresholdUsd != null && w.balanceUsd <= w.pauseThresholdUsd
                            ? 'Below the pause limit: gas delivery is stopped'
                            : 'Below the alert limit: top up soon'}
                        </p>
                      )}
                      {fetchError && !refreshError && (
                        <p className="text-xs mt-1 text-danger font-mono break-all">
                          RPC error: {fetchError}
                        </p>
                      )}
                      {refreshError && (
                        <p className="text-xs mt-1 text-danger font-mono break-all">
                          Refresh failed: {refreshError}
                        </p>
                      )}
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => refreshWalletBalance(w.chain)}
                      disabled={isRefreshing}
                      className="absolute right-0 top-0 sm:static"
                      aria-label={`Refresh ${w.chain} balance`}
                    >
                      {isRefreshing ? 'Loading…' : <>Refresh<span className="hidden sm:inline">&nbsp;Balance</span></>}
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Section 3: Gas Order Summary */}
      <div className="bg-surface shadow-card rounded-xl border border-border overflow-hidden">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <h2 className="font-semibold text-text-primary">Gas Order Summary</h2>
          <span className="text-text-muted text-sm">{totalOrders} total orders</span>
        </div>
        {totalOrders === 0 ? (
          <div className="px-5 py-8 text-center text-text-muted text-sm">No gas orders yet.</div>
        ) : (
          <div className="grid grid-cols-3 lg:grid-cols-5 gap-px bg-border">
            {Object.entries(ORDER_STATUS_LABELS).map(([status, { label, variant }]) => {
              const count = orderSummary[status] ?? 0
              return (
                <div key={status} className="bg-surface px-2 py-3 text-center sm:px-5 sm:py-4">
                  <p className="text-lg sm:text-2xl font-bold text-text-primary">{count}</p>
                  <Badge variant={variant} size="sm" className="mt-1">{label}</Badge>
                </div>
              )
            })}
          </div>
        )}
      </div>

    </div>
  )
}
