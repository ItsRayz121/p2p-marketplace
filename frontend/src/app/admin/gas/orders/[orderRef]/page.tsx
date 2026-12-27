'use client'
import { useState, useEffect, useCallback } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import { adminApi } from '@/lib/api'
import { fmtDateTime } from '@/lib/fmt'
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

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[36%_minmax(0,1fr)] items-start gap-2 py-1.5 border-b border-border last:border-0">
      <span className="text-xs sm:text-sm text-text-muted font-medium">{label}</span>
      <span className="min-w-0 text-xs sm:text-sm text-text-primary [overflow-wrap:anywhere]">{children}</span>
    </div>
  )
}

function TxLink({ chain, hash }: { chain: string; hash: string }) {
  const url = explorerTxUrl(chain, hash)
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 font-mono text-xs">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary hover:underline truncate max-w-xs"
        title={hash}
      >
        {hash.slice(0, 12)}...{hash.slice(-8)}
      </a>
      <CopyButton text={hash} size="sm" />
    </span>
  )
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-xs font-semibold text-text-muted uppercase tracking-wider mb-1 mt-4 first:mt-0">
      {children}
    </h2>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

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
  const isOrderExpired = order.expiresAt ? new Date(order.expiresAt) < new Date() : false

  return (
    <div className="max-w-6xl mx-auto">
      {/* Back link */}
      <Link
        href={PAYMENT_ORDERS_ROUTE}
        className="inline-flex items-center gap-1.5 text-sm text-text-muted hover:text-text-primary mb-6"
      >
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back to Payment Orders
      </Link>

      {/* Header */}
      <div className="flex flex-wrap gap-2 items-start justify-between mb-3">
        <div>
          <h1 className="text-xl font-bold text-text-primary font-mono">{order.orderRef}</h1>
          <p className="text-sm text-text-muted mt-0.5">Gas Fee Order</p>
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

      {/* Actions — PKR proof review */}
      {isPkrProof && (
        <div className={`mb-6 p-4 rounded-xl border ${isOrderExpired ? 'bg-red-500/10 border-red-500/30' : 'bg-amber-500/10 border-amber-500/30'}`}>
          {isOrderExpired && (
            <div className="flex items-center gap-2 mb-3 p-2 rounded-lg bg-red-500/15 border border-red-500/30">
              <svg className="w-4 h-4 text-red-600 dark:text-red-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <p className="text-xs font-semibold text-red-700 dark:text-red-300">
                This order is expired. Approving it would queue gas delivery for an expired order. Reject it so the user can create a new order.
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2 items-start">
            <div className="w-full min-w-0 sm:flex-1 [overflow-wrap:anywhere]">
              <p className={`text-sm font-semibold mb-0.5 ${isOrderExpired ? 'text-red-900 dark:text-red-200' : 'text-amber-900 dark:text-amber-200'}`}>{isExchangeOrder ? 'Exchange Transfer Submitted' : 'PKR Payment Proof Submitted'}</p>
              <p className={`text-xs ${isOrderExpired ? 'text-red-700 dark:text-red-300' : 'text-amber-700 dark:text-amber-300'}`}>
                {isOrderExpired ? 'Order expired — cannot approve. Reject to close this order.' : (isExchangeOrder ? `Find the transfer from UID ${order.exchangeUserUid ?? ''} in your ${order.exchangeName ?? 'exchange'} history, check the amount against the screenshot, then approve or reject.` : 'Verify the screenshot below, then approve or reject.')}
              </p>
            </div>
            <Button variant="primary" size="sm" onClick={() => setApprovePkrOpen(true)} disabled={isOrderExpired}>Approve</Button>
            <Button variant="danger" size="sm" onClick={() => setRejectPkrOpen(true)}>Reject</Button>
          </div>
        </div>
      )}

      {/* Actions — payment auto-verified by poller, awaiting admin release */}
      {isPaymentVerified && (
        <div className="mb-6 p-4 rounded-xl border bg-green-500/10 border-green-500/30">
          <div className="flex items-center gap-2 mb-3 p-2 rounded-lg bg-green-500/15 border border-green-500/30">
            <svg className="w-4 h-4 text-green-600 dark:text-green-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <p className="text-xs font-semibold text-green-800 dark:text-green-300">
              Payment auto-verified on-chain by the payment poller.{' '}
              {order.verifiedAmount && order.verifiedAsset && (
                <span>{parseFloat(order.verifiedAmount).toFixed(4)} {order.verifiedAsset} confirmed</span>
              )}
              {order.verifiedConfirmations != null && (
                <span> · {order.verifiedConfirmations} block confirmations</span>
              )}
              . Click <strong>Release Gas</strong> to queue delivery.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 items-start">
            <div className="w-full min-w-0 sm:flex-1 [overflow-wrap:anywhere]">
              <p className="text-sm font-semibold mb-0.5 text-green-900 dark:text-green-200">Payment Verified — Ready to Release Gas</p>
              {order.paymentTxHash && (
                <p className="text-xs font-mono text-green-700 dark:text-green-300">
                  {order.paymentTxHash.slice(0, 20)}…{order.paymentTxHash.slice(-10)}
                </p>
              )}
            </div>
            <Button variant="primary" size="sm" onClick={() => setMarkPaymentOpen(true)}>Release Gas</Button>
            <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>Cancel Order</Button>
          </div>
        </div>
      )}

      {/* Actions — awaiting payment / USDT proof submitted */}
      {isAwaitingPayment && (
        <div className={`mb-6 p-4 rounded-xl border ${
          isUsdtProofPending ? 'bg-purple-500/10 border-purple-500/30' :
          isOrderExpired ? 'bg-amber-500/10 border-amber-500/30' : 'bg-blue-500/10 border-blue-500/30'
        }`}>
          {isUsdtProofPending && (
            <div className="flex items-center gap-2 mb-3 p-2 rounded-lg bg-purple-500/15 border border-purple-500/30">
              <svg className="w-4 h-4 text-purple-600 dark:text-purple-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-xs font-semibold text-purple-800 dark:text-purple-300">
                Verify {order.paymentAmount} {order.paymentCoin} on {order.paymentNetwork} before release.
              </p>
            </div>
          )}
          {isOrderExpired && !isUsdtProofPending && (
            <div className="flex items-center gap-2 mb-3 p-2 rounded-lg bg-amber-500/15 border border-amber-500/30">
              <svg className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                Order expired. If the user paid before expiry, mark it to still deliver gas.
              </p>
            </div>
          )}
          <div className="flex flex-wrap gap-2 items-start">
            <div className="w-full min-w-0 sm:flex-1 [overflow-wrap:anywhere]">
              <p className={`text-sm font-semibold mb-0.5 ${
                isUsdtProofPending ? 'text-purple-900 dark:text-purple-200' : isOrderExpired ? 'text-amber-900 dark:text-amber-200' : 'text-blue-900 dark:text-blue-200'
              }`}>
                {isUsdtProofPending ? 'Submitted transaction' : isOrderExpired ? 'Order Expired' : 'Awaiting Payment'}
              </p>
              <p className={`text-xs font-mono ${
                isUsdtProofPending ? 'text-purple-700 dark:text-purple-300' : isOrderExpired ? 'text-amber-700 dark:text-amber-300' : 'text-blue-700 dark:text-blue-300'
              }`}>
                {isUsdtProofPending && order.paymentTxHash
                  ? order.paymentTxHash
                  : isOrderExpired
                  ? 'Check settlement before releasing gas.'
                  : 'Verify receipt in the receiving account before release.'}
              </p>
            </div>
            <Button variant="primary" size="sm" onClick={() => setMarkPaymentOpen(true)}>
              {isUsdtProofPending ? 'Confirm & Release Gas' : 'Mark Payment Received'}
            </Button>
            <Button variant="danger" size="sm" onClick={() => setCancelOpen(true)}>
              {isUsdtProofPending ? 'Reject' : 'Cancel Order'}
            </Button>
          </div>
        </div>
      )}

      {/* Actions — paid order stuck before delivery (e.g. empty hot wallet) */}
      {isStuckDetected && (
        <div className="mb-6 p-4 rounded-xl border bg-amber-500/10 border-amber-500/30">
          <div className="flex items-center gap-2 mb-3 p-2 rounded-lg bg-amber-500/15 border border-amber-500/30">
            <svg className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
              {isInsufficientBalance
                ? `Delivery paused — the ${chainName} hot wallet doesn't have enough balance to send this gas. Refill the wallet then Retry, or Refund the user.`
                : 'Payment confirmed but delivery has not completed. Retry delivery, or refund the user.'}
              {' '}If left unresolved it auto-refunds when the order expires.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 items-start">
            <div className="w-full min-w-0 sm:flex-1 [overflow-wrap:anywhere]">
              <p className="text-sm font-semibold mb-0.5 text-amber-900 dark:text-amber-200">Paid — Awaiting Gas Delivery</p>
              <p className="text-xs text-amber-700 dark:text-amber-300">
                {parseFloat(order.gasAmountNative).toFixed(6)} {nativeSymbol} to {order.toAddress.slice(0, 10)}…
              </p>
            </div>
            <Button variant="primary" size="sm" onClick={() => setRetryOpen(true)}>Retry Delivery</Button>
            <Button variant="secondary" size="sm" onClick={() => setManualDeliveryOpen(true)}>Manual Delivery</Button>
            <Button variant="danger" size="sm" onClick={() => setRefundOpen(true)}>Refund</Button>
          </div>
        </div>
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

      {/* Order Details */}
      <div className="rounded-xl border border-border bg-card p-3 sm:p-4">
        <div className="grid gap-x-6 gap-y-4 lg:grid-cols-2">
          <section className="min-w-0">
            <SectionHeading>Order</SectionHeading>
            <div>
              <InfoRow label="Reference">{order.orderRef}</InfoRow>
              <InfoRow label="Chain">
                <span className="font-medium">{chainName}</span>
                <span className="ml-2 text-xs text-text-muted font-mono">({order.chain})</span>
              </InfoRow>
              <InfoRow label="Tier">{order.tier ?? '—'}</InfoRow>
              <InfoRow label={`${nativeSymbol} Amount`}>
                {parseFloat(order.gasAmountNative).toFixed(6)} {nativeSymbol}
              </InfoRow>
              <InfoRow label="Price at Order">
                {order.priceAtOrder ? `${parseFloat(order.priceAtOrder).toFixed(4)} USD/${nativeSymbol}` : '—'}
              </InfoRow>
            </div>
          </section>
          <section className="min-w-0">
            <SectionHeading>Payment</SectionHeading>
            <div>
              <InfoRow label="Method">
                <span className="inline-flex items-center gap-2">
                  {order.paymentCoin && order.paymentCoin !== 'PKR'
                    ? <TokenChainLogo tokenSymbol={order.paymentCoin} chain={order.paymentNetwork === 'TRC20' ? 'TRON' : order.chain} size="sm" />
                    : <EntityLogo type="payment_method" slug={order.pkrPaymentMethod ?? 'PKR'} size="sm" />}
                  <span>{order.paymentCoin ?? 'USDT'}{order.paymentNetwork && order.paymentCoin !== 'PKR' ? ` · ${order.paymentNetwork}` : ''}</span>
                </span>
              </InfoRow>
              <InfoRow label="Amount">{parseFloat(order.paymentAmount).toFixed(2)} {order.paymentCoin ?? 'USDT'}</InfoRow>
              {order.paymentCoin === 'PKR' && (
                <>
                  <InfoRow label="PKR Amount">PKR {order.pkrAmount ? parseFloat(order.pkrAmount).toFixed(0) : '—'}</InfoRow>
                  <InfoRow label="PKR Method">{order.pkrPaymentMethod?.replace('_', ' ') ?? '—'}</InfoRow>
                </>
              )}
              {isExchangeOrder && (
                <>
                  <InfoRow label="Exchange">{order.exchangeName ?? '—'}</InfoRow>
                  <InfoRow label="Our UID (paid to)">{order.exchangeAccountUid ?? '—'}</InfoRow>
                  <InfoRow label="Customer UID">{order.exchangeUserUid ?? '—'}</InfoRow>
                  {order.exchangeOrderId && <InfoRow label="Transfer order ID">{order.exchangeOrderId}</InfoRow>}
                </>
              )}
              <InfoRow label="Network">{order.paymentNetwork ?? '—'}</InfoRow>
              <InfoRow label="Payment Tx">
                {order.paymentTxHash
                  ? <TxLink chain={paymentNetworkChain(order.paymentNetwork, order.chain)} hash={order.paymentTxHash} />
                  : '—'}
              </InfoRow>
              {order.paymentSenderAddress && (
                <InfoRow label="Paid From">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-mono text-xs break-all">{order.paymentSenderAddress}</span>
                    <CopyButton text={order.paymentSenderAddress} size="sm" />
                  </span>
                </InfoRow>
              )}
              {order.refundTxHash && (
                <InfoRow label="Refund Tx">
                  <TxLink chain={paymentNetworkChain(order.paymentNetwork, order.chain)} hash={order.refundTxHash} />
                </InfoRow>
              )}
              {order.refundAmount && (
                <InfoRow label="Refund Amount">{parseFloat(order.refundAmount).toFixed(2)} USDT</InfoRow>
              )}
              {order.paymentProofUrl && (
                <InfoRow label="Payment Proof">
                  <a href={order.paymentProofUrl} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline text-xs">
                    View Screenshot ↗
                  </a>
                </InfoRow>
              )}
              {order.verifiedAmount && order.verifiedAsset && (
                <InfoRow label="Verified Amount">
                  <span className="text-green-700 dark:text-green-300 font-semibold">{parseFloat(order.verifiedAmount).toFixed(4)} {order.verifiedAsset}</span>
                </InfoRow>
              )}
              {order.verifiedConfirmations != null && (
                <InfoRow label="Confirmations">{order.verifiedConfirmations} blocks</InfoRow>
              )}
              {order.paymentVerifiedAt && (
                <InfoRow label="Verified At">{fmtDateTime(order.paymentVerifiedAt)}</InfoRow>
              )}
            </div>
          </section>
          <section className="min-w-0">
            <SectionHeading>Delivery</SectionHeading>
            <div>
              <InfoRow label="Destination">
                <span className="inline-flex items-center gap-1.5">
                  <span className="font-mono text-xs break-all">{order.toAddress}</span>
                  <CopyButton text={order.toAddress} size="sm" />
                </span>
              </InfoRow>
              <InfoRow label="Delivery method">
                {order.deliveryMode === 'manual'
                  ? <span className="text-warning font-medium">Manual — sent from an external wallet by an admin</span>
                  : order.deliveryTxHash ? 'Automated (hot wallet)' : '—'}
              </InfoRow>
              {order.deliveryNote && <InfoRow label="Delivery note">{order.deliveryNote}</InfoRow>}
              <InfoRow label="From Wallet">
                {order.deliveryMode === 'manual' ? (
                  <span className="text-text-muted italic">External wallet (not a platform hot wallet)</span>
                ) : order.fromHotWallet ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="font-mono text-xs">{order.fromHotWallet}</span>
                    <CopyButton text={order.fromHotWallet} size="sm" />
                  </span>
                ) : '—'}
              </InfoRow>
              <InfoRow label="Delivery Tx">
                {order.deliveryTxHash ? <TxLink chain={order.chain} hash={order.deliveryTxHash} /> : '—'}
              </InfoRow>
              <InfoRow label="Confirmed On-Chain">
                {order.deliveryTxHash ? (
                  order.deliveryConfirmed
                    ? <span className="text-success font-medium">Yes</span>
                    : <span className="text-warning font-medium">Pending</span>
                ) : '—'}
              </InfoRow>
              <InfoRow label="Delivered At">{fmtDateTime(order.deliveredAt)}</InfoRow>
            </div>

            {order.failureReason && (
              <>
                <SectionHeading>Failure</SectionHeading>
                <div className="rounded-lg bg-danger/10 p-3 text-sm text-danger font-mono [overflow-wrap:anywhere]">
                  {order.failureReason}
                </div>
              </>
            )}
          </section>
          <section className="min-w-0">
            <SectionHeading>Account</SectionHeading>
            <div>
              <InfoRow label="User">
                {order.user
                  ? `${order.user.username} (${order.user.email})`
                  : <span className="text-text-muted italic">Guest</span>}
              </InfoRow>
            </div>

            <SectionHeading>Timestamps</SectionHeading>
            <div>
              <InfoRow label="Created">{fmtDateTime(order.createdAt)}</InfoRow>
              <InfoRow label="Expires">{fmtDateTime(order.expiresAt)}</InfoRow>
              <InfoRow label="Delivered">{fmtDateTime(order.deliveredAt)}</InfoRow>
              <InfoRow label="Refunded">{fmtDateTime(order.refundedAt)}</InfoRow>
            </div>
          </section>
        </div>

        {order.audit && order.audit.length > 0 && (
          <>
            <SectionHeading>Payment &amp; Delivery Audit</SectionHeading>
            <div className="space-y-2">
              {order.audit.map((a, i) => {
                const tone =
                  /matched|delivered|delivery_queued/.test(a.event) ? 'border-success/30 bg-success/5'
                  : /failed|parked|unattributed|rejected/.test(a.event) ? 'border-danger/30 bg-danger/5'
                  : 'border-border bg-surface'
                return (
                  <div key={i} className={`rounded-lg border p-2.5 text-xs [overflow-wrap:anywhere] ${tone}`}>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="font-bold uppercase tracking-wide">{a.event.replace(/_/g, ' ')}</span>
                      <span className="text-text-muted">{a.source} · {fmtDateTime(a.ts)}</span>
                    </div>
                    <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 text-text-secondary">
                      {a.matchPass        && <span>pass: <b>{a.matchPass}</b></span>}
                      {a.paymentNetwork   && <span>network: {a.paymentNetwork}</span>}
                      {a.detectedAmount != null && <span>detected: {a.detectedAmount} {a.detectedAsset ?? ''}</span>}
                      {a.expectedAmount != null && <span>expected: {a.expectedAmount}</span>}
                      {a.confirmations != null   && <span>confirmations: {a.confirmations}</span>}
                      {a.expectedChain    && <span>chain: {a.expectedChain}</span>}
                    </div>
                    {a.txHash && <p className="mt-1 font-mono text-[10px] text-text-muted truncate" title={a.txHash}>tx {a.txHash}</p>}
                    {a.reason && <p className="mt-0.5 text-danger">reason: {a.reason}</p>}
                    {a.detail && <p className="mt-0.5 text-text-muted">{a.detail}</p>}
                  </div>
                )
              })}
            </div>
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
        onClose={() => { setCancelOpen(false); setCancelReason('') }}
        title="Cancel Order"
        size="sm"
        footer={
          <div className="flex gap-3 justify-end">
            <Button variant="ghost" size="sm" onClick={() => { setCancelOpen(false); setCancelReason('') }}>Back</Button>
            <Button variant="danger" size="sm" onClick={handleCancel}>Cancel Order</Button>
          </div>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-text-muted">
            Cancel order <span className="font-mono font-medium">{order.orderRef}</span>. The order will be closed as cancelled and no gas will be sent.
          </p>
          <div>
            <label className="block text-xs font-medium text-text-muted mb-1">
              Reason <span className="text-text-muted font-normal">(optional)</span>
            </label>
            <input
              type="text"
              placeholder="e.g. Expired, fraud suspected, user request…"
              value={cancelReason}
              onChange={e => setCancelReason(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:ring-2 focus:ring-danger"
            />
          </div>
        </div>
      </Modal>
    </div>
  )
}
