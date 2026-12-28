'use client'
import { FactLine } from '@/components/ui/Facts'
import { Hint } from '@/components/ui/Hint'
import { AddressText } from '@/components/ui/AddressText'
import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { adminApi } from '@/lib/api'
import { useAuthStore } from '@/store/auth.store'
import { toast } from '@/lib/toast'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/Button'
import { Badge, type BadgeVariant } from '@/components/ui/Badge'
import { ArrowLeft, RefreshCw, Wrench } from 'lucide-react'

type Diag = Awaited<ReturnType<typeof adminApi.getGasTokenDiagnostics>>['report'][number]
type Verdict = Diag['verdict']

// Verdict → how it reads in the UI. Severity drives sort + summary order.
const VERDICT_META: Record<Verdict, { label: string; variant: BadgeVariant; severity: number; blurb: string }> = {
  WRONG_ADDRESS:    { label: 'Wrong address',    variant: 'danger',  severity: 0, blurb: 'No correct token at the stored address' },
  ADDRESS_MISSING:  { label: 'No address',       variant: 'danger',  severity: 0, blurb: 'No contract address configured' },
  UNKNOWN_ERROR:    { label: 'Read error',       variant: 'danger',  severity: 1, blurb: 'Unexpected on-chain read failure' },
  RPC_ERROR:        { label: 'RPC problem',      variant: 'warning', severity: 2, blurb: 'Address is correct; the RPC node failed' },
  RATE_LIMITED:     { label: 'Rate limited',     variant: 'warning', severity: 2, blurb: 'RPC returned 429 — needs an API key' },
  NOT_SUPPORTED:    { label: 'Not supported',    variant: 'info',    severity: 3, blurb: 'No balance reader for this chain yet' },
  INACTIVE:         { label: 'Inactive',         variant: 'default', severity: 4, blurb: 'Healthy but hidden (token inactive)' },
  CANONICAL_UNKNOWN:{ label: 'Verified',         variant: 'success', severity: 5, blurb: 'Token verified on-chain (no canonical ref)' },
  OK:               { label: 'OK',               variant: 'success', severity: 6, blurb: 'Verified and canonical' },
}

export default function GasTokenDiagnosticsPage() {
  const router = useRouter()
  const isSuperAdmin = useAuthStore((s) => s.user?.role === 'super_admin')

  const [report, setReport] = useState<Diag[] | null>(null)
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [fixing, setFixing] = useState(false)

  const load = useCallback(async () => {
    setLoading(true); setError(null)
    try {
      const r = await adminApi.getGasTokenDiagnostics()
      setReport(r.report); setCounts(r.counts)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to run diagnostics')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const fixableCount = (report ?? []).filter((d) => d.verdict === 'WRONG_ADDRESS' && d.canonicalAddress).length

  const handleFix = async () => {
    setFixing(true)
    try {
      const { changes } = await adminApi.fixGasTokenAddresses()
      if (changes.length === 0) toast.info('Nothing to fix', 'All addresses are already canonical.')
      else toast.success(`Corrected ${changes.length} address(es)`, changes.map((c) => `${c.chain} ${c.symbol}`).join(', '))
      await load()
    } catch (e: unknown) {
      toast.error('Fix failed', e instanceof Error ? e.message : undefined)
    } finally {
      setFixing(false)
    }
  }

  if (loading) return <LoadingState message="Probing every configured token on-chain…" />
  if (error)   return <ErrorState description={error} onRetry={() => void load()} />
  if (!report) return null

  const sorted = [...report].sort(
    (a, b) =>
      VERDICT_META[a.verdict].severity - VERDICT_META[b.verdict].severity ||
      a.chainSlug.localeCompare(b.chainSlug) ||
      a.symbol.localeCompare(b.symbol),
  )

  return (
    <div className="space-y-4 max-w-4xl">
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <button
          onClick={() => router.push('/admin/gas')}
          className="flex items-center gap-1.5 text-xs text-text-muted hover:text-text-secondary transition-colors"
        >
          <ArrowLeft size={14} /> <span className="whitespace-nowrap">Gas</span>
        </button>
        <div className="flex items-center gap-2">
          {isSuperAdmin && fixableCount > 0 && (
            <Button size="sm" variant="primary" disabled={fixing} onClick={() => void handleFix()}>
              <Wrench size={14} className="shrink-0" /> <span className="whitespace-nowrap">{fixing ? 'Fixing…' : `Fix ${fixableCount} address${fixableCount > 1 ? 'es' : ''}`}</span>
            </Button>
          )}
          <Button size="sm" variant="secondary" disabled={loading} onClick={() => void load()}>
            <RefreshCw size={14} className="shrink-0" /> <span className="whitespace-nowrap">Re-run</span>
          </Button>
        </div>
      </div>

      {/* Intro */}
      <div>
        <h1 className="flex items-center gap-2 text-lg font-bold text-text-primary">Gas Token Diagnostics
          <Hint title="Gas Token Diagnostics">
            <p>Every token is checked live on its network: is the contract address the right one, and can the balance be read?</p>
            <p>When a read fails, the reason shows whether the address is wrong, the network connection is unhealthy, or the network has no reader yet.</p>
          </Hint>
        </h1>
        {/* Summary chips */}
        <div className="flex flex-wrap gap-2 mt-3">
          {Object.entries(counts)
            .sort((a, b) => VERDICT_META[a[0] as Verdict].severity - VERDICT_META[b[0] as Verdict].severity)
            .map(([v, n]) => (
              <Badge key={v} variant={VERDICT_META[v as Verdict].variant} size="sm">
                {VERDICT_META[v as Verdict].label}: {n}
              </Badge>
            ))}
        </div>
      </div>

      {/* Rows */}
      <div className="divide-y divide-border rounded-xl border border-border bg-surface">
        {sorted.map((d) => {
          const meta = VERDICT_META[d.verdict]
          const mismatch = d.canonicalAddress && d.addressMatchesCanonical === false
          const healthy = d.verdict === 'OK' || d.verdict === 'CANONICAL_UNKNOWN'
          return (
            <div key={d.chainSlug + d.symbol} className="px-3 py-2.5 sm:px-4">
              <div className="mb-0.5 flex items-center gap-1.5">
                <span className="min-w-0 truncate text-sm font-semibold text-text-primary">{d.symbol} <span className="font-normal text-text-muted">on {d.chainSlug}</span></span>
                <Hint kind={healthy ? 'info' : 'issue'} title={meta.label} {...(healthy ? {} : { fix: d.remediation })}>
                  <p>{meta.blurb}.</p>
                  {healthy && d.remediation && <p>{d.remediation}</p>}
                  {!d.willShowInWalletView && d.verdict !== 'INACTIVE' && <p>Not shown in the hot wallet view.</p>}
                </Hint>
                <span className="ml-auto flex shrink-0 gap-1 whitespace-nowrap">
                  {d.deliveryLive && <Badge variant="gold" size="sm">Live</Badge>}
                  <Badge variant={meta.variant} size="sm">{meta.label}</Badge>
                </span>
              </div>
              <FactLine label="Contract"><AddressText value={d.configuredAddress} label="contract address" /></FactLine>
              {mismatch && <FactLine label="Should be"><AddressText value={d.canonicalAddress} label="correct address" className="text-success" /></FactLine>}
              <FactLine label="Check">
                <span className={`truncate text-xs ${d.probeError ? 'text-danger' : ''}`}>{d.probeError ? d.probeError : d.probeOk ? `Read fine, ${d.probeDecimals} decimals` : '—'}</span>
                <span className="ml-auto max-w-[45%] shrink-0 truncate font-mono text-[11px] text-text-muted" title={d.rpcUrl ?? undefined}>{(d.rpcUrl ?? '').replace(/^https?:\/\//, '')}</span>
              </FactLine>
            </div>
          )
        })}
      </div>

      {!isSuperAdmin && fixableCount > 0 && (
        <p className="text-xs text-text-muted text-center">
          {fixableCount} token(s) have a one-click canonical fix available — ask a super-admin to apply it, or run
          {' '}<span className="font-mono">npm run gas:diagnose-tokens -- --fix</span>.
        </p>
      )}
    </div>
  )
}
