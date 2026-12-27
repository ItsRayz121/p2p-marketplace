import { AlertTriangle, ArrowUpRight, CheckCheck, CheckCircle2, Clock, Timer, Upload, XCircle } from 'lucide-react'
import type { Trade } from './api'
import { getTradeStatus, type StatusConfig } from './tradeStatus'

/** One line of the dashboard's "Recent Trades", whichever market it came from. */
export interface RecentTrade {
  key: string
  market: 'usdt' | 'ctm'
  href: string
  counterparty: string
  avatarUrl: string | null
  status: StatusConfig
  amount: number
  symbol: string
  createdAt: string
}

interface CtmTradeLite {
  id: string
  tradeRef: string
  status: string
  tokenAmount: string
  createdAt: string
  token: { symbol: string }
  buyer: CtmPerson
  seller: CtmPerson
}
interface CtmPerson { id: string; username: string | null; fullName?: string | null; avatarUrl?: string | null }

const CTM_STATUS: Record<string, StatusConfig> = {
  awaiting_payment:    { label: 'Awaiting Payment',  variant: 'warning', icon: Clock },
  payment_uploaded:    { label: 'Proof Uploaded',    variant: 'info',    icon: Upload },
  payment_confirmed:   { label: 'Payment Confirmed', variant: 'info',    icon: CheckCheck },
  seller_transferring: { label: 'Sending Tokens',    variant: 'info',    icon: ArrowUpRight },
  proof_submitted:     { label: 'Tokens Sent',       variant: 'info',    icon: ArrowUpRight },
  buyer_confirming:    { label: 'Buyer Confirming',  variant: 'info',    icon: Clock },
  completed:           { label: 'Completed',         variant: 'success', icon: CheckCircle2 },
  cancelled:           { label: 'Cancelled',         variant: 'default', icon: XCircle },
  disputed:            { label: 'Disputed',          variant: 'danger',  icon: AlertTriangle },
  dispute_resolved:    { label: 'Dispute Resolved',  variant: 'success', icon: CheckCircle2 },
  expired:             { label: 'Expired',           variant: 'danger',  icon: Timer },
}

function fromUsdt(t: Trade, userId: string | undefined): RecentTrade {
  const isBuyer = t.buyerId === userId
  const other = isBuyer ? t.seller : t.buyer
  return {
    key: `usdt-${t.id}`, market: 'usdt', href: `/trade/${t.id}`,
    counterparty: other?.fullName || other?.username || (isBuyer ? 'Seller' : 'Buyer'),
    avatarUrl: other?.avatarUrl ?? null,
    status: getTradeStatus(t.status), amount: parseFloat(t.amount), symbol: t.coin, createdAt: t.createdAt,
  }
}

function fromCtm(t: CtmTradeLite, userId: string | undefined): RecentTrade {
  const isBuyer = t.buyer.id === userId
  const other = isBuyer ? t.seller : t.buyer
  return {
    key: `ctm-${t.id}`, market: 'ctm', href: `/ctm/trade/${t.tradeRef}`,
    counterparty: other.fullName || other.username || (isBuyer ? 'Seller' : 'Buyer'),
    avatarUrl: other.avatarUrl ?? null,
    status: CTM_STATUS[t.status] ?? getTradeStatus(t.status), amount: parseFloat(t.tokenAmount), symbol: t.token.symbol, createdAt: t.createdAt,
  }
}

/**
 * The newest trades of both markets in one list. `null` means that market could not be loaded, so what
 * `previous` had for it stays on screen.
 */
export function mergeRecentTrades(
  usdt: Trade[] | null,
  ctm: unknown[] | null,
  previous: RecentTrade[],
  userId: string | undefined,
  limit = 5,
): RecentTrade[] {
  return [
    ...(usdt ? usdt.map((t) => fromUsdt(t, userId)) : previous.filter((t) => t.market === 'usdt')),
    ...(ctm ? (ctm as CtmTradeLite[]).map((t) => fromCtm(t, userId)) : previous.filter((t) => t.market === 'ctm')),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).slice(0, limit)
}
