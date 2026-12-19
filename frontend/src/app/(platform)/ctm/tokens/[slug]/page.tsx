'use client'
import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { ctmApi } from '@/lib/api'
import { Badge } from '@/components/ui/Badge'
import { Spinner } from '@/components/ui/Spinner'
import { ErrorState } from '@/components/ui/ErrorState'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { MarketInsightWidget } from '@/components/ctm/MarketInsightWidget'
import { CtmPriceChart } from '@/components/ctm/CtmPriceChart'
import { Hint } from '@/components/ui/Hint'
import { RISK_COLORS, settlementShort } from '@/lib/ctmToken'

interface CtmToken {
  id: string
  slug: string
  name: string
  symbol: string
  logoUrl?: string
  bannerUrl?: string
  description: string
  riskTier: string
  riskNotes?: string
  riskLabels: string[]
  settlementType: string
  network?: string
  officialWebsite?: string
  officialTwitter?: string
  officialTelegram?: string
  totalTrades: number
  totalVolumePkr: string
  lastTradedAt?: string
  _count?: { listings: number; requests: number }
}

export default function CtmTokenDetailPage() {
  const { slug } = useParams<{ slug: string }>()
  const [token, setToken] = useState<CtmToken | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!slug) return
    ctmApi.getToken(slug)
      .then((d) => setToken(d as CtmToken))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false))
  }, [slug])

  if (loading) return <div className="flex justify-center py-24"><Spinner /></div>
  if (error || !token) return <ErrorState title="Token not found" description={error ?? 'This token does not exist or has been removed.'} />

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-6">
      <Link href="/ctm/tokens" className="text-sm text-primary hover:underline">← Featured Tokens</Link>

      {/* Header */}
      <div className="bg-surface shadow-card border border-border rounded-xl p-6">
        <div className="flex items-start gap-4">
          <EntityLogo type="token" slug={token.symbol} size="2xl" logoUrl={token.logoUrl} className="w-16 h-16" />
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl font-bold text-text-primary">{token.name}</h1>
            <p className="text-text-muted">{token.symbol}</p>
            <div className="flex items-center gap-2 flex-wrap mt-2">
              <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${RISK_COLORS[token.riskTier] ?? 'bg-surface-alt text-text-secondary'}`}>
                {token.riskTier} risk
              </span>
              <Hint kind="info" title="Risk and settlement">
                <p>Risk is our team&apos;s rating of the token.</p>
                <p>Settlement is how the token is sent: manual transfer, blockchain transfer, or either (hybrid).</p>
              </Hint>
              <Badge variant="default" size="sm">{settlementShort(token.settlementType)}</Badge>
              {token.network && <Badge variant="default" size="sm">{token.network}</Badge>}
            </div>
          </div>
        </div>

        <p className="text-sm text-text-muted mt-4">{token.description}</p>

        {token.riskLabels.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-3">
            {token.riskLabels.map((label) => (
              <span key={label} className="bg-surface-alt text-text-secondary text-xs px-2 py-0.5 rounded-full">{label}</span>
            ))}
          </div>
        )}

        {token.riskNotes && (
          <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-3 mt-3 text-xs text-amber-800 dark:text-amber-300">
            <strong>Risk note:</strong> {token.riskNotes}
          </div>
        )}

        {/* Official links */}
        {(token.officialWebsite || token.officialTwitter || token.officialTelegram) && (
          <div className="flex gap-3 mt-4 flex-wrap">
            {token.officialWebsite && (
              <a href={token.officialWebsite} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">Website ↗</a>
            )}
            {token.officialTwitter && (
              <a href={token.officialTwitter} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">Twitter ↗</a>
            )}
            {token.officialTelegram && (
              <a href={token.officialTelegram} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">Telegram ↗</a>
            )}
          </div>
        )}
      </div>

      {/* Market insight — live price movement (1h + 12h change, avgs, sparkline) */}
      <MarketInsightWidget tokenId={token.id} tokenSymbol={token.symbol} side="sell" />

      {/* Stats: one compact strip instead of three tall tiles */}
      <div className="grid grid-cols-3 divide-x divide-border rounded-xl border border-border bg-surface">
        <div className="min-w-0 px-3 py-2.5 text-center">
          <p className="truncate text-base font-bold tabular-nums text-text-primary">{token.totalTrades.toLocaleString()}</p>
          <p className="text-[11px] text-text-muted">Trades</p>
        </div>
        <div className="min-w-0 px-3 py-2.5 text-center">
          <p className="truncate text-base font-bold tabular-nums text-text-primary" title={`PKR ${Number(token.totalVolumePkr).toLocaleString()}`}>
            {Number(token.totalVolumePkr).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 1 })}
          </p>
          <p className="text-[11px] text-text-muted">Volume (PKR)</p>
        </div>
        <Link href={`/ctm/listings?tokenId=${token.id}`} className="group min-w-0 rounded-r-xl px-3 py-2.5 text-center transition-colors hover:bg-primary/5">
          <p className="truncate text-base font-bold tabular-nums text-text-primary group-hover:text-primary">{token._count?.listings ?? 0}</p>
          <p className="text-[11px] text-text-muted group-hover:text-primary">Listings →</p>
        </Link>
      </div>

      {/* Actions */}
      <div className="flex gap-3 flex-wrap">
        <Link href={`/ctm/listings?tokenId=${token.id}&side=sell`}>
          <button className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/90 transition-colors">
            Browse Sell Listings
          </button>
        </Link>
        <Link href={`/ctm/listings?tokenId=${token.id}&side=buy`}>
          <button className="border border-primary text-primary px-4 py-2 rounded-lg text-sm font-medium hover:bg-primary/5 transition-colors">
            Browse Buy Listings
          </button>
        </Link>
      </div>

      {/* Price chart — candles/line from completed trades on this platform */}
      <CtmPriceChart tokenId={token.id} tokenSymbol={token.symbol} />
    </div>
  )
}
