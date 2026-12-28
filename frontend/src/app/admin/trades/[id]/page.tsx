'use client'
import { Section } from '@/components/ui/Section'
import { Hint } from '@/components/ui/Hint'
import { Fact, FactLine, Facts } from '@/components/ui/Facts'
import { AddressText } from '@/components/ui/AddressText'
import { UserChip } from '@/components/admin/UserChip'
import { useState, useEffect } from 'react'
import { useParams, useRouter } from 'next/navigation'
import Link from 'next/link'
import { adminApi } from '@/lib/api'
import { fmtDateTime, humanize } from '@/lib/fmt'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { goBackSafe } from '@/lib/nav'
import { ArrowLeft, Copy, ExternalLink } from 'lucide-react'

const STATUS_LABELS: Record<string, string> = {
  payment_pending:   'Awaiting Payment',
  payment_uploaded:  'Proof Uploaded',
  payment_confirmed: 'Payment Confirmed',
  crypto_sent:       'Crypto Sent',
  crypto_released:   'Completed',
  released:          'Completed',
  completed:         'Completed',
  disputed:          'Disputed',
  cancelled:         'Cancelled',
  expired:           'Expired',
}

const statusVariant = (s: string): 'success' | 'danger' | 'warning' | 'default' => {
  if (s === 'crypto_released' || s === 'released' || s === 'completed') return 'success'
  if (s === 'disputed') return 'danger'
  if (s === 'cancelled' || s === 'expired') return 'warning'
  return 'default'
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      onClick={() => { void navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500) }}
      className="ml-2 text-xs text-text-muted hover:text-primary transition-colors"
    >
      {copied ? '✓' : <Copy size={13} />}
    </button>
  )
}

/** A plain card with a small heading, for parts that are always open. */
function Card({ title, children }: { title: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-3 shadow-card sm:p-4">
      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-text-primary">{title}</h2>
      {children}
    </section>
  )
}

type Person = { id: string; username: string | null; avatarUrl: string | null }
type Msg = { id: string; senderId: string; message: string; createdAt: string }

function Messages({ list, people }: { list: Msg[]; people: Record<string, Person> }) {
  return (
    <ul className="max-h-72 divide-y divide-border overflow-y-auto px-3 sm:px-5">
      {list.map((m) => (
        <li key={m.id} className="py-2 text-sm">
          <div className="flex items-center justify-between gap-2 text-xs text-text-muted">
            <UserChip id={m.senderId} name={people[m.senderId]?.username} avatarUrl={people[m.senderId]?.avatarUrl} />
            <span className="shrink-0">{fmtDateTime(m.createdAt)}</span>
          </div>
          <p className="mt-0.5 text-text-secondary [overflow-wrap:anywhere]">{m.message}</p>
        </li>
      ))}
    </ul>
  )
}

const kycText = (u?: { kycStatus?: string; kycLevel?: string }) =>
  u?.kycStatus === 'approved' ? `Level ${u.kycLevel === 'enhanced' ? 2 : 1}` : humanize(u?.kycStatus ?? 'none')

export default function TradeDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [trade, setTrade] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [fcOpen, setFcOpen] = useState(false)
  const [fcReason, setFcReason] = useState('')
  const [fcBusy, setFcBusy] = useState(false)
  const [fcErr, setFcErr] = useState<string | null>(null)

  function reload() {
    return adminApi.getTrade(id as string)
      .then((d) => { setTrade(d); setLoading(false) })
      .catch((e) => { setError(e instanceof Error ? e.message : 'Failed to load trade'); setLoading(false) })
  }

  async function handleForceComplete() {
    if (fcReason.trim().length < 5) { setFcErr('Enter a reason (min 5 characters).'); return }
    setFcBusy(true); setFcErr(null)
    try {
      await adminApi.adminForceCompleteTrade(id as string, fcReason.trim())
      setFcOpen(false); setFcReason('')
      await reload()
    } catch (e) {
      setFcErr(e instanceof Error ? e.message : 'Force-complete failed')
    } finally {
      setFcBusy(false)
    }
  }

  useEffect(() => {
    if (!id) return
    adminApi.getTrade(id as string)
      .then((d) => { setTrade(d); setLoading(false) })
      .catch((e) => { setError(e instanceof Error ? e.message : 'Failed to load trade'); setLoading(false) })
  }, [id])

  if (loading) return <LoadingState message="Loading trade details…" />
  if (error || !trade) return <ErrorState title={error ?? 'Trade not found'} onRetry={() => goBackSafe(router, '/admin/trades')} />

  const buyer = trade.buyer
  const seller = trade.seller

  const people: Record<string, Person> = trade.people ?? {}
  const cancelledBy = trade.cancelledBy ? people[trade.cancelledBy]?.username ?? (trade.cancelledBy === buyer?.id ? buyer.username : trade.cancelledBy === seller?.id ? seller.username : humanize(trade.cancelledBy)) : null
    const events = [
      { label: 'Trade created', time: trade.createdAt },
      { label: 'Payment proof uploaded', time: trade.paymentUploadedAt },
      { label: 'Payment confirmed', time: trade.paymentConfirmedAt },
      trade.dispute ? { label: 'Dispute opened', time: trade.dispute.createdAt } : null,
      trade.cancelledAt ? { label: `Cancelled${cancelledBy ? ` by ${cancelledBy}` : ''}`, time: trade.cancelledAt } : null,
      ['crypto_released', 'released', 'completed'].includes(trade.status) ? { label: 'Completed', time: trade.updatedAt } : null,
      trade.expiresAt && ['expired'].includes(trade.status) ? { label: 'Expired', time: trade.expiresAt } : null,
    ].filter((e): e is { label: string; time: string } => !!e && !!e.time)
      .sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime())
  // Verification results are stored as raw data; list the plain values only.
  const checks = Object.entries((trade.txVerificationDetails ?? {}) as Record<string, unknown>)
    .filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v) && v !== '')

  return (
    <div className="max-w-4xl space-y-3">
      <div className="flex items-start gap-2">
        <button aria-label="Back to trades" onClick={() => goBackSafe(router, '/admin/trades')} className="mt-1 text-text-muted hover:text-text-primary transition-colors">
          <ArrowLeft size={18} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <h1 className="truncate text-lg font-bold text-text-primary">{trade.orderRef ?? 'Trade'}</h1>
            <Badge variant={statusVariant(trade.status)} size="sm" className="shrink-0 whitespace-nowrap">{STATUS_LABELS[trade.status] ?? humanize(trade.status)}</Badge>
          </div>
          <p className="flex items-center font-mono text-[11px] text-text-muted">{trade.id}<CopyButton text={trade.id} /></p>
        </div>
      </div>

      {trade.cancelReason && (
        <p className="flex min-w-0 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-secondary">
          <span className="min-w-0 truncate"><span className="font-medium text-text-primary">Cancelled:</span> {/^[a-z_]+$/.test(trade.cancelReason) ? humanize(trade.cancelReason) : trade.cancelReason}</span>
          <Hint kind="info" title="Why it was cancelled">
            <p>{/^[a-z_]+$/.test(trade.cancelReason) ? humanize(trade.cancelReason) : trade.cancelReason}</p>
            {trade.cancelledBy && <p>By: {cancelledBy}</p>}
            {trade.cancelledAt && <p>{fmtDateTime(trade.cancelledAt)}</p>}
          </Hint>
        </p>
      )}

      <Card title="Trade">
        <Facts className="sm:grid-cols-4">
          <Fact label="Amount">{Number(trade.amount).toLocaleString(undefined, { maximumFractionDigits: 6 })} {trade.coin}</Fact>
          <Fact label="Value">PKR {Number(trade.fiatAmount).toLocaleString()}</Fact>
          <Fact label="Price">PKR {Number(trade.price).toLocaleString()}</Fact>
          <Fact label="Network">{trade.network}</Fact>
          <Fact label="Pays with" className="max-sm:col-span-2">{trade.paymentMethod ? (/^[a-z_]+$/.test(trade.paymentMethod) ? humanize(trade.paymentMethod) : trade.paymentMethod) : '—'}</Fact>
          {trade.proofRejectionCount > 0 && (
            <Fact label="Proof rejected"><span className="inline-flex items-center gap-1">{trade.proofRejectionCount}× <Hint kind="issue" title="Last reason">{trade.lastProofRejectReason ?? 'No reason was given.'}</Hint></span></Fact>
          )}
        </Facts>
        {trade.paymentProofUrl && (
          <a href={trade.paymentProofUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm text-primary hover:underline">
            Open payment proof <ExternalLink size={13} />
          </a>
        )}
      </Card>

      <Card title="People">
        <div className="grid grid-cols-2 gap-3">
          {[{ role: 'Buyer', u: buyer }, { role: 'Seller', u: seller }].map(({ role, u }) => (
            <div key={role} className="min-w-0">
              <p className="text-[11px] text-text-muted">{role}</p>
              <UserChip id={u?.id} name={u?.username} avatarUrl={u?.avatarUrl} className="text-sm" />
              <p className="text-xs text-text-muted">KYC: {kycText(u)}</p>
            </div>
          ))}
        </div>
        {trade.buyerDeliveryAddress && (
          <div className="mt-2 border-t border-border pt-2">
            <FactLine label={trade.buyerDeliveryMethod ? humanize(trade.buyerDeliveryMethod) : 'Deliver to'}><AddressText value={trade.buyerDeliveryAddress} label="delivery address" /></FactLine>
          </div>
        )}
      </Card>

      {(trade.sellerTxHash || trade.txVerificationStatus) && (
        <Card title="Token delivery">
          <div className="space-y-1.5">
            {trade.sellerTxHash && <FactLine label="Tx hash"><AddressText value={trade.sellerTxHash} label="transaction hash" /></FactLine>}
            {trade.txVerificationStatus && (
              <FactLine label="Check">
                {humanize(trade.txVerificationStatus)}
                {checks.length > 0 && (
                  <Hint kind="info" title="What the check found">
                    {checks.map(([k, v]) => <p key={k} className="[overflow-wrap:anywhere]">{humanize(k.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase())}: {typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)}</p>)}
                  </Hint>
                )}
              </FactLine>
            )}
          </div>
        </Card>
      )}

      <Card title="Timeline">
        <ol className="space-y-1 text-sm">
          {events.map((e, i) => (
            <li key={i} className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-text-primary">{e.label}</span>
              <span className="shrink-0 text-xs text-text-muted">{fmtDateTime(e.time)}</span>
            </li>
          ))}
        </ol>
      </Card>

      {trade.dispute && (
        <Card title={<>Dispute <Badge variant={trade.dispute.status === 'resolved' ? 'default' : 'danger'} size="sm">{humanize(trade.dispute.status)}</Badge></>}>
          <p className="flex items-center justify-between gap-2 text-sm text-text-secondary">
            <span className="min-w-0 truncate">{humanize(trade.dispute.reason)}</span>
            <Link href="/admin/disputes" className="shrink-0 text-primary hover:underline">Open disputes</Link>
          </p>
        </Card>
      )}
      {trade.dispute?.messages?.length > 0 && <Section title={`Dispute messages (${trade.dispute.messages.length})`}><Messages list={trade.dispute.messages} people={people} /></Section>}
      {trade.messages?.length > 0 && <Section title={`Chat (${trade.messages.length})`} defaultOpen><Messages list={trade.messages} people={people} /></Section>}

      {trade.ratings?.length > 0 && (
        <Section title={`Ratings (${trade.ratings.length})`}>
          <ul className="divide-y divide-border px-3 sm:px-5">
            {trade.ratings.map((r: { id: string; rating: number; comment?: string; ratedByUserId: string }) => (
              <li key={r.id} className="py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <UserChip id={r.ratedByUserId} name={people[r.ratedByUserId]?.username} avatarUrl={people[r.ratedByUserId]?.avatarUrl} className="text-xs" />
                  <span className="font-semibold text-text-primary">{r.rating}/5</span>
                </div>
                {r.comment && <p className="mt-0.5 text-text-secondary">{r.comment}</p>}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {trade.auditLogs?.length > 0 && (
        <Section title={`Admin actions (${trade.auditLogs.length})`}>
          <ul className="divide-y divide-border px-3 sm:px-5">
            {trade.auditLogs.map((a: { id: string; action: string; actorId: string; ipAddress?: string; createdAt: string }) => (
              <li key={a.id} className="py-2 text-xs">
                <p className="text-sm text-text-primary">{humanize(a.action.toLowerCase())}</p>
                <p className="flex items-center justify-between gap-2 text-text-muted"><UserChip id={a.actorId} name={people[a.actorId]?.username} plain /><span className="shrink-0">{fmtDateTime(a.createdAt)}</span></p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {/* Force-complete — only for a trade stuck at crypto_sent (seller delivered,
          buyer never confirmed). Same effect as the buyer's release / auto-complete. */}
      {trade.status === 'crypto_sent' && (
        <Card title={<>Force complete <Hint title="Force complete">The seller marked the crypto as sent but the buyer never confirmed. This settles the trade: stats, streaks, maker bond and messages. USDT trades are non-custodial, so no funds move. If the seller may not have delivered, resolve it as a dispute instead. Needs your 2FA code.</Hint></>}>
          {!fcOpen ? (
            <Button variant="danger" onClick={() => { setFcOpen(true); setFcErr(null) }}>Force Complete Trade</Button>
          ) : (
            <div className="space-y-2">
              <textarea
                value={fcReason}
                onChange={(e) => setFcReason(e.target.value)}
                placeholder="Reason (recorded in the audit log) — e.g. buyer confirmed receipt over support, seller is trusted…"
                rows={3}
                className="w-full border border-border rounded-xl p-2 text-sm bg-surface"
              />
              {fcErr && <p className="text-sm text-danger">{fcErr}</p>}
              <div className="flex gap-2">
                <Button variant="danger" onClick={handleForceComplete} disabled={fcBusy}>
                  {fcBusy ? 'Completing…' : 'Confirm — Complete Trade'}
                </Button>
                <Button variant="secondary" onClick={() => { setFcOpen(false); setFcReason(''); setFcErr(null) }} disabled={fcBusy}>Cancel</Button>
              </div>
            </div>
          )}
        </Card>
      )}

    </div>
  )
}
