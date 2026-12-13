'use client'
import { useState, useEffect, useCallback, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { referralApi, gasApi } from '@/lib/api'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Badge } from '@/components/ui/Badge'
import { CopyButton } from '@/components/ui/CopyButton'
import { ReferralLinks } from '@/components/referral/ReferralLinks'
import { ReferralEarnings, ReferralEarningsSummary } from '@/components/referral/ReferralEarnings'
import { AffiliateDashboard } from '@/components/referral/AffiliateDashboard'
import { CommunityGiveaways } from '@/components/referral/CommunityGiveaways'
import { SocialProfilesManager } from '@/components/referral/SocialProfilesManager'
import { ChevronDown, HelpCircle, Gift } from 'lucide-react'
import { Hint } from '@/components/ui/Hint'
import { PageHeader } from '@/components/ui/PageHeader'

// ─── Types ────────────────────────────────────────────────────────────────────

interface ReferralStats {
  referralCode: string
  totalReferrals: number
  totalEarned: string
  pendingEarnings: string
}

// ─── Page ────────────────────────────────────────────────────────────────────

function ReferralPageInner() {
  const params = useSearchParams()
  const [stats, setStats] = useState<ReferralStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showHowItWorks, setShowHowItWorks] = useState(false)
  const [showRewards, setShowRewards] = useState(false)

  const fetchData = useCallback(async () => {
    try {
      setStats(await referralApi.getStats())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load referral data')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchData() }, [fetchData])

  // First-touch attribution for an inbound ?ref= (e.g. a redirected /gas/referral link or a
  // custom link an existing user clicks). Best-effort + once; the backend ignores self/dupe.
  useEffect(() => {
    const ref = params.get('ref')
    if (!ref) return
    const seen = `ref_applied_${ref.toUpperCase()}`
    try { if (sessionStorage.getItem(seen)) return; sessionStorage.setItem(seen, '1') } catch { /* ignore */ }
    void gasApi.applyReferral(ref.trim()).catch(() => { /* invalid/self/already-bound — ignore */ })
  }, [params])

  if (loading) return <LoadingState message="Loading referral data..." />
  if (error || !stats) return <ErrorState title={error || 'Failed to load data'} onRetry={fetchData} />

  const shareUrl = `${typeof window !== 'undefined' ? window.location.origin : 'https://RupChain.pk'}/r/${stats.referralCode}`
  const whatsappMessage = encodeURIComponent(
    `Join RupChain — the P2P crypto marketplace! Use my referral code ${stats.referralCode} to sign up and earn bonuses. ${shareUrl}`
  )

  return (
    <div className="max-w-2xl mx-auto px-4 py-6 space-y-6">
      <PageHeader
        title="Referral Program"
        hint={<Hint title="Referral Program">Invite friends to RupChain and earn part of our fee on every gas top-up they make. It never costs them extra.</Hint>}
      />

      {/* At-a-glance earnings snapshot (4 stat boxes) + collapsible Withdraw — pinned to the top */}
      <ReferralEarningsSummary />

      {/* Referral Code Card */}
      <div className="bg-brand-navy rounded-2xl p-6 text-white">
        <p className="text-sm font-medium opacity-80 mb-1">Your Referral Code</p>
        <div className="flex min-w-0 items-center gap-3">
          <span className="min-w-0 break-all text-2xl font-black tracking-wider sm:text-3xl sm:tracking-widest">{stats.referralCode}</span>
          <CopyButton text={stats.referralCode} className="text-white/80 hover:text-white hover:bg-white/10" />
        </div>
        <div className="flex gap-2 mt-4">
          <a
            href={`https://wa.me/?text=${whatsappMessage}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 bg-white/20 hover:bg-white/30 text-white text-sm font-medium px-3 py-2 rounded-lg transition-colors"
          >
            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 24 24">
              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
            </svg>
            Share via WhatsApp
          </a>
        </div>
      </div>

      {/* Dual share links — Telegram (primary) + Website (fallback) */}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-text-primary">Share your link</h2>
        <ReferralLinks code={stats.referralCode} />
      </div>

      {/* Real-time dashboard: tier, link stats, every referral, live earnings feed */}
      <AffiliateDashboard />

      {/* Manage custom links, become an affiliate, withdraw */}
      <ReferralEarnings />

      {/* Community / influencer giveaways (affiliates + staff) */}
      <CommunityGiveaways />

      {/* Public social profiles — opt-in display on the trader's profile */}
      <SocialProfilesManager />

      {/* Referral rewards — the live 10% / 10% program explainer (collapsible, moved to the bottom) */}
      <section className="bg-surface border border-border rounded-xl overflow-hidden">
        <button
          onClick={() => setShowRewards((v) => !v)}
          className="w-full flex items-center justify-between px-5 py-4 hover:bg-surface-alt transition-colors"
          aria-expanded={showRewards}
        >
          <span className="flex items-center gap-2 text-base font-semibold text-text-primary">
            <Gift size={16} className="text-text-muted" />
            Referral rewards
            <Badge variant="success" size="sm">Active</Badge>
          </span>
          <ChevronDown size={18} className={`text-text-muted transition-transform ${showRewards ? 'rotate-180' : ''}`} />
        </button>
        {showRewards && (
          <div className="px-5 pb-5 pt-1 space-y-3 border-t border-border">
            <p className="text-sm text-text-muted">
              Earn <strong>10% of the platform gas fee</strong> from everyone you refer — paid into your USDT balance —
              and your friend gets <strong>10% off</strong> their gas fee automatically. Paid from our fee, never extra cost to anyone.
            </p>
            <div className="text-xs text-text-muted space-y-1 bg-surface-alt rounded-lg border border-border px-3 py-2">
              <p>• Share your code or link above — or create named custom links.</p>
              <p>• Earnings accrue automatically once your referrals&apos; gas orders are delivered.</p>
              <p>• Withdraw to your USDT balance after a short fraud-hold window.</p>
              <p>• Want a bigger cut? Apply to become an affiliate: start at 30% and climb to 60% as your referrals order more.</p>
            </div>
          </div>
        )}
      </section>

      {/* How it works */}
      <section className="bg-surface border border-border rounded-xl overflow-hidden">
        <button
          onClick={() => setShowHowItWorks((v) => !v)}
          className="w-full flex items-center justify-between px-5 py-4 hover:bg-surface-alt transition-colors"
          aria-expanded={showHowItWorks}
        >
          <span className="flex items-center gap-2 text-base font-semibold text-text-primary">
            <HelpCircle size={16} className="text-text-muted" />
            How It Works
          </span>
          <ChevronDown size={18} className={`text-text-muted transition-transform ${showHowItWorks ? 'rotate-180' : ''}`} />
        </button>
        {showHowItWorks && (
          <div className="px-5 pb-5 space-y-3 border-t border-border pt-4">
            {[
              { step: '1', text: 'Share your referral code or link with friends' },
              { step: '2', text: 'Friend signs up and tops up gas using your code' },
              { step: '3', text: 'You earn 10% of the gas fee in USDT; they get 10% off automatically' },
              { step: '4', text: 'Withdraw your earnings to your USDT balance any time after the hold window' },
            ].map((item) => (
              <div key={item.step} className="flex items-start gap-3">
                <div className="w-6 h-6 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                  {item.step}
                </div>
                <p className="text-sm text-text-primary">{item.text}</p>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

export default function ReferralPage() {
  return (
    <Suspense fallback={<LoadingState message="Loading referral data..." />}>
      <ReferralPageInner />
    </Suspense>
  )
}
