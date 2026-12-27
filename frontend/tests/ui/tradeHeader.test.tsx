import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { TradeHeaderCard } from '@/components/trade/TradeHeaderCard'
import { TradeProgressTracker } from '@/components/trade/TradeProgressTracker'
import { ctmProgress } from '@/lib/ctmProgress'

const card = (p: Partial<Parameters<typeof TradeHeaderCard>[0]> = {}) =>
  render(<TradeHeaderCard avatar={null} name="Yash Raj" tradeId="CTM-20261225-0003" chatLabel="Open chat" chatOpen={false} unreadChat={false} onOpenChat={() => {}} {...p} />)

describe('TradeHeaderCard', () => {
  it('shows level and KYC only when the account has them', () => {
    const { unmount } = card()
    expect(screen.queryByText('KYC')).toBeNull()
    expect(screen.queryByText('Silver')).toBeNull()
    unmount()
    card({ badge: 'active', kycVerified: true })
    expect(screen.getByText('KYC')).toBeTruthy()
    expect(screen.getByText('Silver')).toBeTruthy()
  })

  it('shows the full trade ID, and opens chat with an unread dot announced', () => {
    const onOpenChat = vi.fn()
    card({ unreadChat: true, onOpenChat })
    expect(screen.getByText('#CTM-20261225-0003')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy trade ID' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open chat, new messages' }))
    expect(onOpenChat).toHaveBeenCalledOnce()
  })
})

describe('ctmProgress', () => {
  it('has five milestones in the order the trade really runs', () => {
    expect(ctmProgress(true, 'completed').steps.map((s) => [s.label, s.actor])).toEqual([
      ['Trade Started', undefined], ['Tokens Sent', 'Seller'], ['Tokens Received', 'Buyer'], ['Payment Sent', 'Buyer'], ['Trade Complete', 'Seller'],
    ])
    expect(ctmProgress(false, 'completed').steps.map((s) => s.label)).toEqual(['Trade Started', 'Payment Sent', 'Payment Confirmed', 'Tokens Sent', 'Trade Complete'])
  })

  it('keeps the last milestone pending until the trade is really completed', () => {
    expect(ctmProgress(true, 'seller_transferring')).toMatchObject({ current: 3, pending: false })
    expect(ctmProgress(true, 'proof_submitted')).toMatchObject({ current: 4, pending: true })
    expect(ctmProgress(true, 'completed')).toMatchObject({ current: 4, pending: false })
    expect(ctmProgress(true, 'cancelled')).toMatchObject({ current: -1, pending: false })
  })

  it('says so in the strip while waiting', () => {
    const { rerender } = render(<TradeProgressTracker {...ctmProgress(true, 'proof_submitted')} />)
    expect(screen.getByText('Waiting for confirmation')).toBeTruthy()
    rerender(<TradeProgressTracker {...ctmProgress(true, 'completed')} />)
    expect(screen.queryByText('Waiting for confirmation')).toBeNull()
  })
})
