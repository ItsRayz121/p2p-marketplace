'use client'
import { useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ChevronDown } from 'lucide-react'

export interface ListingActivityTrade {
  ref: string
  amount: string
  price: string
  fiatAmount: string
  createdAt: string
  buyer: string
  seller: string
  status: string
  /** Set only for the listing's owner, who can open the trade. */
  href?: string
}

interface Props {
  symbol: string
  isOwner: boolean
  pendingBids: number
  /** e.g. "PKR 10–12"; shown only while bids are waiting. */
  bidRange?: string | null
  activeTrades: number
  completedTrades: number
  lastTradePrice: string | null
  trades: ListingActivityTrade[]
  hasMoreTrades: boolean
  onShowMoreTrades: () => Promise<void>
  bidCount: number
  bidList: ReactNode
}

const DONE_STATUSES = ['completed', 'crypto_released']

function tradeStatus(status: string): { label: string; cls: string } {
  if (DONE_STATUSES.includes(status)) return { label: 'completed', cls: 'bg-green-500/15 text-green-700 dark:text-green-300' }
  // Never say more than "under review": the outcome of a dispute stays private.
  if (status === 'disputed') return { label: 'under review', cls: 'bg-surface-alt text-text-secondary' }
  if (status === 'cancelled') return { label: 'cancelled', cls: 'bg-surface-alt text-text-secondary' }
  return { label: status.replace(/_/g, ' '), cls: 'bg-blue-500/15 text-blue-700 dark:text-blue-300' }
}

/**
 * Collapsible activity card shared by the USDT and CTM listing pages. Opens on trades,
 * because an empty bid list says nothing about a listing that has been trading. The one
 * exception is an owner with bids waiting: those need an answer, so they come first.
 */
export function ListingActivityCard({
  symbol, isOwner, pendingBids, bidRange, activeTrades, completedTrades, lastTradePrice,
  trades, hasMoreTrades, onShowMoreTrades, bidCount, bidList,
}: Props) {
  const [open, setOpen] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  // Chosen once, so answering the last bid doesn't switch the tab under the owner.
  const [tab, setTab] = useState<'trades' | 'bids'>(() => (
    (isOwner && pendingBids > 0) || (trades.length === 0 && bidCount > 0) ? 'bids' : 'trades'
  ))

  const showTabs = isOwner || bidCount > 0
  const activeTab = showTabs ? tab : 'trades'
  const tradeCount = isOwner ? activeTrades + completedTrades : Math.max(completedTrades, trades.length)

  const stats = [
    { label: 'Completed', value: completedTrades.toLocaleString() },
    { label: 'Active Trades', value: activeTrades.toLocaleString() },
    ...(lastTradePrice ? [{ label: 'Last Trade Price', value: `PKR ${Number(lastTradePrice).toLocaleString()}` }] : []),
    ...(pendingBids > 0 ? [{ label: 'Pending Bids', value: pendingBids.toLocaleString() }] : []),
    ...(pendingBids > 0 && bidRange ? [{ label: 'Bid Price Range', value: bidRange }] : []),
  ]

  const showMore = async () => {
    setLoadingMore(true)
    try { await onShowMoreTrades() } finally { setLoadingMore(false) }
  }

  return (
    <div className="bg-surface shadow-card border border-border rounded-xl p-5">
      <h2 className="font-semibold text-text-primary">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full flex items-center justify-between text-left">
          Listing Activity
          <ChevronDown aria-hidden className={`w-4 h-4 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
        </button>
      </h2>

      {open && (
        <div className="mt-3">
          <div className="flex flex-wrap justify-around gap-x-6 gap-y-4 text-center">
            {stats.map((s) => (
              <div key={s.label}>
                <p className="text-lg font-bold text-text-primary">{s.value}</p>
                <p className="text-xs text-text-muted">{s.label}</p>
              </div>
            ))}
          </div>

          <div className="border-t border-border mt-4 pt-4">
            {showTabs && (
              <div className="flex gap-1 border border-border rounded-xl p-1 w-fit mb-4">
                {(['trades', 'bids'] as const).map((t) => (
                  <button key={t} type="button" onClick={() => setTab(t)} aria-pressed={activeTab === t}
                    className={`px-5 py-1.5 rounded-lg text-sm font-semibold transition-colors ${activeTab === t ? 'bg-surface-alt text-primary shadow-sm' : 'text-text-muted hover:text-text-primary'}`}>
                    {t === 'trades' ? `Trades (${tradeCount})` : `Bids (${bidCount})`}
                  </button>
                ))}
              </div>
            )}

            {activeTab === 'bids' && (bidCount > 0 ? bidList : <p className="text-sm text-text-muted text-center py-6">No bids yet.</p>)}

            {activeTab === 'trades' && (trades.length === 0
              ? <p className="text-sm text-text-muted text-center py-6">No trades yet.</p>
              : (
                <>
                  <div className="space-y-3">
                    {trades.map((t) => {
                      const status = tradeStatus(t.status)
                      return (
                        <div key={t.ref} className="flex items-start justify-between gap-3 rounded-xl px-4 py-3 border border-border">
                          <div className="min-w-0">
                            <p className="font-semibold text-text-primary">
                              {Number(t.amount).toLocaleString()} {symbol} · PKR {Number(t.fiatAmount).toLocaleString()}
                            </p>
                            <p className="text-xs text-text-muted mt-0.5 break-words">
                              {t.buyer} → {t.seller} · PKR {Number(t.price).toLocaleString()}/{symbol}
                            </p>
                            <p className="text-[11px] text-text-muted mt-0.5">{new Date(t.createdAt).toLocaleString()}</p>
                          </div>
                          <div className="text-right flex-shrink-0">
                            <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${status.cls}`}>{status.label}</span>
                            {t.href && (
                              <p className="text-xs mt-1">
                                <Link href={t.href} className="text-primary hover:underline">View →</Link>
                              </p>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  {hasMoreTrades && (
                    <button type="button" onClick={showMore} disabled={loadingMore}
                      className="mt-3 w-full min-h-11 rounded-xl border border-border text-sm font-semibold text-primary hover:bg-surface-alt disabled:opacity-60 transition-colors">
                      {loadingMore ? 'Loading…' : 'See more'}
                    </button>
                  )}
                </>
              ))}
          </div>
        </div>
      )}
    </div>
  )
}
