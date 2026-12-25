import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ListingActivityCard } from '@/components/marketplace/ListingActivityCard'

afterEach(cleanup)

const trade = { ref: 'T1', amount: '100', price: '5', fiatAmount: '500', createdAt: '2026-12-01T10:00:00Z', buyer: 'ali', seller: 'sara', status: 'completed' }
const base = {
  symbol: 'RUBY', isOwner: false, pendingBids: 0, activeTrades: 0, completedTrades: 1, lastTradePrice: '5',
  trades: [trade], hasMoreTrades: false, onShowMoreTrades: async () => {}, bidCount: 0, bidList: <p>the bids</p>,
}

describe('ListingActivityCard', () => {
  it('opens on trades and never shows a zero bid count to visitors', () => {
    render(<ListingActivityCard {...base} />)
    expect(screen.getByText(/100 RUBY/)).toBeTruthy()
    expect(screen.queryByText(/bids/i)).toBeNull()
  })
  it('puts trades before bids when a visitor can see both', () => {
    render(<ListingActivityCard {...base} bidCount={2} />)
    expect(screen.getByText(/100 RUBY/)).toBeTruthy()
    fireEvent.click(screen.getByText('Bids (2)'))
    expect(screen.getByText('the bids')).toBeTruthy()
  })
  it('opens on bids for an owner with bids waiting', () => {
    render(<ListingActivityCard {...base} isOwner pendingBids={1} bidCount={1} />)
    expect(screen.getByText('the bids')).toBeTruthy()
  })
  it('collapses', () => {
    render(<ListingActivityCard {...base} />)
    fireEvent.click(screen.getByRole('button', { name: 'Listing Activity' }))
    expect(screen.queryByText(/100 RUBY/)).toBeNull()
  })
  it('loads more on request', async () => {
    const more = vi.fn(async () => {})
    render(<ListingActivityCard {...base} hasMoreTrades onShowMoreTrades={more} />)
    fireEvent.click(screen.getByText('See more'))
    await waitFor(() => expect(screen.getByText('See more')).toBeTruthy())
    expect(more).toHaveBeenCalledTimes(1)
  })
})
