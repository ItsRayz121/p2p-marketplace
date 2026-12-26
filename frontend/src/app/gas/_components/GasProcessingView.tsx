'use client'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useGasCtx, PHASE } from './GasContext'
import { ProcessingTimeline, RefundNotice, RefundTimeline } from './GasPrimitives'
import { GasFreeCodeApplied } from './GasFreeCode'

// Live mm:ss countdown to the moment the refund button unlocks. Returns the
// remaining whole seconds (0 once eligible), re-rendering every second.
function useCountdown(targetIso: string | null | undefined): number {
  const [remaining, setRemaining] = useState(() =>
    targetIso ? Math.max(0, Math.ceil((new Date(targetIso).getTime() - Date.now()) / 1000)) : 0,
  )
  useEffect(() => {
    if (!targetIso) { setRemaining(0); return }
    const tick = () => setRemaining(Math.max(0, Math.ceil((new Date(targetIso).getTime() - Date.now()) / 1000)))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [targetIso])
  return remaining
}

function fmt(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

// Delivery failed but we're still retrying. Shows a countdown, then a "Request
// Refund" button once the window elapses. Auto-refund still fires as a safety net.
function AwaitingRefundView() {
  const { order, requestingRefund, refundReqError, handleRequestRefund } = useGasCtx()
  const remaining = useCountdown(order?.refundEligibleAt)
  const eligible = remaining <= 0

  return (
    <div className="space-y-4">
      <RefundNotice status="awaiting_refund" />

      {eligible ? (
        <div className="space-y-2">
          <p className="text-xs text-text-muted text-center">Still not delivered? Get your USDT back.</p>
          <Button className="w-full" variant="secondary" onClick={handleRequestRefund} disabled={requestingRefund}>
            {requestingRefund ? 'Requesting Refund…' : 'Request Refund'}
          </Button>
          {refundReqError && <p className="text-xs text-red-600 dark:text-red-400 text-center">{refundReqError}</p>}
        </div>
      ) : (
        <div className="rounded-lg bg-surface-alt px-3 py-3 text-center">
          <p className="text-xs text-text-muted">Refund available in</p>
          <p className="text-2xl font-bold text-text-primary tabular-nums mt-1">{fmt(remaining)}</p>
        </div>
      )}
    </div>
  )
}

export function GasProcessingView() {
  const { order, setPhase, resetFlow, isPkrOrder } = useGasCtx()
  if (!order) return null
  const isAwaiting = order.status === 'awaiting_refund'
  const isRefund = order.status === 'refund_pending' || order.status === 'refunded'
  const title = isAwaiting
    ? 'Delivery Delayed'
    : order.status === 'refunded'
    ? 'Payment Refunded'
    : isRefund
    ? 'Refunding Your Payment'
    : 'Processing Your Order'
  return (
    <div className="p-5 space-y-4">
      <div className="pb-3 border-b border-border">
        <p className="text-sm font-bold text-text-primary">{title}</p>
        <p className="text-xs text-text-muted mt-0.5">Order #{order.orderRef}</p>
      </div>
      <GasFreeCodeApplied />
      {isAwaiting ? (
        <AwaitingRefundView />
      ) : isRefund ? (
        <>
          <RefundNotice status={order.status} onChain={!isPkrOrder && order.paymentNetwork !== 'EXCHANGE'} />
          <RefundTimeline status={order.status} />
          <Button className="w-full" onClick={resetFlow}>Create New Order</Button>
        </>
      ) : (
        <ProcessingTimeline status={order.status} isPkr={isPkrOrder} />
      )}
      {order.status === 'delivered' && (
        <Button className="w-full" onClick={() => setPhase(PHASE.COMPLETE)}>View Order Completion</Button>
      )}
      {['failed', 'expired'].includes(order.status) && (
        <div className="text-center">
          <p className="text-sm text-red-600 dark:text-red-400 font-semibold mb-3">Order failed. Please try again.</p>
          <Button onClick={resetFlow}>Try Again</Button>
        </div>
      )}
    </div>
  )
}
