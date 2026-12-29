'use client'
import { AddressFlag } from '@/components/admin/AddressFlag'
import { cn } from '@/lib/utils'
import { UserChip } from '@/components/admin/UserChip'
import { Hint } from '@/components/ui/Hint'
import { Check, X } from 'lucide-react'
import { Fact, Facts } from '@/components/ui/Facts'
import { FullAddress, FullLine } from '@/components/ui/AddressText'
import { useState, useEffect, useCallback, type ReactNode } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { adminApi } from '@/lib/api'
import { fmtDateTime, humanize } from '@/lib/fmt'
import { LoadingState } from '@/components/ui/LoadingState'
import { ErrorState } from '@/components/ui/ErrorState'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { CopyButton } from '@/components/ui/CopyButton'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Modal } from '@/components/ui/Modal'
import { EntityLogo } from '@/components/ui/EntityLogo'
import { TokenChainLogo } from '@/components/ui/TokenChainLogo'
import { RejectProofModal, ManualDeliveryModal } from '@/components/admin/GasOrderActionModals'
import { GAS_STATUS_LABELS, gasStatusVariant, canManualDeliver, isPaidFailed } from '@/lib/gasOrderStatus'
import { PAYMENT_ORDERS_ROUTE } from '@/lib/adminRoutes'

// ─── Types ────────────────────────────────────────────────────────────────────

interface GasOrderDetail {
  id: string
  orderRef: string
  chain: string
  tier: string | null
  gasAmountNative: string
  priceAtOrder: string | null
  paymentAmount: string
  paymentCoin: string | null
  paymentNetwork: string | null
  paymentTxHash: string | null
  paymentSenderAddress: string | null
  pkrAmount: string | null
  pkrPaymentMethod: string | null
  exchangeName?: string | null
  exchangeAccountUid?: string | null
  exchangeUserUid?: string | null
  exchangeOrderId?: string | null
  paymentProofUrl: string | null
  paymentVerifiedAt: string | null
  verifiedAmount: string | null
  verifiedAsset: string | null
  verifiedConfirmations: number | null
  toAddress: string
  fromHotWallet: string | null
  deliveryTxHash: string | null
  deliveryConfirmed: boolean
  deliveryMode?: string | null
  deliveryNote?: string | null
  deliveredByAdminId?: string | null
  retryCount?: number
  gasTokenConfig?: { symbol: string; logoUrl: string | null } | null
  deliveredAt: string | null
  refundTxHash: string | null
  refundAmount: string | null
  suggestedRefundAddress: string | null
  suggestedRefundNetwork: string | null
  userId: string | null
  failureReason: string | null
  status: string
  expiresAt: string | null
  refundedAt: string | null
  createdAt: string
  user: { username: string; email: string } | null
  audit?: GasAuditEvent[]
  ethRetryPlan?: {
    marginBeforeNetworkCostUsd: number
    speedUpsDone: number
    speedUpsMax: number
    steps: { label: string; maxFeeGwei: number; maxCostUsd: number; marginUsd: number }[]
  } | null
}

const REFUND_RAILS = ['BEP20', 'ERC20', 'TRC20', 'APTOS'] as const

interface GasAuditEvent {
  ts: string
  source: string
  event: string
  paymentNetwork?: string
  txHash?: string
  detectedAmount?: number
  detectedAsset?: string
  fromAddress?: string
  toAddress?: string
  expectedAmount?: number
  expectedChain?: string
  matchPass?: string
  confirmations?: number
  reason?: string
  detail?: string
}

// ─── Chain metadata ───────────────────────────────────────────────────────────

interface ChainMeta { symbol: string; explorerTx: string; name: string }

const CHAIN_META: Record<string, ChainMeta> = {
  TRON:  { symbol: 'TRX',  explorerTx: 'https://tronscan.org/#/transaction', name: 'TRON (TRC20)' },
  BSC:   { symbol: 'BNB',  explorerTx: 'https://bscscan.com/tx',             name: 'BNB Smart Chain' },
  ETH:   { symbol: 'ETH',  explorerTx: 'https://etherscan.io/tx',            name: 'Ethereum' },
  SOL:   { symbol: 'SOL',  explorerTx: 'https://solscan.io/tx',              name: 'Solana' },
  MATIC: { symbol: 'POL',  explorerTx: 'https://polygonscan.com/tx',         name: 'Polygon' },
  ARB:   { symbol: 'ETH',  explorerTx: 'https://arbiscan.io/tx',             name: 'Arbitrum' },
  BASE:  { symbol: 'ETH',  explorerTx: 'https://basescan.org/tx',            name: 'Base' },
  OP:    { symbol: 'ETH',  explorerTx: 'https://optimistic.etherscan.io/tx', name: 'Optimism' },
  AVAX:  { symbol: 'AVAX', explorerTx: 'https://snowtrace.io/tx',            name: 'Avalanche C-Chain' },
  TON:   { symbol: 'TON',  explorerTx: 'https://tonscan.org/tx',             name: 'TON' },
  SUI:   { symbol: 'SUI',  explorerTx: 'https://suiexplorer.com/txblock',    name: 'SUI' },
  APT:   { symbol: 'APT',  explorerTx: 'https://explorer.aptoslabs.com/txn', name: 'Aptos' },
}

function chainMeta(chain: string): ChainMeta {
  return CHAIN_META[chain.toUpperCase()] ?? { symbol: chain, explorerTx: '#', name: chain }
}

function explorerTxUrl(chain: string, hash: string): string {
  const meta = chainMeta(chain)
  if (meta.explorerTx === '#') return '#'
  // Aptos payment tx hashes are synthetic (aptos:{version}:{idx}); link by version.
  const aptosVer = /^aptos:(\d+):/.exec(hash)
  if (aptosVer) return `${meta.explorerTx}/${aptosVer[1]}`
  // TRON uses /#/transaction/ path, all others use /tx/
  return `${meta.explorerTx}/${hash}`
}

// USDT payment + refund settle on the payment network's chain (BEP20→BSC, etc.),
// NOT the gas-delivery chain — so their explorer links must use that chain.
function paymentNetworkChain(network: string | null, fallback: string): string {
  switch ((network || '').toUpperCase()) {
    case 'TRC20': return 'TRON'
    case 'BEP20': return 'BSC'
    case 'ERC20': return 'ETH'
    case 'APTOS': return 'APT'
    default:      return fallback
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// ─── Sub-components ───────────────────────────────────────────────────────────

const TONES = {
  blue: 'bg-blue-500/10 border-blue-500/30',
  amber: 'bg-amber-500/10 border-amber-500/30',
  red: 'bg-red-500/10 border-red-500/30',
  green: 'bg-green-500/10 border-green-500/30',
  purple: 'bg-purple-500/10 border-purple-500/30',
} as const

/** What the order needs from the admin: a title, one short line, and equal-width buttons. */
function ActionCard({ tone, title, hint, note, children }: {
  tone: keyof typeof TONES
  title: string
  /** The full explanation, behind the "?". */
  hint?: ReactNode
  /** One short line that must stay visible. */
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <div className={cn('mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-3 py-2.5 sm:px-4', TONES[tone])}>
      <div className="min-w-0 basis-full sm:flex-1 sm:basis-0 [overflow-wrap:anywhere]">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">{title}{hint && <Hint title={title}>{hint}</Hint>}</p>
        {note && <p className="text-xs text-text-secondary">{note}</p>}
      </div>
      <div className="grid w-full auto-cols-fr grid-flow-col gap-2 sm:flex sm:w-auto [&>button]:whitespace-nowrap max-sm:[&>button]:px-1.5">{children}</div>
    </div>
  )
}

const CANCEL_REASONS = ['Payment not received in time', 'Customer asked to cancel', 'Wrong amount or network', 'Duplicate order', 'Suspected fraud']

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-1 mt-4 first:mt-0">
      {children}
    </h2>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

/** "28 Dec, 18:47": short enough for four in a row on a phone. */
function fmtShort(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
}

type StepState = 'done' | 'active' | 'failed' | 'todo'

const STEP_DOT: Record<StepState, string> = {
  done: 'bg-success text-white',
  active: 'bg-warning text-white',
  failed: 'bg-danger text-white',
  todo: 'border border-border bg-surface-alt text-text-muted',
}
const STEP_TEXT: Record<StepState, string> = { done: 'text-success', active: 'text-warning', failed: 'text-danger', todo: 'text-text-muted' }

function Step({ n, state, title, status, last = false, children }: { n: number; state: StepState; title: string; status: string; last?: boolean; children?: ReactNode }) {
  return (
    <li className="relative flex gap-2.5 pb-3 last:pb-0">
      {!last && <span aria-hidden className={cn('absolute bottom-0 left-[9px] top-5 w-0.5', state === 'done' ? 'bg-success/40' : 'bg-border')} />}
      <span aria-hidden className={cn('relative grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold', STEP_DOT[state])}>
        {state === 'done' ? <Check className="h-3 w-3" strokeWidth={3} /> : state === 'failed' ? <X className="h-3 w-3" strokeWidth={3} /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center justify-between gap-2 text-sm leading-5">
          <span className="truncate font-semibold text-text-primary">{title}</span>
          <span className={cn('shrink-0 whitespace-nowrap text-xs font-medium', STEP_TEXT[state])}>{status}</span>
        </p>
        {children && <div className="mt-1 space-y-1">{children}</div>}
      </div>
    </li>
  )
}

/** The life of an order in order: money in, gas out, gas confirmed (and the refund, when there is one). */
function OrderSteps({ order, chainName, gasAssetSymbol, isExchangeOrder }: { order: GasOrderDetail; chainName: string; gasAssetSymbol: string; isExchangeOrder: boolean }) {
  const payChain = paymentNetworkChain(order.paymentNetwork, order.chain)
  const refunded = !!order.refundTxHash || order.status === 'refunded'
  const sent = !!order.deliveryTxHash
  const waitingProof = order.status === 'payment_uploaded'
  const paid = sent || refunded || isPaidFailed(order) || (!waitingProof && (!!order.paymentVerifiedAt || ['payment_verified', 'payment_detected', 'sending', 'delivered', 'refund_pending', 'awaiting_refund'].includes(order.status)))
  const closed = ['expired', 'cancelled', 'failed'].includes(order.status)
  const sending = order.status === 'sending'
  const refunding = order.status === 'refund_pending' && !refunded

  const payState: StepState = paid ? 'done' : closed ? 'failed' : 'active'
  const sendState: StepState = sent ? 'done' : !paid ? 'todo' : closed || refunding || refunded ? 'failed' : 'active'
  const confirmState: StepState = !sent ? 'todo' : order.deliveryConfirmed ? 'done' : 'active'
  const amount = Number(parseFloat(order.gasAmountNative).toFixed(6))

  return (
    <ol>
      <Step n={1} state={payState} title="Payment received" status={paid ? `Confirmed${order.paymentVerifiedAt ? ` · ${fmtShort(order.paymentVerifiedAt)}` : ''}` : waitingProof ? 'Waiting for your check' : closed ? 'Not received' : 'Waiting'}>
        {(order.paymentSenderAddress || (paid && !isExchangeOrder && order.paymentCoin !== 'PKR')) && <FullLine label="From" value={order.paymentSenderAddress} name="payer address" />}
        {order.paymentTxHash && <FullLine label="Payment transaction" value={order.paymentTxHash} href={explorerTxUrl(payChain, order.paymentTxHash)} />}
        {order.exchangeOrderId && <FullLine label="ID" value={order.exchangeOrderId} name="transfer ID" />}
        {order.paymentProofUrl && <a href={order.paymentProofUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">View screenshot</a>}
      </Step>
      <Step n={2} state={sendState} title={`Gas sent · ${amount} ${gasAssetSymbol}`} status={sent ? 'Sent' : sending ? 'Sending' : refunded || refunding || order.status === 'expired' || order.status === 'cancelled' ? 'Not sent' : sendState === 'failed' ? 'Failed' : sendState === 'active' ? 'Pending' : 'Not started'}>
        {order.deliveryMode === 'manual'
          ? <p className="text-xs text-text-muted">Sent by hand from an outside wallet</p>
          : order.fromHotWallet && <FullLine label="From" value={order.fromHotWallet} name="hot wallet address" />}
        <div className="flex min-w-0 items-center gap-1">
          <div className="min-w-0 flex-1"><FullLine label="To" value={order.toAddress} name="customer address" /></div>
          <AddressFlag address={order.toAddress} />
        </div>
        {order.deliveryTxHash && <FullLine label="Gas transaction" value={order.deliveryTxHash} href={explorerTxUrl(order.chain, order.deliveryTxHash)} />}
        {order.deliveryNote && <p className="text-xs text-text-secondary [overflow-wrap:anywhere]">{order.deliveryNote}</p>}
      </Step>
      <Step n={3} last={!refunded && !refunding} state={confirmState} title={`Confirmed on ${chainName}`} status={confirmState === 'done' ? 'Confirmed' : confirmState === 'active' ? 'Waiting for final check' : 'Not started'} />
      {refunding && <Step n={4} last state="active" title="Refund" status="In progress" />}
      {refunded && (
        <Step n={4} last state="done" title={`Refunded${Number(order.refundAmount) > 0 ? ` · ${Number(order.refundAmount).toFixed(2)} USDT` : ''}`} status={fmtShort(order.refundedAt)}>
          {order.refundTxHash && <FullLine label="Refund transaction" value={order.refundTxHash} href={explorerTxUrl(payChain, order.refundTxHash)} />}
        </Step>
      )}
    </ol>
  )
}

/** One log entry: what happened and when, the facts as label and value, the full hash on its own line. */
function AuditRow({ event: a, order, gasAssetSymbol }: { event: GasAuditEvent; order: GasOrderDetail; gasAssetSymbol: string }) {
  const good = /matched|delivered|delivery_queued/.test(a.event)
  const bad = /failed|parked|unattributed|rejected/.test(a.event)
  const isDelivery = /deliver/.test(a.event)
  const released = a.event === 'delivered'
  const facts: [string, ReactNode][] = []
  if (a.expectedChain) facts.push(['Chain', chainMeta(a.expectedChain).name])
  if (released) facts.push(['Gas released', `${Number(parseFloat(order.gasAmountNative).toFixed(6))} ${gasAssetSymbol}`])
  if (a.paymentNetwork) facts.push(['Network', a.paymentNetwork])
  if (a.detectedAmount != null) facts.push(['Received', `${a.detectedAmount} ${a.detectedAsset ?? ''}`])
  if (a.expectedAmount != null) facts.push(['Expected', a.expectedAmount])
  if (a.confirmations != null) facts.push(['Confirmations', a.confirmations])
  if (a.matchPass) facts.push(['Matched by', humanize(a.matchPass)])
  facts.push(['By', humanize(a.source)])
  return (
    <li className="px-2.5 py-2 text-xs">
      <p className="flex items-center gap-2">
        <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', good ? 'bg-success' : bad ? 'bg-danger' : 'bg-border-strong')} />
        <span className="min-w-0 truncate font-semibold text-text-primary">{humanize(a.event)}</span>
        {/* The step list above already says where the gas went; the wording for it is in the hint. */}
        {a.detail && isDelivery && !bad && !released && <Hint kind="info" title={humanize(a.event)}>{a.detail}</Hint>}
        <span className="ml-auto shrink-0 whitespace-nowrap text-text-muted">{fmtDateTime(a.ts)}</span>
      </p>
      <Facts cols={3} className="mt-1 !gap-y-1 !text-xs sm:grid-cols-6">
        {facts.map(([label, value]) => <Fact key={label} label={label}>{value}</Fact>)}
      </Facts>
      {a.txHash && <div className="mt-1"><FullAddress value={a.txHash} href={explorerTxUrl(isDelivery && !a.paymentNetwork ? order.chain : paymentNetworkChain(a.paymentNetwork ?? order.paymentNetwork, order.chain), a.txHash)} label="transaction" className="text-text-secondary" /></div>}
      {a.reason && <p className="mt-0.5 text-danger [overflow-wrap:anywhere]">{a.reason}</p>}
      {a.detail && (!isDelivery || bad) && <p className="mt-0.5 text-text-muted [overflow-wrap:anywhere]">{a.detail}</p>}
    </li>
  )
}

export default function GasOrderDetailPage() {
  const params = useParams()
  const orderRef = params.orderRef as string

  const [order, setOrder] = useState<GasOrderDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [retryOpen, setRetryOpen] = useState(false)
  const [refundOpen, setRefundOpen] = useState(false)
  const [refundMode, setRefundMode] = useState<'auto' | 'manual'>('auto')
  const [refundManualAddr, setRefundManualAddr] = useState('')
  const [refundManualNet, setRefundManualNet] = useState<string>('')
  const [refundSubmitting, setRefundSubmitting] = useState(false)
  const [requestingAddr, setRequestingAddr] = useState(false)
  const [approvePkrOpen, setApprovePkrOpen] = useState(false)
  const [rejectPkrOpen, setRejectPkrOpen] = useState(false)
  const [manualDeliveryOpen, setManualDeliveryOpen] = useState(false)
  const [markPaymentOpen, setMarkPaymentOpen] = useState(false)
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelOther, setCancelOther] = useState(false)
  const [markPaymentTxHash, setMarkPaymentTxHash] = useState('')
  const [cancelReason, setCancelReason] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const [actionSuccess, setActionSuccess] = useState<string | null>(null)

  const fetchOrder = useCallback(async () => {
    try {
      const data = await adminApi.getGasOrder(orderRef)
      setOrder(data as GasOrderDetail)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load order')
    } finally {
      setLoading(false)
    }
  }, [orderRef])

  useEffect(() => { fetchOrder() }, [fetchOrder])

  async function handleApprovePkr() {
    if (!order) return
    setActionError(null)
    try {
      await adminApi.approvePkrOrder(order.id)
      setApprovePkrOpen(false)
      setActionSuccess('PKR payment approved — gas delivery queued.')
      await fetchOrder()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Approval failed')
      setApprovePkrOpen(false)
    }
  }

  async function handleRejectPkr(reason: string) {
    if (!order) return
    setActionError(null)
    try {
      await adminApi.rejectGasOrder(order.id, reason)
      setRejectPkrOpen(false)
      setActionSuccess('Payment rejected — the order was closed and the customer notified. No gas was sent.')
      await fetchOrder()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Rejection failed')
      setRejectPkrOpen(false)
      await fetchOrder()
    }
  }

  async function handleManualDelivery(data: { txHash: string; note?: string }) {
    if (!order) return
    setActionError(null)
    try {
      await adminApi.manualDeliverGasOrder(order.id, data)
      setManualDeliveryOpen(false)
      setActionSuccess('Manual delivery recorded — the order is marked delivered.')
      await fetchOrder()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Manual delivery failed')
      setManualDeliveryOpen(false)
      // The backend may have moved the order (double-click, worker claim) — show its real state.
      await fetchOrder()
    }
  }

  async function handleVerify() {
    if (!order) return
    setActionError(null)
    try {
      const r = await adminApi.verifyGasDelivery(order.id)
      setActionSuccess(r.adopted ? 'The delivery had landed on-chain — the order is being finalized as delivered.' : `On-chain status of the delivery tx: ${r.state}.`)
      await fetchOrder()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Verify failed')
    }
  }

  async function handleSpeedUp() {
    if (!order) return
    setActionError(null)
    try {
      const r = await adminApi.speedUpGasDelivery(order.id)
      setActionSuccess(r?.message ?? 'Speed-up sent.')
      await fetchOrder()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Speed up failed')
    }
  }

  async function handleCancelStuck() {
    if (!order) return
    setActionError(null)
    try {
      const r = await adminApi.cancelStuckGasTx(order.id)
      setActionSuccess(r?.message ?? 'Cancel transaction sent.')
      await fetchOrder()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Cancel failed')
    }
  }

  async function handleRetry() {
    if (!order) return
    setActionError(null)
    try {
      await adminApi.retryGasOrder(order.id)
      setRetryOpen(false)
      await fetchOrder()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Retry failed')
      setRetryOpen(false)
    }
  }

  async function handleRefund() {
    if (!order) return
    setActionError(null)
    setRefundSubmitting(true)
    try {
      const opts = refundMode === 'manual'
        ? { mode: 'manual' as const, toAddress: refundManualAddr.trim(), toNetwork: (refundManualNet || order.paymentNetwork || '').toUpperCase() }
        : { mode: 'auto' as const }
      const res = await adminApi.refundGasOrder(order.id, opts)
      setRefundOpen(false)
      setRefundManualAddr('')
      setRefundManualNet('')
      setRefundMode('auto')
      setActionSuccess(res?.message ?? 'Refund queued.')
      await fetchOrder()
    } catch (err) {
      // Keep the modal open on error so the admin can correct the address.
      setActionError(err instanceof Error ? err.message : 'Refund failed')
    } finally {
      setRefundSubmitting(false)
    }
  }

  // Ask the user (in the support chat) to supply a USDT refund destination. Needed
  // for PKR-paid orders where there's no on-chain payer to auto-resolve.
  async function handleRequestRefundAddr() {
    if (!order?.userId) return
    setActionError(null)
    setRequestingAddr(true)
    try {
      await adminApi.requestRefundAddress(order.userId, order.orderRef)
      setActionSuccess('Sent — the user will get a refund-address form in their chat and a notification.')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not send request')
    } finally {
      setRequestingAddr(false)
    }
  }

  // When opening the refund modal, if the user already supplied an address in chat,
  // default to manual mode and pre-fill it.
  useEffect(() => {
    if (refundOpen && order?.suggestedRefundAddress) {
      setRefundMode('manual')
      setRefundManualAddr(order.suggestedRefundAddress)
      setRefundManualNet((order.suggestedRefundNetwork || '').toUpperCase())
    }
  }, [refundOpen, order?.suggestedRefundAddress, order?.suggestedRefundNetwork])

  async function handleMarkPayment() {
    if (!order) return
    setActionError(null)
    try {
      await adminApi.markGasPaymentReceived(order.id, markPaymentTxHash.trim() || undefined)
      setMarkPaymentOpen(false)
      setMarkPaymentTxHash('')
      setActionSuccess('Payment marked as received — gas delivery queued.')
      await fetchOrder()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Action failed')
      setMarkPaymentOpen(false)
    }
  }

  async function handleCancel() {
    if (!order) return
    setActionError(null)
    try {
      await adminApi.cancelGasOrder(order.id, cancelReason.trim() || undefined)
      setCancelOpen(false)
      setCancelReason('')
      setActionSuccess('Order cancelled.')
      await fetchOrder()
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Cancel failed')
      setCancelOpen(false)
    }
  }

  if (loading) return <LoadingState message="Loading order..." />
  if (error || !order) return (
    <ErrorState
      title={error ?? 'Order not found'}
      onRetry={fetchOrder}
    />
  )

  const meta = chainMeta(order.chain)
  const nativeSymbol = meta.symbol
  const chainName = meta.name

  // A 'failed' order only offers Retry / Refund / Manual Delivery when payment was accepted
  // (a rejected or cancelled proof is never retryable or refundable).
  const isFailed = isPaidFailed(order)
  const showManualDelivery = canManualDeliver(order)
  const gasAssetSymbol = order.gasTokenConfig?.symbol ?? nativeSymbol
  const isRefundPending = order.status === 'refund_pending'
  // Delivery failed; system still retrying within the user-facing refund window.
  const isAwaitingRefund = order.status === 'awaiting_refund'
  // Paid order paused before delivery — typically an empty hot wallet
  // (INSUFFICIENT_HOT_WALLET_BALANCE). Surface refill/retry/refund controls.
  const isStuckDetected = order.status === 'payment_detected'
  const isInsufficientBalance = isStuckDetected && /insufficient|gas coins|not enough|lamports/i.test(order.failureReason ?? '')
  const isExchangeOrder = order.paymentNetwork === 'EXCHANGE'
  // Manual-review orders: PKR proofs and exchange internal transfers.
  const isPkrProof = order.status === 'payment_uploaded' && (order.paymentCoin === 'PKR' || isExchangeOrder)
  const isPaymentVerified = order.status === 'payment_verified'
  // USDT payment_uploaded = user submitted tx hash but deposit address wasn't configured for auto-verify
  const isUsdtProofPending = order.status === 'payment_uploaded' && order.paymentCoin !== 'PKR' && !isExchangeOrder
  const isAwaitingPayment = order.status === 'payment_pending' || order.status === 'expired' || isUsdtProofPending
  const isOrderExpired = order.status === 'expired' || (order.expiresAt ? new Date(order.expiresAt) < new Date() : false)

  return (
    <div className="max-w-6xl mx-auto">
      {/* Back link */}
      <Link
        href={PAYMENT_ORDERS_ROUTE}
        className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text-primary mb-3"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back to Payment Orders
      </Link>

      {/* Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="flex items-center gap-1 whitespace-nowrap font-mono text-[13px] font-bold text-text-primary sm:text-xl">{order.orderRef}<CopyButton text={order.orderRef} size="sm" label="Copy order number" /></h1>
        </div>
        <Badge variant={gasStatusVariant(order.status)} size="md">
          {GAS_STATUS_LABELS[order.status] ?? order.status}
        </Badge>
      </div>

      {actionSuccess && (
        <div className="mb-4 p-3 rounded-lg bg-success/10 text-success text-sm [overflow-wrap:anywhere]">{actionSuccess}</div>
      )}
      {actionError && (
        <div className="mb-4 p-3 rounded-lg bg-danger/10 text-danger text-sm [overflow-wrap:anywhere]">{actionError}</div>
      )}

      {/* PKR or exchange proof waiting for review */}
      {isPkrProof && (
        <ActionCard
          tone={isOrderExpired ? 'red' : 'amber'}
          title={isExchangeOrder ? 'Exchange transfer submitted' : 'PKR payment proof submitted'}
          note={isOrderExpired ? 'Order expired: reject it to close it.' : isExchangeOrder ? `From UID ${order.exchangeUserUid ?? 'unknown'} on ${order.exchangeName ?? 'the exchange'}` : 'Check the screenshot before approving.'}
          hint={isOrderExpired
            ? 'Approving would deliver gas for an expired order. Reject it so the customer can create a new one.'
            : isExchangeOrder
              ? `Find the transfer from this UID in your ${order.exchangeName ?? 'exchange'} history and check the amount against the screenshot, then approve or reject.`
              : 'Open the screenshot below and check that the money reached your account, then approve or reject.'}
        >
          <Button variant="primary" size="sm" onClick={() => setApprovePkrOpen(true)} disabled={isOrderExpired}>Approve</Button>
          <Button variant="danger" size="sm" onClick={() => setRejectPkrOpen(true)}>Reject</Button>
        </ActionCard>
      )}

      {/* Payment verified by the poller, waiting for release */}
      {isPaymentVerified && (
        <ActionCard
          tone="green"
          title="Payment verified, ready to release"
          note={<>
            {order.verifiedAmount && order.verifiedAsset && <>{parseFloat(order.verifiedAmount).toFixed(4)} {order.verifiedAsset} confirmed</>}
            {order.verifiedConfirmations != null && <> · {order.verifiedConfirmations} blocks</>}
          </>}
          hint="The payment was found and checked on the blockchain automatically. Release gas to queue the delivery."
        >
          <Button variant="primary" size="sm" onClick={() => setMarkPaymentOpen(true)}>Release gas</Button>
          <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>Cancel order</Button>
        </ActionCard>
      )}

      {/* Waiting for payment, expired, or a submitted USDT transaction */}
      {isAwaitingPayment && (
        <ActionCard
          tone={isUsdtProofPending ? 'purple' : isOrderExpired ? 'amber' : 'blue'}
          title={isUsdtProofPending ? 'Transaction submitted' : isOrderExpired ? 'Order expired' : 'Waiting for payment'}
          note={isUsdtProofPending ? `Check that ${order.paymentAmount} ${order.paymentCoin} arrived on ${order.paymentNetwork} first.` : undefined}
          hint={isUsdtProofPending
            ? 'The customer sent a transaction hash that could not be checked automatically. A hash alone does not prove payment: look at the receiving wallet before you release gas.'
            : isOrderExpired
              ? 'If the customer paid before it expired, mark the payment as received and the gas is still delivered. Check the receiving account first.'
              : 'Check the receiving account before you mark the payment as received. Gas is released straight after.'}
        >
          <Button variant="primary" size="sm" onClick={() => setMarkPaymentOpen(true)}>
            {isUsdtProofPending ? 'Confirm and release' : 'Mark payment received'}
          </Button>
          <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>
            {isUsdtProofPending ? 'Reject' : 'Cancel order'}
          </Button>
        </ActionCard>
      )}

      {/* Paid, but the delivery has not gone out (for example an empty hot wallet) */}
      {isStuckDetected && (
        <ActionCard
          tone="amber"
          title={isInsufficientBalance ? 'Delivery paused: hot wallet is low' : 'Paid, delivery not completed'}
          note={`${parseFloat(order.gasAmountNative).toFixed(6)} ${gasAssetSymbol} still to send`}
          hint={<>
            <p>{isInsufficientBalance
              ? `The ${chainName} hot wallet does not hold enough to send this gas. Refill it and retry, or refund the customer.`
              : 'The payment is confirmed but the gas has not been delivered. Retry the delivery, or refund the customer.'}</p>
            <p>If nothing is done, the order is refunded automatically when it expires.</p>
          </>}
        >
          <Button variant="primary" size="sm" onClick={() => setRetryOpen(true)}>Retry</Button>
          <Button variant="secondary" size="sm" onClick={() => setManualDeliveryOpen(true)}>Deliver manually</Button>
          <Button variant="danger" size="sm" onClick={() => setRefundOpen(true)}>Refund</Button>
        </ActionCard>
      )}

      {/* Actions — failed or stuck-refund order */}
      {/* (request-refund-address button lives in the block below) */}
      {(isFailed || isRefundPending || isAwaitingRefund) && (
        <div className="mb-6">
          {isAwaitingRefund && (
            <p className="text-sm text-amber-600 dark:text-amber-400 font-medium mb-2">
              Delivery failed — the system is still retrying and the user can request a refund once the window elapses. You can force a refund now, or retry delivery.
            </p>
          )}
          {isFailed && order.ethRetryPlan && (
            <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200">
              <p className="font-semibold mb-1">Ethereum stuck delivery — margin if it still pays its full max fee</p>
              <p className="mb-1">Platform margin before network cost: <b>${order.ethRetryPlan.marginBeforeNetworkCostUsd.toFixed(3)}</b> · speed-ups used {order.ethRetryPlan.speedUpsDone}/{order.ethRetryPlan.speedUpsMax}</p>
              <ul className="space-y-0.5">
                {order.ethRetryPlan.steps.map((st) => (
                  <li key={st.label}>{st.label}: max fee {st.maxFeeGwei.toFixed(2)} gwei → network cost up to ${st.maxCostUsd.toFixed(3)} → margin <b className={st.marginUsd < 0 ? 'text-red-600' : ''}>${st.marginUsd.toFixed(3)}</b></li>
                ))}
              </ul>
              <p className="mt-1 opacity-80">The real fee is usually lower than the max. If the margin is not worth it, use Cancel stuck tx and deliver manually.</p>
            </div>
          )}
          <div className="flex gap-3 flex-wrap">
            {isFailed && (order.failureReason ?? '').includes('delivery_unconfirmed') && (
              <>
                <Button variant="secondary" size="sm" onClick={handleVerify}>Verify on-chain</Button>
                {order.chain === 'ETH' && (order.ethRetryPlan?.speedUpsDone ?? 0) < (order.ethRetryPlan?.speedUpsMax ?? 2) && (
                  <Button variant="primary" size="sm" onClick={() => { if (window.confirm('Re-send this same payout with +11% fee? It replaces the stuck transaction (same nonce), so the customer can only be paid once and no cancel fee is spent.')) void handleSpeedUp() }}>Speed up (+11%)</Button>
                )}
                <Button variant="secondary" size="sm" onClick={() => { if (window.confirm('Send a cancel transaction (same nonce, higher fee) to unstick this delivery? After it is mined, Retry / Manual delivery / Refund unlock.')) void handleCancelStuck() }}>Cancel stuck tx</Button>
              </>
            )}
            {(isFailed || isAwaitingRefund) && (
              <Button variant="primary" size="sm" onClick={() => setRetryOpen(true)}>
                Retry Delivery
              </Button>
            )}
            {showManualDelivery && !isStuckDetected && (
              <Button variant="secondary" size="sm" onClick={() => setManualDeliveryOpen(true)}>
                Manual Delivery
              </Button>
            )}
            <Button variant="danger" size="sm" onClick={() => setRefundOpen(true)}>
              {isRefundPending ? 'Send Refund Now' : 'Refund'}
            </Button>
            {order.userId && (
              <Button variant="secondary" size="sm" loading={requestingAddr} onClick={handleRequestRefundAddr}>
                Request refund address
              </Button>
            )}
          </div>
          {order.suggestedRefundAddress && (
            <p className="mt-2 text-xs text-success">
              User supplied a {order.suggestedRefundNetwork} address — it will pre-fill the manual refund.
            </p>
          )}
          {!order.userId && (
            <p className="mt-2 text-xs text-text-muted">Guest order — no linked account to message. Refund to the on-chain payer or a manually obtained address.</p>
          )}
        </div>
      )}

      {/* Order details */}
      <div className="rounded-xl border border-border bg-card p-3 sm:p-4">
        <div className="grid gap-x-8 gap-y-3 lg:grid-cols-2">
          <section className="min-w-0 space-y-2">
            <SectionHeading>Order</SectionHeading>
            <Facts>
              <Fact label="Chain">{chainName}</Fact>
              <Fact label="Gas">{Number(parseFloat(order.gasAmountNative).toFixed(6))} {gasAssetSymbol}</Fact>
              <Fact label="Price at order">{order.priceAtOrder ? `$${Number(parseFloat(order.priceAtOrder).toFixed(4))}` : '—'}</Fact>
              <Fact label="Method">
                <span className="inline-flex items-center gap-1.5">
                  {order.paymentCoin && order.paymentCoin !== 'PKR'
                    ? <TokenChainLogo tokenSymbol={order.paymentCoin} chain={paymentNetworkChain(order.paymentNetwork, order.chain)} size="sm" />
                    : <EntityLogo type="payment_method" slug={order.pkrPaymentMethod ?? 'PKR'} size="sm" />}
                  {order.paymentCoin === 'PKR' ? humanize(order.pkrPaymentMethod ?? 'PKR') : order.paymentCoin ?? 'USDT'}
                </span>
              </Fact>
              <Fact label="Paid">
                {order.paymentCoin === 'PKR'
                  ? `PKR ${order.pkrAmount ? Math.round(parseFloat(order.pkrAmount)).toLocaleString() : '—'}`
                  : `${parseFloat(order.paymentAmount).toFixed(2)} ${order.paymentCoin ?? 'USDT'}`}
              </Fact>
              <Fact label="Network">{isExchangeOrder ? order.exchangeName ?? 'Exchange' : order.paymentNetwork ?? '—'}</Fact>
              {order.paymentCoin === 'PKR' && <Fact label="Worth">{parseFloat(order.paymentAmount).toFixed(2)} USDT</Fact>}
              {order.verifiedAmount && order.verifiedAsset && <Fact label="Verified"><span className="text-success">{Number(parseFloat(order.verifiedAmount).toFixed(4))} {order.verifiedAsset}</span></Fact>}
              {order.verifiedConfirmations != null && <Fact label="Confirmations">{order.verifiedConfirmations}</Fact>}
              {Number(order.refundAmount) > 0 && <Fact label="Refunded">{Number(order.refundAmount).toFixed(2)} USDT</Fact>}
              {isExchangeOrder && <>
                <Fact label="Customer UID">{order.exchangeUserUid ?? '—'}</Fact>
                <Fact label="Our UID">{order.exchangeAccountUid ?? '—'}</Fact>
              </>}
            </Facts>
          </section>

          <section className="min-w-0">
            <SectionHeading>Payment and delivery</SectionHeading>
            <OrderSteps order={order} chainName={chainName} gasAssetSymbol={gasAssetSymbol} isExchangeOrder={isExchangeOrder} />
          </section>

          <section className="min-w-0 space-y-2 lg:col-span-2">
            <SectionHeading>Customer and times</SectionHeading>
            {/* One line of labels, one line of values. */}
            <Facts cols={4} className="gap-x-2 [&_dd]:whitespace-nowrap [&_dd]:text-[10px] sm:[&_dd]:text-xs">
              <Fact label="Customer">{order.user ? <UserChip id={order.userId} name={order.user.username} className="gap-1 text-xs" plain /> : 'Guest'}</Fact>
              <Fact label="Created">{fmtShort(order.createdAt)}</Fact>
              <Fact label="Expires">{fmtShort(order.expiresAt)}</Fact>
              {order.refundedAt
                ? <Fact label="Refunded">{fmtShort(order.refundedAt)}</Fact>
                : <Fact label="Delivered">{fmtShort(order.deliveredAt)}</Fact>}
            </Facts>
          </section>
        </div>

        {order.failureReason && (
          <p className="mt-3 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger [overflow-wrap:anywhere]"><b>Failed:</b> {order.failureReason}</p>
        )}

        {order.audit && order.audit.length > 0 && (
          <>
            <SectionHeading>Payment and delivery log</SectionHeading>
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
              {order.audit.map((a, i) => <AuditRow key={i} event={a} order={order} gasAssetSymbol={gasAssetSymbol} />)}
            </ul>
          </>
        )}
      </div>

      {/* Confirm modals */}
      <ConfirmModal
        isOpen={approvePkrOpen}
        onClose={() => setApprovePkrOpen(false)}
        onConfirm={handleApprovePkr}
        title={isExchangeOrder ? 'Approve Exchange Transfer' : 'Approve PKR Payment'}
        description={isExchangeOrder ? `Confirm ${parseFloat(order.paymentAmount).toFixed(2)} USDT arrived on ${order.exchangeName ?? 'the exchange'} from UID ${order.exchangeUserUid ?? ''} for order ${order.orderRef}. Gas delivery will be queued immediately.` : `Confirm you have received PKR ${order.pkrAmount ? parseFloat(order.pkrAmount).toFixed(0) : ''} for order ${order.orderRef}. Gas delivery will be queued immediately.`}
        confirmLabel="Approve & Release Gas"
        confirmVariant="primary"
      />
      <RejectProofModal
        isOpen={rejectPkrOpen}
        onClose={() => setRejectPkrOpen(false)}
        orderRef={order.orderRef}
        subject={isExchangeOrder ? 'exchange transfer' : 'PKR payment proof'}
        onConfirm={handleRejectPkr}
      />
      <ManualDeliveryModal
        isOpen={manualDeliveryOpen}
        onClose={() => setManualDeliveryOpen(false)}
        orderRef={order.orderRef}
        chainName={chainName}
        assetSymbol={gasAssetSymbol}
        amount={parseFloat(order.gasAmountNative).toFixed(6)}
        toAddress={order.toAddress}
        onConfirm={handleManualDelivery}
      />
      <ConfirmModal
        isOpen={retryOpen}
        onClose={() => setRetryOpen(false)}
        onConfirm={handleRetry}
        title="Retry Delivery"
        description={`Re-queue delivery for order ${order.orderRef}. This will attempt to send ${parseFloat(order.gasAmountNative).toFixed(6)} ${nativeSymbol} to ${order.toAddress}.`}
        confirmLabel="Retry"
        confirmVariant="primary"
      />
      {/* Refund modal — Automatic (to the detected payer) or Manual (admin address).
          Either way the refund settles on the payment network's chain. */}
      <Modal
        isOpen={refundOpen}
        onClose={() => { if (!refundSubmitting) { setRefundOpen(false); setRefundManualAddr(''); setRefundMode('auto') } }}
        title="Send USDT Refund"
        size="sm"
        footer={
          <div className="flex gap-3 justify-end">
            <Button variant="ghost" size="sm" disabled={refundSubmitting} onClick={() => { setRefundOpen(false); setRefundManualAddr(''); setRefundMode('auto') }}>Cancel</Button>
            <Button
              variant="danger"
              size="sm"
              disabled={refundSubmitting || (refundMode === 'manual' && !refundManualAddr.trim())}
              onClick={handleRefund}
            >
              {refundSubmitting ? 'Queuing…' : 'Send Refund'}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-text-muted">
            Refund <span className="font-medium text-text-primary">{parseFloat(order.paymentAmount).toFixed(2)} USDT</span> for order{' '}
            <span className="font-mono font-medium">{order.orderRef}</span>. Automatic refunds settle on the payment network{' '}
            <span className="font-medium text-text-primary">{order.paymentNetwork}</span>; a manual refund can target any USDT rail.
          </p>

          {/* Automatic */}
          <label className={`flex gap-3 p-3 rounded-lg border cursor-pointer ${refundMode === 'auto' ? 'border-primary bg-primary/5' : 'border-border'}`}>
            <input type="radio" name="refundMode" className="mt-0.5 accent-primary" checked={refundMode === 'auto'} onChange={() => setRefundMode('auto')} />
            <span className="flex-1">
              <span className="block text-sm font-medium text-text-primary">Automatic — refund the original payer</span>
              <span className="block text-xs text-text-muted mt-0.5">
                Sends back to the address the payment came from.{' '}
                {order.paymentSenderAddress
                  ? <>Detected sender: <span className="font-mono break-all">{order.paymentSenderAddress}</span></>
                  : 'The payer address is resolved from the payment tx when the refund runs.'}
              </span>
            </span>
          </label>

          {/* Manual */}
          <label className={`flex gap-3 p-3 rounded-lg border cursor-pointer ${refundMode === 'manual' ? 'border-primary bg-primary/5' : 'border-border'}`}>
            <input type="radio" name="refundMode" className="mt-0.5 accent-primary" checked={refundMode === 'manual'} onChange={() => setRefundMode('manual')} />
            <span className="flex-1">
              <span className="block text-sm font-medium text-text-primary">Manual — send to a specific address</span>
              <span className="block text-xs text-text-muted mt-0.5">Use when the payer asked for a different address, no on-chain sender is recorded, or the order was paid in PKR (pick the USDT rail below).</span>
              {refundMode === 'manual' && (
                <div className="mt-2 space-y-2">
                  {order.suggestedRefundAddress && (
                    <button
                      type="button"
                      onClick={() => { setRefundManualAddr(order.suggestedRefundAddress!); setRefundManualNet((order.suggestedRefundNetwork || '').toUpperCase()) }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg bg-success/10 border border-success/30 text-xs"
                    >
                      <span className="font-semibold text-success">User-supplied address ↓ tap to use</span>
                      <span className="block font-mono break-all text-text-primary mt-0.5">{order.suggestedRefundAddress}</span>
                      <span className="block text-text-muted">Network: {order.suggestedRefundNetwork ?? '—'}</span>
                    </button>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    {REFUND_RAILS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setRefundManualNet(r)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                          (refundManualNet || (order.paymentNetwork || '').toUpperCase()) === r
                            ? 'bg-primary text-white border-primary'
                            : 'bg-surface text-text-muted border-border hover:border-primary/40'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    placeholder={`Destination address on ${refundManualNet || order.paymentNetwork || 'the selected rail'}`}
                    value={refundManualAddr}
                    onChange={(e) => setRefundManualAddr(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm text-text-primary font-mono placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary"
                  />
                </div>
              )}
            </span>
          </label>
        </div>
      </Modal>

      {/* Mark Payment Received modal */}
      <Modal
        isOpen={markPaymentOpen}
        onClose={() => { setMarkPaymentOpen(false); setMarkPaymentTxHash('') }}
        title="Mark Payment Received"
        size="sm"
        footer={
          <div className="flex gap-3 justify-end">
            <Button variant="ghost" size="sm" onClick={() => { setMarkPaymentOpen(false); setMarkPaymentTxHash('') }}>Cancel</Button>
            <Button variant="primary" size="sm" onClick={handleMarkPayment}>Confirm &amp; Release Gas</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-text-muted">
            <strong className="text-text-primary">{order.paymentAmount} {order.paymentCoin} · {order.paymentNetwork}</strong>
            <span className="block font-mono text-xs mt-1">{order.orderRef}</span>
            <span className="block mt-2">Release {order.gasAmountNative} {nativeSymbol} to</span>
            <bdi dir="ltr" className="block break-all font-mono text-xs text-text-primary">{order.toAddress}</bdi>
          </p>
          <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
            Verify the recipient and settled amount in your account. Screenshots and hashes alone cannot prove payment.
          </p>
          <div>
            <label className="block text-xs font-medium text-text-muted mb-1">
              Transaction Hash <span className="text-text-muted font-normal">(optional)</span>
            </label>
            <input
              type="text"
              placeholder="0x... or TRON tx hash"
              value={markPaymentTxHash}
              onChange={e => setMarkPaymentTxHash(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm text-text-primary font-mono placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </div>
        </div>
      </Modal>

      {/* Cancel Order modal */}
      <Modal
        isOpen={cancelOpen}
        onClose={() => { setCancelOpen(false); setCancelReason(''); setCancelOther(false) }}
        title="Cancel Order"
        size="sm"
        footer={
          <div className="flex gap-3 justify-end">
            <Button variant="ghost" size="sm" onClick={() => { setCancelOpen(false); setCancelReason(''); setCancelOther(false) }}>Back</Button>
            <Button variant="danger" size="sm" onClick={handleCancel}>Cancel Order</Button>
          </div>
        }
      >
        <div className="space-y-2.5">
          <p className="flex items-center gap-1.5 text-sm font-medium text-text-primary">
            Why are you cancelling?
            <Hint title="Cancelling an order">{order.orderRef} is closed as cancelled and no gas is sent. The reason is kept in the order history.</Hint>
          </p>
          <div role="radiogroup" aria-label="Reason" className="grid gap-1.5 sm:grid-cols-2">
            {[...CANCEL_REASONS, 'Another reason'].map((r) => {
              const other = r === 'Another reason'
              const on = other ? cancelOther : !cancelOther && cancelReason === r
              return (
                <button key={r} type="button" role="radio" aria-checked={on} onClick={() => { setCancelOther(other); setCancelReason(other ? '' : r) }}
                  className={cn('rounded-lg border px-3 py-2 text-left text-sm transition-colors', on ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-text-primary hover:bg-surface-alt')}>
                  {r}
                </button>
              )
            })}
          </div>
          {cancelOther && (
            <input
              type="text"
              autoFocus
              aria-label="Your reason"
              placeholder="Write the reason"
              maxLength={300}
              value={cancelReason}
              onChange={e => setCancelReason(e.target.value)}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-primary"
            />
          )}
        </div>
      </Modal>
    </div>
  )
}
