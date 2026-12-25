'use client'
import { useState } from 'react'
import Link from 'next/link'
import { gasApi } from '@/lib/api'
import type { GasRecentPurchase } from '@/lib/api'
import { ErrorState } from '@/components/ui/ErrorState'
import { Badge } from '@/components/ui/Badge'
import { ClipboardList, Fuel, Gift, Search, X } from 'lucide-react'
import { useGasCtx } from './GasContext'
import { ChainLogo, ChainSkeleton, CAT_LABELS } from './GasPrimitives'
import { CustomGasRequest } from './CustomGasRequest'
import { TickerBanner } from '@/components/shared/TickerBanner'
import { gasTickerItem } from '@/components/shared/tickerItems'
import { usePolling } from '@/hooks/usePolling'

const quickLink = 'flex-1 sm:flex-none inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors'

export function GasChainGrid({ signedIn, referralEnabled }: { signedIn: boolean; referralEnabled: boolean }) {
  const {
    chains, chainsLoading, chainsError,
    setChainsError, setChainsLoading, setChains,
    selectedChain, handleSelectChain,
  } = useGasCtx()

  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const visibleChains = q ? chains.filter((c) => c.name.toLowerCase().includes(q) || c.symbol.toLowerCase().includes(q)) : chains
  const [recentPurchases, setRecentPurchases] = useState<GasRecentPurchase[]>([])
  const fetchRecentPurchases = async () => {
    try {
      setRecentPurchases(await gasApi.getRecentPurchases())
    } catch { /* social-proof ticker is non-critical — suppress */ }
  }
  // usePolling also runs once on mount, so no separate first fetch.
  usePolling(fetchRecentPurchases, 60_000, true)

  return (
    <div>
      {/* Same page header as the USDT and CTM markets: title and search on the left,
          actions beside it on desktop and in one row under it on phones. */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-text-primary">Choose a blockchain</h1>
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              aria-label="Search blockchains"
              aria-expanded={searchOpen}
              className={`w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg border transition-colors ${
                searchOpen || q ? 'border-primary text-primary bg-primary/5' : 'border-border text-text-muted hover:text-text-primary'
              }`}
            >
              <Search size={16} />
            </button>
          </div>
          <p className="text-text-muted text-sm">See the gas fee and order gas on that network</p>
        </div>
        {signedIn && (
          <div className="flex gap-2">
            <Link href="/gas/orders" className={`${quickLink} border-primary/30 text-primary hover:bg-primary/5`}>
              <ClipboardList size={16} aria-hidden />My orders
            </Link>
            {referralEnabled && (
              <Link href="/referral" className={`${quickLink} border-border text-text-secondary hover:bg-surface-alt`}>
                <Gift size={16} aria-hidden />Refer and earn
              </Link>
            )}
          </div>
        )}
      </div>

      {(searchOpen || q) && (
        <div className="relative mb-4">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted pointer-events-none" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search blockchain by name or symbol…"
            className="w-full border border-border rounded-lg pl-9 pr-9 py-2.5 text-sm bg-surface text-text-primary focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary"
          />
          {query && (
            <button
              type="button"
              onClick={() => { setQuery(''); setSearchOpen(false) }}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary"
            >
              <X size={15} />
            </button>
          )}
        </div>
      )}

      {/* Recent purchases ticker */}
      <TickerBanner
        label="Recent purchases"
        items={recentPurchases.map((p) => ({ key: p.id, node: gasTickerItem(p) }))}
      />

      {chainsLoading && <ChainSkeleton />}
      {chainsError && (
        <ErrorState
          title={chainsError}
          onRetry={() => {
            setChainsError('')
            setChainsLoading(true)
            gasApi.getChains()
              .then(({ chains: c }) => setChains(c))
              .catch((e: Error) => setChainsError(e.message))
              .finally(() => setChainsLoading(false))
          }}
        />
      )}

      {!chainsLoading && !chainsError && chains.length === 0 && (
        <div className="text-center py-16 px-4">
          <div className="flex justify-center mb-4">
            <div className="w-16 h-16 rounded-xl bg-amber-500/10 flex items-center justify-center">
              <Fuel size={32} className="text-amber-500" />
            </div>
          </div>
          <h3 className="text-lg font-semibold text-text-primary mb-2">Gas top-ups are paused</h3>
          <p className="text-sm text-text-muted max-w-sm mx-auto">
            No blockchain networks are currently active. Check back soon — we&apos;re working on expanding coverage.
          </p>
        </div>
      )}

      {!chainsLoading && !chainsError && chains.length > 0 && visibleChains.length === 0 && (
        <p className="text-center text-sm text-text-muted py-10">No blockchain matches &ldquo;{query.trim()}&rdquo;.</p>
      )}

      {!chainsLoading && !chainsError && visibleChains.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {visibleChains.map(chain => {
            const inactive = !chain.isActive || !chain.orderable
            const category = CAT_LABELS[chain.category] ?? chain.category
            return (
              <button
                key={chain.id}
                onClick={() => handleSelectChain(chain)}
                disabled={inactive}
                className={`flex h-full min-h-[136px] flex-col items-center justify-center gap-2 rounded-xl border p-4 text-center transition-colors duration-150 ${
                  inactive
                    ? 'opacity-50 cursor-not-allowed border-border bg-surface'
                    : selectedChain?.id === chain.id
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'border-border bg-surface hover:border-border-strong hover:bg-surface-alt/60'
                }`}
              >
                <ChainLogo chain={chain} />
                <div className="min-w-0 w-full">
                  <p className="truncate text-sm font-semibold text-text-primary">{chain.name}</p>
                  <p className="truncate text-xs text-text-muted">
                    {chain.symbol}
                    {category && !chain.name.toLowerCase().includes(category.split(" ")[0].toLowerCase()) && <> · on {category}</>}
                  </p>
                </div>
                {chain.badge?.color === 'green'
                  ? <Badge variant="success" size="sm">{chain.badge.label}</Badge>
                  : chain.badge?.color === 'yellow'
                  ? <Badge variant="warning" size="sm">{chain.badge.label}</Badge>
                  : chain.badge
                  ? <Badge variant="default" size="sm">{chain.badge.label}</Badge>
                  : chain.isAvailable
                  ? <Badge variant="success" size="sm">Active</Badge>
                  : <Badge variant="default" size="sm">Setup</Badge>
                }
              </button>
            )
          })}
        </div>
      )}

      <CustomGasRequest />
    </div>
  )
}
