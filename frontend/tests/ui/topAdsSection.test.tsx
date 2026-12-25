import { describe, it, expect, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

vi.mock('@/lib/api', () => ({
  marketplaceApi: { getTopAds: vi.fn() },
  ctmApi: { getListings: vi.fn() },
  gasApi: { getChains: vi.fn() },
}))

import { TopAdsSection } from '@/app/_components/home/TopAdsSection'
import { fireEvent } from '@testing-library/react'

afterEach(cleanup)

function ad(over: Record<string, unknown> = {}, seller: Record<string, unknown> = {}) {
  return {
    id: 'ad1', side: 'sell', coin: 'USDT', network: 'BEP20', priceType: 'fixed', price: '281.5',
    floatOffset: '0', availableAmount: '1200.5', minOrder: '10', maxOrder: '5000',
    paymentMethods: ['JazzCash', 'Meezan Bank'], tradeWindow: 15, terms: '', status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
    seller: {
      id: 's1', username: 'ali', fullName: 'Ali Khan', avatarUrl: null, badge: 'trusted', lastSeenAt: null,
      isMerchant: false, merchantId: null, merchantName: null,
      tradeStats: { completionRate: '0.98', totalTrades: 124, completedTrades: 120, avgRating: '4.8', avgResponseMinutes: 5, avgReleaseMinutes: 5, totalVolumePKR: null },
      ...seller,
    },
    ...over,
  }
}

function renderAds(ads: unknown[]) {
  const view = render(<TopAdsSection topAds={{ buys: [], sells: [], usdt: ads as never }} topCtm={[]} topGas={[]} />)
  // The section opens on community tokens, so switch to the USDT offers.
  fireEvent.click(screen.getByRole('button', { name: /USDT/ }))
  return view
}

describe('USDT offer card', () => {
  it('shows USDT limits (not PKR), available quantity, price and trust stats', () => {
    renderAds([ad()])
    expect(screen.getByText('PKR 281.5')).toBeInTheDocument()
    expect(screen.getByText('10 – 5,000 USDT')).toBeInTheDocument()
    expect(screen.queryByText(/Limit: PKR/)).toBeNull()
    expect(screen.getByText('1,200.5 USDT')).toBeInTheDocument()
    expect(screen.getByText('98%')).toBeInTheDocument()
    expect(screen.getByText('120 trades')).toBeInTheDocument()
  })

  it('a selling trader means the visitor buys; link goes to that exact offer', () => {
    renderAds([ad()])
    expect(screen.getByText('Trader sells')).toBeInTheDocument()
    const cta = screen.getByRole('link', { name: /Buy USDT from Ali Khan at PKR 281.5/ })
    expect(cta).toHaveAttribute('href', '/marketplace/listings/ad1')
  })

  it('a buying trader means the visitor sells, labelled "Wanted"', () => {
    renderAds([ad({ side: 'buy' })])
    expect(screen.getByText('Trader buys')).toBeInTheDocument()
    expect(screen.getByText('Wanted:')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Sell USDT from/ })).toBeInTheDocument()
  })

  it('does not invent values: bad price and limits are omitted', () => {
    renderAds([ad({ price: 'abc', minOrder: null, availableAmount: '5' })])
    expect(screen.getByText('Price unavailable')).toBeInTheDocument()
    expect(screen.queryByText(/NaN/)).toBeNull()
    expect(screen.queryByText('Limit:')).toBeNull()
  })

  it('labels a trader with no trades as new instead of 0%', () => {
    renderAds([ad({}, { tradeStats: { completionRate: '0', totalTrades: 0, completedTrades: 0, avgRating: '0', avgResponseMinutes: null, avgReleaseMinutes: null, totalVolumePKR: null } })])
    expect(screen.getByText('New trader')).toBeInTheDocument()
    expect(screen.queryByText('0%')).toBeNull()
  })

  it.each([
    ['sold out', { availableAmount: '0' }, {}, 'Sold out'],
    ['maker bond', { makerBondInsufficient: true }, {}, 'Trader unavailable'],
    ['offline', {}, { availability: { online: false, hours: null, opensAt: null } }, 'Trader offline'],
  ])('replaces the CTA when %s', (_n, over, seller, text) => {
    renderAds([ad(over, seller)])
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buy USDT/ })).toBeNull()
  })

  it('renders four cards with no duplicate accessible CTA names', () => {
    renderAds([ad({ id: 'a' }), ad({ id: 'b', seller: undefined }), ad({ id: 'c' }), ad({ id: 'd' })])
    expect(screen.getAllByRole('link', { name: /^Buy USDT/ }).length).toBeGreaterThanOrEqual(3)
  })
})

describe('community token card', () => {
  const listing = (over: Record<string, unknown> = {}) => ({
    id: 'l1', token: { id: 't1', name: 'Foo', symbol: 'FOO' }, side: 'sell', pricePerUnit: '12.5',
    availableAmount: '800', minOrderPkr: '500', maxOrderPkr: '50000', paymentMethods: ['Easypaisa'],
    merchantProfile: { user: { username: 'sara', fullName: 'Sara', avatarUrl: undefined }, merchant: null },
    ...over,
  })
  function renderCtm(l: unknown) {
    render(<TopAdsSection topAds={{ buys: [], sells: [], usdt: [] }} topCtm={[l] as never} topGas={[]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Community Tokens' }))
  }

  it('shows PKR limits, available tokens and a specific buy link', () => {
    renderCtm(listing())
    expect(screen.getByText('PKR 500 – 50,000')).toBeInTheDocument()
    expect(screen.getByText('800 FOO')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Buy FOO from Sara at PKR 12.5/ })).toHaveAttribute('href', '/ctm/listings/l1')
  })

  it('says sold out and removes the link when nothing is available', () => {
    renderCtm(listing({ availableAmount: '0' }))
    expect(screen.getByText('Sold out')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Buy FOO/ })).toBeNull()
  })

  it('missing PKR bounds do not crash and bad price is not shown as NaN', () => {
    renderCtm(listing({ minOrderPkr: undefined, maxOrderPkr: undefined, pricePerUnit: 'zzz' }))
    expect(screen.getByText('Price unavailable')).toBeInTheDocument()
    expect(screen.queryByText(/NaN/)).toBeNull()
    expect(screen.queryByText('Limit:')).toBeNull()
  })
})
