'use client'
import { AlertTriangle } from 'lucide-react'
import { Section } from '@/components/ui/Section'
import { DateRange } from '@/components/ui/DateField'
import { AddressText } from '@/components/ui/AddressText'
import { useState, useCallback, type FormEvent } from 'react'
import { adminApi, ApiError, type HotWalletAsset } from '@/lib/api'
import { chainTxId } from '@/lib/explorers'
import { fmtDate } from '@/lib/fmt'
import { usePolling } from '@/hooks/usePolling'
import { useAuthStore } from '@/store/auth.store'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { PageHeader } from '@/components/ui/PageHeader'
import { Hint } from '@/components/ui/Hint'
import { TokenChainLogo } from '@/components/ui/TokenChainLogo'

// ─── Types ────────────────────────────────────────────────────────────────────

interface RevenueSummary {
  allTime:   { totalTokenFees: number; totalUsdFees: number; totalSwept: number; available: number; count: number }
  today:     { totalTokenFees: number; totalUsdFees: number; count: number }
  thisWeek:  { totalTokenFees: number; totalUsdFees: number }
  thisMonth: { totalTokenFees: number; totalUsdFees: number }
  byToken: Array<{ token: string; amount: number; usdAmount: number; count: number }>
  byChain: Array<{ chain: string; amount: number; usdAmount: number; count: number }>
  dailyChart: Array<{ date: string; tokenAmount: number; usdAmount: number; count: number }>
  treasuryAddresses: { evm: string | null; tron: string | null }
}

type WithdrawFamily = 'evm' | 'tron' | 'aptos'

interface WithdrawConfig {
  destinations: { evm: string | null; tron: string | null; aptos: string | null }
  withdrawable: HotWalletAsset[]
  native: HotWalletAsset[]
}

interface FeeEntry {
  id: string
  chain: string
  tokenSymbol: string | null
  tokenAmount: string | null
  usdAmount: string
  txHash: string | null
  sourceKey: string | null
  notes: string | null
  createdAt: string
}

interface SweepEntry {
  id: string
  chain: string
  nativeAmount: string
  nativeSymbol: string
  tokenSymbol: string | null
  tokenAmount: string | null
  usdAmount: string
  txHash: string | null
  fromAddress: string | null
  toAddress: string | null
  notes: string | null
  createdAt: string
}

interface WithdrawResult {
  txHash: string
  destination: string
  hotWalletAddress: string
  tokenSymbol: string
  chain: string
  amount: number
  hotWalletBalanceBefore: number
  remainingAvailable: number
  confirmed: boolean
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

const CHAIN_EXPLORER_TX: Record<string, string> = {
  BSC:  'https://bscscan.com/tx/',
  ETH:  'https://etherscan.io/tx/',
  BASE: 'https://basescan.org/tx/',
  ARB:  'https://arbiscan.io/tx/',
  OP:   'https://optimistic.etherscan.io/tx/',
  MATIC:'https://polygonscan.com/tx/',
  AVAX: 'https://snowtrace.io/tx/',
  OPBNB:'https://opbnbscan.com/tx/',
  TRON: 'https://tronscan.org/#/transaction/',
  APT:  'https://explorer.aptoslabs.com/txn/',
}

const CHAIN_LABEL: Record<string, string> = {
  BSC: 'BNB Chain (BEP20)', ETH: 'Ethereum (ERC20)', BASE: 'Base',
  ARB: 'Arbitrum', OP: 'Optimism', MATIC: 'Polygon', TRON: 'TRON (TRC20)',
  APT: 'Aptos', AVAX: 'Avalanche', OPBNB: 'opBNB',
}

const FAMILY_SHORT: Record<WithdrawFamily, string> = { evm: 'EVM networks', tron: 'TRON', aptos: 'Aptos' }

const FAMILY_LABEL: Record<WithdrawFamily, string> = {
  evm: 'BNB Chain, opBNB, Ethereum, Base, Arbitrum, Optimism, Polygon and Avalanche.',
  tron: 'TRON (TRC20)',
  aptos: 'Aptos',
}

function txUrl(chain: string, hash: string | null): string | null {
  if (!hash) return null
  const base = CHAIN_EXPLORER_TX[chain.toUpperCase()]
  return base ? base + chainTxId(hash) : null
}

function fmtAmount(n: string | number | null): string {
  if (n === null || n === undefined) return '—'
  const v = Number(n)
  return isNaN(v) ? '—' : v.toFixed(6).replace(/\.?0+$/, '') || '0'
}

function fmtUsd(n: string | number | null): string {
  if (n === null || n === undefined) return '—'
  const v = Number(n)
  return isNaN(v) ? '—' : `$${v.toFixed(2)}`
}

/** Rounds down, so "withdraw all" never shows more than is there. */
function fmtDown(n: number): string {
  return fmtAmount(Math.floor(n * 1e6) / 1e6)
}

function networkName(a: Pick<HotWalletAsset, 'chain' | 'isNative'>): string {
  const label = CHAIN_LABEL[a.chain] ?? a.chain
  // "(BEP20)" describes a token standard; it means nothing for the gas coin.
  return a.isNative ? label.replace(/ \(.*\)$/, '') : label
}

function extractWithdrawalId(key: string | null): string | null {
  if (!key) return null
  const p = key.split(':')
  return p.length >= 3 ? (p[2] ?? null) : null
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function StatCard({ label, primary, sub, badge }: {
  label: string; primary: string; sub?: string; badge?: { text: string; color: string }
}) {
  return (
    <div className="bg-surface shadow-card border border-border rounded-xl p-4">
      <p className="mb-0.5 text-xs text-text-muted sm:mb-1">{label}</p>
      <p className="text-lg font-bold sm:text-2xl text-text-primary">{primary}</p>
      {badge && (
        <span className={`inline-block mt-1 px-2 py-0.5 rounded text-xs font-medium ${badge.color}`}>
          {badge.text}
        </span>
      )}
      {sub && <p className="text-xs text-text-muted mt-1">{sub}</p>}
    </div>
  )
}

function DailyChart({ data }: { data: Array<{ date: string; tokenAmount: number; usdAmount?: number; count: number }> }) {
  const byDate = new Map(data.map(d => [d.date, d]))
  const days: Array<{ date: string; tokenAmount: number; usdAmount: number; count: number }> = []
  const today = new Date()
  for (let i = 29; i >= 0; i--) {
    const dt = new Date(today)
    dt.setDate(today.getDate() - i)
    const key = dt.toISOString().slice(0, 10)
    const hit = byDate.get(key)
    days.push({
      date: key,
      tokenAmount: hit?.tokenAmount ?? 0,
      usdAmount: hit?.usdAmount ?? 0,
      count: hit?.count ?? 0,
    })
  }

  const total = days.reduce((sum, d) => sum + d.tokenAmount, 0)
  if (total <= 0) {
    return (
      <div className="flex flex-col items-center justify-center h-40 text-center">
        <p className="text-sm font-medium text-text-secondary">No fees collected in the last 30 days</p>
        <p className="text-xs text-text-muted mt-1">Daily fee bars will appear here once withdrawals start generating fees.</p>
      </div>
    )
  }

  const max = Math.max(...days.map(d => d.tokenAmount), 0.000001)
  const fmtLabel = (iso: string) => {
    const [, m, d] = iso.split('-')
    return `${Number(m)}/${Number(d)}`
  }

  return (
    <div>
      <div className="flex items-end gap-1 h-40 w-full">
        {days.map(d => {
          const hasData = d.tokenAmount > 0
          return (
            <div key={d.date} className="group relative flex-1 h-full flex items-end">
              <div
                className={`w-full rounded-t-sm transition-colors ${hasData ? 'bg-emerald-500 group-hover:bg-emerald-600' : 'bg-border/60'}`}
                style={{ height: hasData ? `${Math.max((d.tokenAmount / max) * 100, 4)}%` : '3px' }}
              />
              <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover:block z-10 whitespace-nowrap bg-text-primary text-white text-[11px] rounded-md px-2 py-1 shadow-lg">
                <p className="font-semibold">{fmtLabel(d.date)}</p>
                <p>{fmtAmount(d.tokenAmount)} USDT</p>
                <p className="opacity-80">{fmtUsd(d.usdAmount)} · {d.count} fee{d.count !== 1 ? 's' : ''}</p>
              </div>
            </div>
          )
        })}
      </div>
      <div className="flex justify-between mt-2 text-[10px] text-text-muted">
        <span>{fmtLabel(days[0]!.date)}</span>
        <span>{fmtLabel(days[Math.floor(days.length / 2)]!.date)}</span>
        <span>{fmtLabel(days[days.length - 1]!.date)} (today)</span>
      </div>
    </div>
  )
}

// ─── Withdrawal Destination editor ────────────────────────────────────────────

function DestinationEditor({ destinations, isSuperAdmin, onSaved }: {
  destinations: WithdrawConfig['destinations']
  isSuperAdmin: boolean
  onSaved: () => void
}) {
  const [editing, setEditing] = useState<Record<WithdrawFamily, string>>({ evm: '', tron: '', aptos: '' })
  const [saving, setSaving]   = useState<WithdrawFamily | null>(null)
  const [err, setErr]         = useState<string | null>(null)
  const [open, setOpen]       = useState<WithdrawFamily | null>(null)

  const families: WithdrawFamily[] = ['evm', 'tron', 'aptos']

  async function save(family: WithdrawFamily) {
    const address = (editing[family] ?? '').trim()
    if (!address) return
    setSaving(family); setErr(null)
    try {
      await adminApi.setWithdrawDestination({ family, address })
      setEditing(e => ({ ...e, [family]: '' }))
      setOpen(null)
      onSaved()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save destination')
    } finally {
      setSaving(null)
    }
  }

  return (
    <div className="bg-surface shadow-card border border-border rounded-xl p-4">
      <h2 className="text-sm font-semibold text-text-primary mb-2">
        Your payout wallets
        <Hint className="ml-1.5" title="Withdrawal destination">Revenue is withdrawn from the hot wallet to these addresses. Set a wallet you control for each network.</Hint>
      </h2>
      {!isSuperAdmin && <p className="text-xs text-text-muted mb-3">Only a super-admin can change these.</p>}
      {err && <p className="text-xs text-red-600 dark:text-red-400 mb-2">{err}</p>}
      <div className="divide-y divide-border">
        {families.map(family => {
          const current = destinations[family]
          const isOpen = open === family
          return (
            <div key={family} className="py-2 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-text-primary">
                  {FAMILY_SHORT[family]}
                  {family === 'evm' && <Hint kind="info" title="Networks this wallet covers">{FAMILY_LABEL.evm}</Hint>}
                </span>
                {isSuperAdmin && (
                  <button type="button" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : family); setErr(null) }} className="rec-btn min-h-[32px] rounded-lg border border-border px-3 text-xs font-medium text-text-primary hover:bg-surface-alt">
                    {isOpen ? 'Close' : current ? 'Change' : 'Add'}
                  </button>
                )}
              </div>
              {current
                ? <AddressText value={current} label={`${FAMILY_SHORT[family]} payout address`} />
                : <p className="flex items-center gap-1.5 text-xs text-warning"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />Not set, withdrawals are off</p>}
              {isSuperAdmin && isOpen && (
                <div className="mt-2 flex gap-2">
                  <input
                    type="text"
                    autoFocus
                    aria-label={`New ${FAMILY_SHORT[family]} address`}
                    value={editing[family]}
                    onChange={e => setEditing(s => ({ ...s, [family]: e.target.value }))}
                    placeholder="Paste your wallet address"
                    className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs text-text-primary placeholder-text-muted focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                  <Button variant="primary" size="sm" onClick={() => save(family)} disabled={saving === family || !(editing[family] ?? '').trim()}>
                    {saving === family ? 'Saving…' : 'Save'}
                  </Button>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Withdraw Confirm Modal ────────────────────────────────────────────────────

function AmountRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? 'border-t border-border pt-2 font-semibold text-text-primary' : 'text-text-secondary'}`}>
      <dt className={strong ? '' : 'text-text-muted'}>{label}</dt>
      <dd className="font-mono text-right">{value}</dd>
    </div>
  )
}

// 5xx answers that come from the withdrawal itself, so the outcome is known.
const ANSWERED = new Set(['BALANCE_UNAVAILABLE', 'BROADCAST_FAILED', 'TX_REVERTED'])

function WithdrawModal({ row, destination, onSent, onClose }: {
  row: HotWalletAsset
  destination: string
  onSent: (result: WithdrawResult) => void
  onClose: () => void
}) {
  const [mode, setMode]     = useState<'all' | 'custom'>('all')
  const [custom, setCustom] = useState('')
  const [code, setCode]     = useState('')
  const [busy, setBusy]     = useState(false)
  const [error, setError]   = useState<string | null>(null)
  // One id per opened form. After an unknown outcome the form stays locked: reopen it to start over.
  const [requestId] = useState(() => crypto.randomUUID())
  const [locked, setLocked] = useState(false)

  const customAmount = Number(custom)
  const tooMuch = mode === 'custom' && customAmount > row.available
  const amountOk = mode === 'all' || (customAmount > 0 && !tooMuch)
  const label = mode === 'all' ? `${fmtDown(row.available)} ${row.token}` : customAmount > 0 ? `${custom} ${row.token}` : row.token

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy || locked || !amountOk || code.length !== 6) return
    setBusy(true)
    setError(null)
    try {
      onSent(await adminApi.withdrawRevenue({
        tokenSymbol: row.token, chain: row.chain, native: row.isNative, totpCode: code, requestId,
        // Leaving the amount out means "everything available", worked out again by the server.
        ...(mode === 'custom' ? { amount: customAmount } : {}),
      }))
    } catch (err) {
      // No answer, or one from a gateway in between: the money may have gone out.
      const unknown = !(err instanceof ApiError) || !err.status || (err.status >= 500 && !ANSWERED.has(err.code))
      if (unknown || (err instanceof ApiError && err.code === 'ALREADY_SUBMITTED')) setLocked(true)
      setError(unknown
        ? 'The connection dropped, so this may have been sent. Check your wallet and the Audit Log before starting a new withdrawal.'
        : err.message)
      setCode('') // each code works once
      setBusy(false)
    }
  }

  return (
    <Modal isOpen onClose={busy ? () => {} : onClose} title={`Withdraw ${row.token} from ${networkName(row)}`}>
      <form onSubmit={submit} className="space-y-4 text-sm">
        <dl className="space-y-1.5 text-xs">
          <AmountRow label="In the hot wallet" value={fmtAmount(row.onChain)} />
          {row.userLiability > 0 && <AmountRow label="Owed to users" value={`−${fmtAmount(row.userLiability)}`} />}
          {row.pendingOut > 0 && <AmountRow label="Pending user withdrawals" value={`−${fmtAmount(row.pendingOut)}`} />}
          {row.openOrders > 0 && <AmountRow label="Open gas orders" value={`−${fmtAmount(row.openOrders)}`} />}
          {row.buffer > 0 && <AmountRow label={row.isNative ? 'Kept for user withdrawal fees' : 'Safety reserve'} value={`−${fmtAmount(row.buffer)}`} />}
          {row.feeReserve > 0 && <AmountRow label="Network fee (maximum)" value={`−${fmtAmount(row.feeReserve)}`} />}
          <AmountRow strong label="Available" value={`${fmtDown(row.available)} ${row.token}`} />
        </dl>

        <div>
          <p className="text-xs text-text-muted mb-1">Sends to</p>
          <p className="font-mono text-xs break-all text-text-primary">{destination}</p>
          <p className="text-xs text-text-muted mt-1">Compare the whole address with your wallet. This can&apos;t be reversed.</p>
        </div>

        <fieldset disabled={busy} className="space-y-1">
          <legend className="text-xs text-text-muted mb-1">Amount</legend>
          <label className="flex items-center gap-2 min-h-[44px] cursor-pointer">
            <input type="radio" name="withdraw-mode" checked={mode === 'all'} onChange={() => setMode('all')} className="accent-emerald-600" />
            <span>All available</span>
          </label>
          <label className="flex items-center gap-2 min-h-[44px] cursor-pointer">
            <input type="radio" name="withdraw-mode" checked={mode === 'custom'} onChange={() => setMode('custom')} className="accent-emerald-600" />
            <span>Other amount</span>
          </label>
          {mode === 'custom' && (
            <div className="ml-6">
              <input
                type="text" inputMode="decimal" autoComplete="off" aria-label={`Amount in ${row.token}`}
                aria-invalid={tooMuch} aria-describedby="withdraw-amount-help"
                value={custom} onChange={e => { if (/^\d*\.?\d*$/.test(e.target.value)) setCustom(e.target.value) }}
                placeholder="0.00"
                className="bg-surface border border-border rounded px-3 min-h-[44px] w-full text-text-primary text-base font-mono"
              />
              <p id="withdraw-amount-help" className={`text-xs mt-1 ${tooMuch ? 'text-red-600 dark:text-red-400' : 'text-text-muted'}`}>
                {tooMuch ? `Only ${fmtDown(row.available)} ${row.token} is available.` : `Up to ${fmtDown(row.available)} ${row.token}`}
              </p>
            </div>
          )}
        </fieldset>

        {row.isNative && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Customers&apos; {networkName(row)} gas orders are paid from this balance. If it runs out, new orders there can&apos;t be delivered.
          </p>
        )}

        <div>
          <label htmlFor="withdraw-totp" className="block text-xs text-text-muted mb-1">2FA code from your authenticator app</label>
          <input
            id="withdraw-totp" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={busy}
            value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
            className="bg-surface border border-border rounded px-3 min-h-[44px] w-full text-text-primary text-base font-mono tracking-widest"
          />
        </div>

        {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}

        <div className="flex gap-3">
          <Button type="submit" variant="primary" disabled={busy || locked || !amountOk || code.length !== 6} className="flex-1">
            {busy ? 'Sending…' : `Withdraw ${label}`}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        </div>
      </form>
    </Modal>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function PlatformRevenuePage() {
  const user = useAuthStore((s) => s.user)
  const isSuperAdmin = user?.role === 'super_admin'

  const [summary, setSummary]             = useState<RevenueSummary | null>(null)
  const [summaryError, setSummaryError]   = useState<string | null>(null)

  const [wConfig, setWConfig]             = useState<WithdrawConfig | null>(null)

  const [feeEntries, setFeeEntries]       = useState<FeeEntry[]>([])
  const [feePagination, setFeePagination] = useState({ total: 0, pages: 1, page: 1 })
  const [feePage, setFeePage]             = useState(1)
  const [feeToken, setFeeToken]           = useState('')
  const [feeChain, setFeeChain]           = useState('')
  const [feeFrom, setFeeFrom]             = useState('')
  const [feeTo, setFeeTo]                 = useState('')
  const [feeSearch, setFeeSearch]         = useState('')

  const [sweepHistory, setSweepHistory]   = useState<SweepEntry[]>([])
  const [sweepPagination, setSweepPagination] = useState({ total: 0, pages: 1, page: 1 })
  const [sweepPage, setSweepPage]         = useState(1)

  const [withdrawModal, setWithdrawModal] = useState<HotWalletAsset | null>(null)
  const [withdrawResult, setWithdrawResult] = useState<WithdrawResult | null>(null)

  const fetchSummary = useCallback(async () => {
    try {
      const res = await adminApi.getPlatformRevenueSummary()
      setSummary(res as unknown as RevenueSummary)
      setSummaryError(null)
    } catch (e) { setSummaryError(e instanceof Error ? e.message : 'Failed to load') }
  }, [])

  const fetchWithdrawConfig = useCallback(async () => {
    try {
      const res = await adminApi.getWithdrawConfig()
      setWConfig(res)
    } catch { /* silent */ }
  }, [])

  const fetchFees = useCallback(async () => {
    try {
      const params: Record<string, string | number | undefined> = { page: feePage, limit: 20 }
      if (feeToken)  params.token  = feeToken
      if (feeChain)  params.chain  = feeChain
      if (feeFrom)   params.from   = feeFrom
      if (feeTo)     params.to     = feeTo
      if (feeSearch) params.search = feeSearch
      const res = await adminApi.getPlatformFeeHistory(params)
      setFeeEntries(res.entries)
      setFeePagination(res.pagination)
    } catch { /* silent */ }
  }, [feePage, feeToken, feeChain, feeFrom, feeTo, feeSearch])

  const fetchSweepHistory = useCallback(async () => {
    try {
      const res = await adminApi.getPlatformSweepHistory({ page: sweepPage, limit: 10 })
      setSweepHistory(res.entries)
      setSweepPagination(res.pagination)
    } catch { /* silent */ }
  }, [sweepPage])

  usePolling(fetchSummary,        30_000, true)
  usePolling(fetchWithdrawConfig, 60_000, true)
  usePolling(fetchFees,           30_000, true, [feePage, feeToken, feeChain, feeFrom, feeTo, feeSearch])
  usePolling(fetchSweepHistory,   30_000, true, [sweepPage])

  function onWithdrawSent(result: WithdrawResult) {
    setWithdrawResult(result)
    setWithdrawModal(null)
    void fetchWithdrawConfig()
    void fetchSweepHistory()
  }

  function destinationFor(row: HotWalletAsset): string | null {
    if (!wConfig) return null
    const fam = row.family
    if (fam === 'evm' || fam === 'tron' || fam === 'aptos') return wConfig.destinations[fam] ?? null
    return null
  }

  /** Why this coin cannot be withdrawn now, or null when it can. */
  function withdrawNote(row: HotWalletAsset): string | null {
    return !row.supported ? 'This network is withdrawn by hand for now.'
      : row.readFailed ? "The balance couldn't be read. It is tried again every minute."
      : row.available <= 0 ? 'Nothing is available: what is there belongs to users or open orders.'
      : !destinationFor(row) ? 'Set a payout wallet for this network first.'
      : !isSuperAdmin ? 'Only a super-admin can withdraw.'
      : null
  }

  if (!summary && !summaryError) return <LoadingState />
  if (summaryError && !summary)  return <ErrorState title={summaryError} onRetry={fetchSummary} />

  const s = summary!
  const hasDailyFees = s.dailyChart.some(d => d.tokenAmount > 0 || d.usdAmount > 0)
  const assets = [...(wConfig?.native ?? []), ...(wConfig?.withdrawable ?? [])]

  return (
    <div className="mx-auto max-w-7xl space-y-5 sm:space-y-8 sm:p-6">
      {/* Header */}
      <PageHeader
        title="Platform Revenue"
        hint={<Hint title="Platform Revenue">Platform-owned funds in the hot wallet. Withdraw your revenue to an external wallet you control.</Hint>}
      />

      {/* Withdraw result banner */}
      {withdrawResult && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-4 text-sm">
          <p className="font-semibold text-emerald-700 dark:text-emerald-300 mb-2">{withdrawResult.confirmed ? 'Withdrawal confirmed' : 'Withdrawal sent, waiting for the network to confirm it'}</p>
          <div className="grid grid-cols-2 gap-x-8 gap-y-1 text-xs font-mono text-text-secondary">
            <span className="text-text-muted">Amount</span>
            <span>{fmtAmount(withdrawResult.amount)} {withdrawResult.tokenSymbol} on {CHAIN_LABEL[withdrawResult.chain] ?? withdrawResult.chain}</span>
            <span className="text-text-muted">Destination</span>
            <span className="break-all">{withdrawResult.destination}</span>
            <span className="text-text-muted">TX Hash</span>
            <span>
              {txUrl(withdrawResult.chain, withdrawResult.txHash) ? (
                <a href={txUrl(withdrawResult.chain, withdrawResult.txHash)!} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                  {withdrawResult.txHash.slice(0, 20)}…
                </a>
              ) : withdrawResult.txHash}
            </span>
            <span className="text-text-muted">Remaining available</span>
            <span>{fmtAmount(withdrawResult.remainingAvailable)} {withdrawResult.tokenSymbol}</span>
          </div>
          <button onClick={() => setWithdrawResult(null)} className="mt-3 text-xs text-text-muted hover:text-text-primary">Dismiss</button>
        </div>
      )}

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
        <StatCard label="Withdrawal Fees (All Time)" primary={`${fmtAmount(s.allTime.totalTokenFees)} USDT`} sub={`${fmtUsd(s.allTime.totalUsdFees)} · ${s.allTime.count} fee${s.allTime.count !== 1 ? 's' : ''}`} />
        <StatCard label="Today" primary={`${fmtAmount(s.today.totalTokenFees)} USDT`} sub={`${fmtUsd(s.today.totalUsdFees)} · ${s.today.count} fee${s.today.count !== 1 ? 's' : ''}`} />
        <StatCard label="This Week" primary={`${fmtAmount(s.thisWeek.totalTokenFees)} USDT`} sub={fmtUsd(s.thisWeek.totalUsdFees)} />
        <StatCard label="This Month" primary={`${fmtAmount(s.thisMonth.totalTokenFees)} USDT`} sub={fmtUsd(s.thisMonth.totalUsdFees)} />
      </div>

      {/* Withdrawal destination editor */}
      {wConfig && (
        <DestinationEditor destinations={wConfig.destinations} isSuperAdmin={isSuperAdmin} onSaved={fetchWithdrawConfig} />
      )}

      {/* Withdraw to external wallet */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-4">
        <h2 className="text-sm font-semibold text-text-primary mb-3">
          Withdraw from Hot Wallet
          <Hint kind="info" className="ml-1.5" title="How withdrawing works">
            <p>The hot wallet holds user balances as well as platform money. <strong>Available</strong> is what is left after user funds, pending user withdrawals, open gas orders and the network fee.</p>
            <p>Only a super-admin can withdraw, with a new 2FA code every time. Money only goes to the saved destination above.</p>
            <p>TRON, Solana, TON and Sui are withdrawn manually for now.</p>
          </Hint>
        </h2>
        {!wConfig ? (
          <p className="text-sm text-text-muted">Loading balances…</p>
        ) : (
          <table className="rec w-full text-sm">
            <caption className="sr-only">Hot wallet balances</caption>
            <thead>
              <tr className="border-b border-border text-xs text-text-muted">
                <th scope="col" className="py-2 text-left font-medium">Coin</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">In wallet</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Held</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">Available</th>
                <th scope="col"><span className="sr-only">Action</span></th>
              </tr>
            </thead>
            <tbody className="lg:divide-y lg:divide-border">
              {assets.map(row => {
                const note = withdrawNote(row)
                return (
                  <tr key={`${row.isNative ? 'native' : 'token'}:${row.token}:${row.chain}`}>
                    <td className="r-5 r-bare py-2.5">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <TokenChainLogo tokenSymbol={row.isNative ? null : row.token} chain={row.chain} size="sm" />
                        <span className="min-w-0 truncate"><span className="font-semibold">{row.token}</span> <span className="text-text-muted max-lg:block max-lg:truncate max-lg:text-[11px] max-lg:leading-4">{networkName({ chain: row.chain, isNative: true })}</span></span>
                        {note && <Hint kind="info" title="Why there is no Withdraw button">{note}</Hint>}
                      </span>
                    </td>
                    <td className="r-2 px-3 py-2.5 text-right font-mono text-text-secondary">{row.readFailed ? '—' : fmtAmount(row.onChain)}</td>
                    <td className="r-2 px-3 py-2.5 text-right font-mono text-text-muted">{row.readFailed ? '—' : fmtAmount(Math.max(0, row.onChain - row.available))}</td>
                    <td className="r-3 px-3 py-2.5 text-right font-mono font-semibold text-text-primary">{row.readFailed ? '—' : fmtDown(row.available)}</td>
                    <td className={`r-12 r-bare py-1.5 text-right ${note ? 'r-hide' : ''}`}>
                      {!note && <Button variant="primary" size="sm" className="max-lg:w-full" onClick={() => setWithdrawModal(row)} aria-label={`Withdraw ${row.token} from ${networkName(row)}`}>Withdraw</Button>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Withdrawal history */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-4">
        <h2 className="text-sm font-semibold text-text-primary mb-3">Withdrawal History</h2>
        {sweepHistory.length === 0 ? (
          <p className="text-sm text-text-muted">No withdrawals yet.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="rec w-full text-xs">
                <thead>
                  <tr className="text-text-muted border-b border-border">
                    <th className="text-left py-2">Date</th>
                    <th className="text-left py-2">Network</th>
                    <th className="text-right py-2">Amount</th>
                    <th className="text-left py-2 pl-4">TX Hash</th>
                    <th className="text-left py-2 pl-4">To</th>
                  </tr>
                </thead>
                <tbody>
                  {sweepHistory.map(e => {
                    const url = txUrl(e.chain, e.txHash)
                    return (
                      <tr key={e.id} className="border-b border-border hover:bg-surface">
                        <td className="r-4 py-2 text-text-muted whitespace-nowrap">{fmtDate(e.createdAt)}</td>
                        <td className="r-6 r-bare r-end r-second py-2 text-primary">{networkName({ chain: e.chain, isNative: true })}</td>
                        <td className="r-6 r-bare r-first py-2 text-right font-mono text-emerald-600 dark:text-emerald-400">{e.tokenSymbol ? `${fmtAmount(e.tokenAmount)} ${e.tokenSymbol}` : `${fmtAmount(Math.abs(Number(e.nativeAmount)))} ${e.nativeSymbol}`}</td>
                        <td className="r-4 py-2 pl-4"><AddressText short value={e.txHash} href={url} label="tx hash" /></td>
                        <td className="r-4 py-2 pl-4"><AddressText short value={e.toAddress} /></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {sweepPagination.pages > 1 && (
              <div className="flex items-center justify-between mt-3 text-xs text-text-muted">
                <span>{sweepPagination.total} total</span>
                <div className="flex gap-2">
                  <button disabled={sweepPage <= 1} onClick={() => setSweepPage(p => p - 1)} className="px-2 py-1 border border-border rounded disabled:opacity-30">Prev</button>
                  <span>{sweepPage}/{sweepPagination.pages}</span>
                  <button disabled={sweepPage >= sweepPagination.pages} onClick={() => setSweepPage(p => p + 1)} className="px-2 py-1 border border-border rounded disabled:opacity-30">Next</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Breakdown tables */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-surface shadow-card border border-border rounded-xl p-4">
          <h2 className="text-sm font-semibold text-text-secondary mb-3">Fees by Token</h2>
          <div className="overflow-x-auto">
          <table data-no-stack className="w-full text-xs sm:text-sm">
            <thead><tr className="text-xs text-text-muted border-b border-border"><th className="text-left py-1.5">Token</th><th className="text-right py-1.5">Collected</th><th className="text-right py-1.5">USD</th><th className="text-right py-1.5">Count</th></tr></thead>
            <tbody>
              {s.byToken.map(r => (
                <tr key={r.token} className="border-b border-border hover:bg-surface">
                  <td className="py-2 font-mono text-emerald-600 dark:text-emerald-400">{r.token}</td>
                  <td className="py-2 text-right text-text-primary">{fmtAmount(r.amount)}</td>
                  <td className="py-2 text-right text-text-muted">{fmtUsd(r.usdAmount)}</td>
                  <td className="py-2 text-right text-text-muted">{r.count}</td>
                </tr>
              ))}
              {s.byToken.length === 0 && <tr><td colSpan={4} className="py-4 text-center text-text-muted">No data</td></tr>}
            </tbody>
          </table>
          </div>
        </div>
        <div className="bg-surface shadow-card border border-border rounded-xl p-4">
          <h2 className="text-sm font-semibold text-text-secondary mb-3">Fees by Network</h2>
          <div className="overflow-x-auto">
          <table data-no-stack className="w-full text-xs sm:text-sm">
            <thead><tr className="text-xs text-text-muted border-b border-border"><th className="text-left py-1.5">Network</th><th className="text-right py-1.5">Collected</th><th className="text-right py-1.5">USD</th><th className="text-right py-1.5">Count</th></tr></thead>
            <tbody>
              {s.byChain.map(r => (
                <tr key={r.chain} className="border-b border-border hover:bg-surface">
                  <td className="py-2 text-primary">{networkName({ chain: r.chain, isNative: true })}</td>
                  <td className="py-2 text-right text-text-primary">{fmtAmount(r.amount)}</td>
                  <td className="py-2 text-right text-text-muted">{fmtUsd(r.usdAmount)}</td>
                  <td className="py-2 text-right text-text-muted">{r.count}</td>
                </tr>
              ))}
              {s.byChain.length === 0 && <tr><td colSpan={4} className="py-4 text-center text-text-muted">No data</td></tr>}
            </tbody>
          </table>
          </div>
        </div>
      </div>

      {/* 30-day chart */}
      <Section
        title="Daily fees, last 30 days"
        hint={<Hint kind="info" title="Daily fees">Each bar is one day. Tap or point at a bar for the exact amount.</Hint>}
        summary={hasDailyFees ? undefined : 'No fees collected in this period'}
        defaultOpen={hasDailyFees}
      >
        <div className="p-4"><DailyChart data={s.dailyChart} /></div>
      </Section>

      {/* Fee history */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-text-primary">Fee collection history</h2>
          {(feeToken || feeChain || feeFrom || feeTo || feeSearch) && (
            <button type="button" onClick={() => { setFeeToken(''); setFeeChain(''); setFeeFrom(''); setFeeTo(''); setFeeSearch(''); setFeePage(1) }} className="text-xs font-medium text-primary hover:underline">Clear filters</button>
          )}
        </div>
        <div className="mb-3 grid grid-cols-3 gap-2 lg:grid-cols-[1fr_1fr_1.5fr_2fr]">
          {([['Token', feeToken, (v: string) => setFeeToken(v.toUpperCase())], ['Network', feeChain, (v: string) => setFeeChain(v.toUpperCase())], ['Search tx', feeSearch, setFeeSearch]] as const).map(([label, value, set]) => (
            <input key={label} type="text" aria-label={label} placeholder={label} value={value} onChange={e => { set(e.target.value); setFeePage(1) }} className="h-10 min-w-0 rounded-lg border border-border bg-surface px-3 text-sm text-text-primary placeholder-text-muted focus:outline-none focus:ring-2 focus:ring-primary" />
          ))}
          <DateRange className="col-span-3 sm:min-w-0 lg:col-span-1" from={feeFrom} to={feeTo} onFrom={v => { setFeeFrom(v); setFeePage(1) }} onTo={v => { setFeeTo(v); setFeePage(1) }} />
        </div>
        {feeEntries.length === 0 ? (
          <p className="text-text-muted text-sm py-4">No fee entries found.</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="rec w-full text-xs">
                <thead>
                  <tr className="text-text-muted border-b border-border">
                    <th className="text-left py-2">Date</th>
                    <th className="text-left py-2">Network</th>
                    <th className="text-right py-2">Fee</th>
                    <th className="text-right py-2">USD</th>
                    <th className="text-left py-2 pl-3">TX Hash</th>
                    <th className="text-left py-2 pl-3">Withdrawal</th>
                  </tr>
                </thead>
                <tbody>
                  {feeEntries.map(e => {
                    const url  = txUrl(e.chain, e.txHash)
                    const wdId = extractWithdrawalId(e.sourceKey)
                    return (
                      <tr key={e.id} className="border-b border-border hover:bg-surface">
                        <td className="r-3 r-bare r-end r-third py-2 text-text-muted whitespace-nowrap">{fmtDate(e.createdAt)}</td>
                        <td className="r-4 r-bare r-second py-2 text-primary">{networkName({ chain: e.chain, isNative: true })}</td>
                        <td className="r-5 r-bare r-first py-2 text-right font-mono text-emerald-600 dark:text-emerald-400">{fmtAmount(e.tokenAmount)} {e.tokenSymbol}</td>
                        <td className="r-3 py-2 text-right text-text-muted">{fmtUsd(e.usdAmount)}</td>
                        <td className="r-5 py-2 pl-3"><AddressText short value={e.txHash} href={url} label="tx hash" /></td>
                        <td className="r-4 py-2 pl-3">
                          {wdId ? <a href={`/admin/withdrawals/${wdId}`} className="font-mono text-primary hover:underline">{wdId.slice(-8)}</a> : <span className="text-text-muted">—</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {feePagination.pages > 1 && (
              <div className="flex items-center justify-between mt-3 text-xs text-text-muted">
                <span>{feePagination.total} total</span>
                <div className="flex gap-2">
                  <button disabled={feePage <= 1} onClick={() => setFeePage(p => p - 1)} className="px-2 py-1 border border-border rounded disabled:opacity-30">Prev</button>
                  <span>{feePage}/{feePagination.pages}</span>
                  <button disabled={feePage >= feePagination.pages} onClick={() => setFeePage(p => p + 1)} className="px-2 py-1 border border-border rounded disabled:opacity-30">Next</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>


      {/* Withdraw confirmation modal */}
      {withdrawModal && destinationFor(withdrawModal) && (
        <WithdrawModal
          row={withdrawModal}
          destination={destinationFor(withdrawModal)!}
          onSent={onWithdrawSent}
          onClose={() => setWithdrawModal(null)}
        />
      )}
    </div>
  )
}
