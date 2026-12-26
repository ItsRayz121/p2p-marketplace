import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { DisputeNotice, disputeOutcome, type TradeDispute } from '@/components/trade/DisputeNotice'
import { RefundNotice } from '@/app/gas/_components/GasPrimitives'

const base: TradeDispute = { id: 'd1', reason: 'not_received', description: 'How many minutes late', status: 'open' }
const show = (d: Partial<TradeDispute>, p: Partial<Parameters<typeof DisputeNotice>[0]> = {}) =>
  render(<DisputeNotice dispute={{ ...base, ...d }} viewer="buyer" partyIds={['buyer1', 'seller1']} asset="tokens" canSettle={false} {...p} />)

describe('DisputeNotice', () => {
  it('shows a closed dispute in two short lines and keeps the rest behind the ?', () => {
    show({ status: 'resolved', resolutionType: 'settled_by_parties', resolution: 'Settled directly by the parties — both legs' })
    expect(screen.getByText('Dispute closed')).toBeTruthy()
    expect(screen.getByText('Settled by both sides.')).toBeTruthy()
    expect(screen.queryByText(/How many minutes late/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'About this dispute' }))
    expect(screen.getByText(/How many minutes late/)).toBeTruthy()
    expect(screen.getByText(/neither side is at fault/)).toBeTruthy()
  })

  it('keeps an evidence request from the team visible, and names who wrote each message', () => {
    show({ messages: [{ id: 'm1', senderId: 'admin1', message: 'Send your bank statement', createdAt: '2026-12-26T10:00:00Z' }] })
    expect(screen.getByText('Our team: Send your bank statement')).toBeTruthy()
  })

  it('does not credit an automatic note to the team', () => {
    show({ messages: [{ id: 'm1', senderId: 'seller1', message: 'Auto-reopened: missed the deadline', createdAt: '2026-12-26T10:00:00Z' }] })
    expect(screen.getByText('Auto-reopened: missed the deadline')).toBeTruthy()
  })

  it('says how to finish only while the sides can still settle', () => {
    show({}, { canSettle: true })
    expect(screen.getByText('You can still finish the trade below.')).toBeTruthy()
  })

  it('words the ruling for the person reading it', () => {
    expect(disputeOutcome({ winner: 'buyer' }, 'buyer')).toBe('Decided in your favour.')
    expect(disputeOutcome({ resolutionType: 'seller_wins' }, 'buyer')).toBe('Decided in favour of the seller.')
    expect(disputeOutcome({ resolutionType: 'dismissed' }, 'buyer')).toBe('Closed with no fault on either side.')
    expect(disputeOutcome({}, 'buyer')).toBe('Closed by our team.')
  })
})

describe('RefundNotice', () => {
  it('is one line per refund state, and nothing for a normal order', () => {
    const { container, rerender } = render(<RefundNotice status="sending" />)
    expect(container.textContent).toBe('')
    rerender(<RefundNotice status="awaiting_refund" />)
    expect(screen.getByText('Delivery is slow. Still trying.')).toBeTruthy()
    rerender(<RefundNotice status="refunded" />)
    expect(screen.getByText('Refund sent.')).toBeTruthy()
  })
})
