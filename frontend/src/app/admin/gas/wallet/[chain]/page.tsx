'use client'
import { Hint } from '@/components/ui/Hint'
import { AddressText } from '@/components/ui/AddressText'
import { useState, useEffect, useCallback } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { adminApi, ApiError } from '@/lib/api'
import { chainDisplayName } from '@/lib/chainDisplayName'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { TokenChainLogo } from '@/components/ui/TokenChainLogo'
import { CopyButton } from '@/components/ui/CopyButton'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Button } from '@/components/ui/Button'
import { Badge } from '@/components/ui/Badge'
import { ArrowLeft, RefreshCw } from 'lucide-react'

type WalletTokens = Awaited<ReturnType<typeof adminApi.getHotWalletTokens>>

function fmtBalance(n: number | null): string {
  if (n === null) return '—'
  if (n === 0) return '0'
  if (n < 0.0001) return n.toExponential(2)
  return n.toLocaleString(undefined, { maximumFractionDigits: 6 })
}
function fmtUsd(n: number | null): string {
  if (n === null) return ''
  return `~$${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
}

export default function HotWalletDetailPage() {
  const params = useParams<{ chain: string }>()
  const router = useRouter()
  const chain = (params?.chain ?? '').toString().toUpperCase()

  const [data, setData] = useState<WalletTokens | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true); else setLoading(true)
    setError(null)
    try {
      setData(await adminApi.getHotWalletTokens(chain))
    } catch (e: unknown) {
      // Only 404 means "not set up"; a 403 is a permission problem and shows its own message.
      setMissing(e instanceof ApiError && e.status === 404)
      setError(e instanceof Error ? e.message : 'Failed to load wallet balances')
    } finally {
      setLoading(false); setRefreshing(false)
    }
  }, [chain])

  useEffect(() => { void load() }, [load])

  if (loading) return <LoadingState message="Loading wallet balances…" />
  if (error)   return <ErrorState notFound={missing} description={missing ? 'This chain is not set up.' : error} onRetry={() => void load()} />
  if (!data)   return null

  const tokenUsdTotal = data.tokens.reduce((sum, t) => sum + (t.usd ?? 0), 0)
  const totalUsd = (data.nativeUsd ?? 0) + tokenUsdTotal

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <button
          onClick={() => router.push('/admin/gas')}
          className="flex items-center gap-1.5 text-xs text-text-muted hover:text-text-secondary transition-colors"
        >
          <ArrowLeft size={14} /> Back to Gas
        </button>
        <Button size="sm" variant="secondary" disabled={refreshing} onClick={() => void load(true)}>
          <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> {refreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>

      {/* Wallet card */}
      <div className="bg-surface border border-border rounded-xl p-5">
        <div className="flex items-center gap-2.5 mb-3">
          <EntityLogo type="chain" slug={chain} size="lg" />
          <div>
            <h1 className="text-base font-bold text-text-primary">{chainDisplayName(chain)} Hot Wallet</h1>
            <p className="text-xs text-text-muted">Live on-chain balances</p>
          </div>
        </div>
        {/* TON addresses are stored raw (0:hex64); display + copy the user-friendly
            UQ… form that wallets/exchanges actually accept for sends. */}
        {(() => {
          const displayAddr = chain === 'TON' && data.friendlyAddress ? data.friendlyAddress : data.address
          return (
            <div className="rounded-lg border border-border bg-surface-alt px-3 py-2"><AddressText value={displayAddr} label="wallet address" /></div>
          )
        })()}
      </div>

      {/* Balance summary — quick cover: gas (native) + tokens + total in USD */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-surface border border-border rounded-xl p-3 sm:p-4">
          <p className="text-xs text-text-muted">Gas (native)</p>
          <p className="text-base font-bold text-text-primary mt-1">{data.nativeUsd !== null ? fmtUsd(data.nativeUsd) : '—'}</p>
          <p className="text-[11px] text-text-muted mt-0.5">{fmtBalance(data.nativeBalance)} {data.nativeSymbol}</p>
        </div>
        <div className="bg-surface border border-border rounded-xl p-3 sm:p-4">
          <p className="text-xs text-text-muted">Tokens</p>
          <p className="text-base font-bold text-text-primary mt-1">{tokenUsdTotal > 0 ? fmtUsd(tokenUsdTotal) : '—'}</p>
          <p className="text-[11px] text-text-muted mt-0.5">{data.tokens.length} configured</p>
        </div>
        <div className="bg-surface border border-border rounded-xl p-3 sm:p-4">
          <p className="text-xs text-text-muted">Total</p>
          <p className="text-base font-bold text-text-primary mt-1">{totalUsd > 0 ? fmtUsd(totalUsd) : '—'}</p>
          <p className="text-[11px] text-text-muted mt-0.5">native + tokens</p>
        </div>
      </div>

      {/* Native balance */}
      <div className="bg-surface border border-border rounded-xl p-5">
        <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-text-primary">Native balance <Hint title="Native balance">Used to pay network fees for deliveries and refunds on this chain.</Hint></p>
        <div className="flex items-center gap-2.5">
          <EntityLogo type="chain" slug={chain} size="md" />
          <div>
            <p className="text-lg font-bold text-text-primary">
              {fmtBalance(data.nativeBalance)} <span className="text-sm font-medium text-text-muted">{data.nativeSymbol}</span>
            </p>
            {data.nativeUsd !== null && <p className="text-xs text-text-muted">{fmtUsd(data.nativeUsd)}</p>}
          </div>
        </div>
      </div>

      {/* Token balances */}
      <div className="bg-surface border border-border rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-border flex items-center justify-between">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">Configured tokens <Hint title="Configured tokens">Balances are read live from the chain, external top-ups included, and also appear in Wallet Activity. A token that is not set up for this chain is not tracked: if one is sent here, record it with a manual ledger entry.</Hint></p>
          {tokenUsdTotal > 0 && <span className="text-xs text-text-muted">Total {fmtUsd(tokenUsdTotal)}</span>}
        </div>
        {data.tokens.length === 0 ? (
          <div className="px-5 py-8 text-center text-sm text-text-muted">
            No non-native tokens are configured for this chain. Add USDT/USDC under this chain in
            {' '}<button onClick={() => router.push('/admin/gas/chains')} className="text-primary underline">Gas Chains</button>.
          </div>
        ) : (
          <div className="overflow-x-auto">
          <table className="rec w-full text-sm">
            <thead className="bg-surface-alt border-b border-border">
              <tr>
                <th className="text-left px-5 py-2.5 font-medium text-text-muted">Token</th>
                <th className="text-right px-5 py-2.5 font-medium text-text-muted">Balance</th>
                <th className="text-right px-5 py-2.5 font-medium text-text-muted">USD</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.tokens.map((t) => (
                <tr key={t.symbol + (t.contractAddress ?? '')}>
                  <td className="r-5 r-bare px-5 py-3">
                    <div className="flex items-center gap-2.5">
                      <TokenChainLogo tokenSymbol={t.symbol} chain={chain} size="sm" />
                      <div className="min-w-0">
                        <p className="font-medium text-text-primary">{t.symbol}</p>
                        {t.name && <p className="text-[11px] text-text-muted truncate max-w-[220px]">{t.name}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="r-4 px-5 py-3 text-right">
                    {t.error
                      ? <span title={t.error} className="inline-flex max-w-full items-center gap-1 lg:flex-col lg:items-end lg:gap-0.5">
                          <Badge variant="danger" size="sm">Read failed</Badge>
                          <Hint kind="issue" title="Could not read this balance" className="lg:hidden">{t.error}</Hint><span className="hidden max-w-[280px] truncate text-right text-[10px] text-danger/80 lg:block">{t.error}</span>
                        </span>
                      : <span className="font-semibold text-text-primary">{fmtBalance(t.balance)} {t.symbol}</span>}
                  </td>
                  <td className="r-3 px-5 py-3 text-right text-text-muted">{t.usd !== null ? fmtUsd(t.usd) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  )
}
