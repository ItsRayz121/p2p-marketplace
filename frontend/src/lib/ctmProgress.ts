import { ArrowUpRight, CheckCheck, CheckCircle2, FileText, Upload } from 'lucide-react'
import type { ProgressStep } from '@/components/trade/TradeProgressTracker'

// What the CTM progress strip shows. The trade itself still runs on six statuses
// (lib/ctmSettlementFlow.ts); the strip draws the last confirmation and the
// completion it triggers as one milestone, so it has five.

const STATUS_STEPS = ['awaiting_payment', 'payment_uploaded', 'payment_confirmed', 'seller_transferring', 'proof_submitted', 'completed']
const LAST = 4

/** Seller sends the tokens first, the buyer pays once they arrived. */
const TAKER_FIRST_STEPS: ProgressStep[] = [
  { key: 'started',         label: 'Trade Started',   Icon: FileText },
  { key: 'tokens_sent',     label: 'Tokens Sent',     Icon: ArrowUpRight, actor: 'Seller' },
  { key: 'tokens_received', label: 'Tokens Received', Icon: CheckCheck,   actor: 'Buyer' },
  { key: 'payment_sent',    label: 'Payment Sent',    Icon: Upload,       actor: 'Buyer' },
  { key: 'complete',        label: 'Trade Complete',  Icon: CheckCircle2, actor: 'Seller' },
]

/** Buyer pays first, so the last word is the buyer confirming the tokens. */
const CLASSIC_STEPS: ProgressStep[] = [
  { key: 'started',           label: 'Trade Started',     Icon: FileText },
  { key: 'payment_sent',      label: 'Payment Sent',      Icon: Upload,       actor: 'Buyer' },
  { key: 'payment_confirmed', label: 'Payment Confirmed', Icon: CheckCheck,   actor: 'Seller' },
  { key: 'tokens_sent',       label: 'Tokens Sent',       Icon: ArrowUpRight, actor: 'Seller' },
  { key: 'complete',          label: 'Trade Complete',    Icon: CheckCircle2, actor: 'Buyer' },
]

/** `status` is the real rung (see ladderStatus), not the parked `disputed`. */
export function ctmProgress(takerFirst: boolean, status: string): { steps: ProgressStep[]; current: number; pending: boolean } {
  const rung = STATUS_STEPS.indexOf(status)
  return {
    steps: takerFirst ? TAKER_FIRST_STEPS : CLASSIC_STEPS,
    current: Math.min(rung, LAST),
    pending: rung === LAST,
  }
}
