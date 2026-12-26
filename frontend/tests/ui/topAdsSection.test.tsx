import { describe, it, expect, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

vi.mock('@/lib/api', () => ({
  marketplaceApi: { getTopAds: vi.fn(), getMarketRatesSummary: vi.fn(async () => null) },
  ctmApi: { getListings: vi.fn() },
  gasApi: { getChains: vi.fn() },
}))
vi.mock('@/hooks/useLogoRegistry', () => ({ useLogoRegistry: () => null }))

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

// Each card draws a desktop and a phone layout (CSS shows one), so most texts appear twice.
describe('USDT offers', () => {
  it('shows the marketplace card: price, limit, rating line and payment method names', () => {
    renderAds([ad()])
    expect(screen.getAllByText('PKR 281.5')).toHaveLength(2)
    expect(screen.getByText(/10 – 5,000 USDT/)).toBeInTheDocument()
    expect(screen.getAllByText('98%')).toHaveLength(2)
    expect(screen.getAllByText('120 trades')).toHaveLength(2)
    expect(screen.getAllByText('JazzCash').length).toBeGreaterThan(0)
  })

  it('a selling trader means the visitor buys, and the button opens that exact offer', () => {
    renderAds([ad()])
    for (const cta of screen.getAllByRole('link', { name: /Buy USDT/ })) expect(cta).toHaveAttribute('href', '/marketplace/listings/ad1')
  })

  it('a buying trader means the visitor sells', () => {
    renderAds([ad({ side: 'buy' })])
    expect(screen.getAllByRole('link', { name: /Sell USDT/ }).length).toBeGreaterThan(0)
  })

  it.each([
    ['sold out', { availableAmount: '0' }, {}, 'Sold Out'],
    ['maker bond', { makerBondInsufficient: true }, {}, 'Maker unavailable'],
    ['offline', {}, { availability: { online: false, hours: null, opensAt: null } }, 'Offline'],
  ])('replaces the button when %s', (_n, over, seller, text) => {
    renderAds([ad(over, seller)])
    expect(screen.getAllByText(text).length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: /Buy USDT/ })).toBeNull()
  })
})

describe('community token offers', () => {
  const listing = (over: Record<string, unknown> = {}) => ({
    id: 'l1', token: { id: 't1', slug: 'foo', name: 'Foo', symbol: 'FOO', riskTier: 'low' }, side: 'sell', pricePerUnit: '29',
    availableAmount: '800', minOrderTokens: '10', maxOrderTokens: '500', paymentMethods: ['x'],
    resolvedPaymentMethods: [{ id: 'x', type: 'easypaisa', label: 'Easypaisa' }], usdtPaymentMethods: ['Binance'],
    merchantProfile: { tier: 'new', totalCtmTrades: 4, completedCtmTrades: 4, ctmAvgRating: '5', user: { id: 'u', username: 'sara', fullName: 'Sara' }, merchant: null },
    ...over,
  })
  const rates = { usdt: { ratePkr: 290, buyRatePkr: null, sellRatePkr: null, buyListingCount: 0, sellListingCount: 0 }, communityTokens: [], gasFees: [], updatedAt: '' }
  const renderCtm = (l: unknown) => render(<TopAdsSection topAds={{ buys: [], sells: [], usdt: [] }} topCtm={[l] as never} topGas={[]} topRates={rates} />)

  it('shows the CTM card, with the USDT price and both kinds of payment', () => {
    renderCtm(listing())
    expect(screen.getAllByText(/≈ 0\.10 USDT/).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Easypaisa').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Binance UID').length).toBeGreaterThan(0)
    for (const cta of screen.getAllByRole('link', { name: /Buy FOO/ })) expect(cta).toHaveAttribute('href', '/ctm/listings/l1')
  })

  it('says sold out and removes the button when nothing is left', () => {
    renderCtm(listing({ availableAmount: '0' }))
    expect(screen.getAllByText('Sold Out').length).toBeGreaterThan(0)
    expect(screen.queryByRole('link', { name: /Buy FOO/ })).toBeNull()
  })
})

describe('gas tab', () => {
  const chain = (over: Record<string, unknown>) => ({ id: over.slug, name: over.slug, symbol: 'X', category: 'bnb', isActive: true, orderable: true, isAvailable: true, logoUrl: null, badge: { label: 'Stable', color: 'green' }, ...over })

  it('every blockchain opens its own gas page, except one that cannot be ordered', () => {
    render(<TopAdsSection topAds={{ buys: [], sells: [] }} topCtm={[]} topGas={[chain({ slug: 'BSC', name: 'BNB Smart Chain' }), chain({ slug: 'TON', name: 'TON', orderable: false })] as never} />)
    fireEvent.click(screen.getByRole('button', { name: /Gas/ }))
    expect(screen.getByRole('link', { name: /BNB Smart Chain/ })).toHaveAttribute('href', '/gas/bsc')
    expect(screen.getByText('TON')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /TON/ })).toBeNull()
  })
})
