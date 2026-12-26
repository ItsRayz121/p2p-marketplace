'use client'
import { forwardRef } from 'react'
import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { Hint } from '@/components/ui/Hint'

export interface TradeDispute {
  id: string
  reason: string
  description?: string | null
  status: string
  resolution?: string | null
  resolutionType?: string | null
  winner?: string | null
  messages?: Array<{ id: string; senderId: string; message: string; createdAt: string }>
}

const REASON_LABEL: Record<string, string> = {
  // CTM
  proof_fake: 'fake payment proof',
  not_received: 'not received',
  amount_mismatch: 'wrong amount',
  // USDT
  payment_not_received: 'payment not received',
  crypto_not_sent: 'crypto not sent',
  fake_proof: 'fake payment proof',
}
const reasonLabel = (r: string) => REASON_LABEL[r] ?? r.replace(/_/g, ' ')

/** One short sentence for how a closed dispute ended. Older rows only carry `winner`. */
export function disputeOutcome(d: Pick<TradeDispute, 'resolutionType' | 'winner'>, viewer: 'buyer' | 'seller' | null): string {
  const winner = d.resolutionType === 'buyer_wins' ? 'buyer' : d.resolutionType === 'seller_wins' ? 'seller' : d.winner
  if (d.resolutionType === 'settled_by_parties') return 'Settled by both sides.'
  if (d.resolutionType === 'dismissed') return 'Closed with no fault on either side.'
  if (d.resolutionType === 'split') return 'Shared responsibility.'
  if (winner) return winner === viewer ? 'Decided in your favour.' : `Decided in favour of the ${winner}.`
  return 'Closed by our team.'
}

/**
 * The dispute line on a trade page, shared by the USDT and CTM rooms: a heading and
 * at most one short line under it. The details sit behind the "?".
 */
export const DisputeNotice = forwardRef<HTMLDivElement, {
  dispute: TradeDispute
  viewer: 'buyer' | 'seller' | null
  /** User ids of the buyer and the seller. */
  partyIds: string[]
  /** What is being traded, for the "how to finish" text. */
  asset: 'tokens' | 'crypto'
  /** The parties can still finish the trade themselves. */
  canSettle: boolean
  /** The trade ended on this ruling, so the sides still have to act on it. */
  endedByRuling?: boolean
  highlight?: boolean
}>(function DisputeNotice({ dispute, viewer, partyIds, asset, canSettle, endedByRuling = false, highlight = false }, ref) {
  const closed = dispute.status === 'resolved'
  const messages = dispute.messages ?? []
  const latest = messages[messages.length - 1]
  // An automatic note (a missed deadline) is stored under one of the two traders.
  const isTeam = (m: { senderId: string }) => !partyIds.includes(m.senderId)
  const outcome = dispute.resolutionType === 'settled_by_parties'
    ? 'Both sides delivered and confirmed after the dispute was opened, so the trade completed. No ruling was made and neither side is at fault.'
    : dispute.resolution
  const receipt = asset === 'tokens'
    ? (viewer === 'buyer' ? 'the seller sends the tokens and you confirm receipt' : 'the tokens are sent and the buyer confirms receipt')
    : (viewer === 'buyer' ? 'the seller sends the crypto and you confirm receipt' : 'the crypto is sent and the buyer confirms receipt')

  const line = closed
    ? disputeOutcome(dispute, viewer)
    : latest
    ? (isTeam(latest) ? `Our team: ${latest.message}` : latest.message)
    : canSettle
    ? 'You can still finish the trade below.'
    : 'Our team is reviewing it.'

  const Icon = closed ? CheckCircle2 : AlertTriangle
  return (
    <div
      ref={ref}
      className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm transition-shadow ${closed ? 'bg-surface border-border' : 'bg-danger/10 border-danger/30'} ${highlight ? 'ring-2 ring-primary/50 shadow-lg' : ''}`}
    >
      <Icon size={16} className={`mt-0.5 flex-shrink-0 ${closed ? 'text-success' : 'text-danger'}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className={`flex items-center gap-1.5 font-semibold ${closed ? 'text-text-primary' : 'text-danger'}`}>
          <span className="min-w-0 truncate">{closed ? 'Dispute closed' : `Dispute open: ${reasonLabel(dispute.reason)}`}</span>
          <Hint kind="help" label="About this dispute">
            <p><span className="font-medium text-text-primary">Reason:</span> {reasonLabel(dispute.reason)}</p>
            {dispute.description && <p className="break-words"><span className="font-medium text-text-primary">Reported:</span> {dispute.description}</p>}
            {closed && outcome && <p className="break-words"><span className="font-medium text-text-primary">Outcome:</span> {outcome}</p>}
            {endedByRuling && <p>RupChain doesn&apos;t move funds, so settle directly with the other side as decided.</p>}
            {messages.map((m) => (
              <p key={m.id} className="break-words">
                <span className="font-medium text-text-primary">{isTeam(m) ? 'Our team' : 'Update'}, {new Date(m.createdAt).toLocaleString()}:</span> {m.message}
              </p>
            ))}
            {!closed && (
              <>
                {canSettle && <p>If {receipt}, the trade completes and the dispute closes with no ruling against either side.</p>}
                <p>{canSettle ? 'Once our team takes the case over, the steps lock until there is a ruling.' : 'The steps are locked until there is a ruling.'} Reply in the chat with any evidence you have.</p>
              </>
            )}
          </Hint>
        </p>
        <p className="truncate text-text-secondary">{line}</p>
      </div>
    </div>
  )
})
