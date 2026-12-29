import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Clock } from 'lucide-react'
import { renderToString } from 'react-dom/server'

// Node 22+ defines its own localStorage (undefined without a flag), which hides jsdom's.
const store = new Map<string, string>()
const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), clear: () => store.clear() }
vi.stubGlobal('localStorage', storage)
vi.mock('@/hooks/useLogoRegistry', () => ({ useLogoRegistry: () => null }))

import { CtmAdCard } from '@/components/ctm/CtmAdCard'
import { UsdtAdCard } from '@/components/marketplace/UsdtAdCard'
import { AdLayoutSwitch } from '@/components/listings/AdLayoutSwitch'
import { AmountFilter, MarketFilterBar, MarketStat, amountRangeText } from '@/components/listings/MarketControls'
import { AD_LAYOUT_KEY, setAdLayout } from '@/lib/adLayout'

const now = () => new Date().toISOString()
const ctm = (over: Record<string, unknown> = {}, mp: Record<string, unknown> = {}, user: Record<string, unknown> = {}) => ({
  id: 'c1', side: 'sell', pricePerUnit: '0.5', availableAmount: '100000', minOrderTokens: '100', maxOrderTokens: '100000', tradeWindowMins: 45, paymentMethods: [],
  resolvedPaymentMethods: [{ id: 'a', type: 'bank_transfer', label: 'UBL — United Bank Limited' }, { id: 'b', type: 'nayapay', label: 'NayaPay' }, { id: 'c', type: 'easypaisa', label: 'Easypaisa' }],
  usdtPaymentMethods: ['BEP20', 'Binance', 'Other'],
  token: { id: 't', slug: 'itlg', name: 'InterLink Genesis Token', symbol: 'ITLG', riskTier: 'low' },
  merchantProfile: { tier: 'new', totalCtmTrades: 52, completedCtmTrades: 52, ctmAvgRating: '4.93', user: { id: 'u9', username: 'fazal', fullName: 'Fazal Elahi', lastSeenAt: now(), tradeStats: { badge: 'active', completionRate: '1' }, ...user }, ...mp },
  ...over,
}) as never
const usdt = (over: Record<string, unknown> = {}, seller: Record<string, unknown> = {}) => ({
  id: 'u1', side: 'sell', coin: 'USDT', network: 'BEP20', priceType: 'fixed', price: '292.505', availableAmount: '1000', minOrder: '0.1', maxOrder: '5000', paymentMethods: ['easypaisa', 'nayapay', 'bank_transfer'], tradeWindow: 30,
  seller: { id: 's', username: 'ali', fullName: 'Ali Khan', badge: 'trusted', lastSeenAt: null, isMerchant: false, merchantId: null, tradeStats: { completionRate: '0.98', totalTrades: 124, completedTrades: 120, avgRating: '4.8', avgResponseMinutes: 9, totalReviews: 7 }, ...seller },
  ...over,
}) as never
const open = vi.fn()
const drawCtm = (l = ctm(), rate: number | null = 292) => render(<CtmAdCard listing={l} usdtPkr={rate} onViewMerchant={open} />)

beforeEach(() => { localStorage.clear(); open.mockClear(); act(() => setAdLayout('hybrid')); localStorage.clear() })
afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('community token card', () => {
  it('shows both prices, real quantities, the window and the payment count', () => {
    drawCtm()
    expect(screen.getByText('0.50')).toBeInTheDocument()
    expect(screen.getByText('0.0017')).toBeInTheDocument()
    expect(screen.getByText('100,000 ITLG')).toBeInTheDocument()
    expect(screen.getByText('100–100,000 ITLG')).toBeInTheDocument()
    expect(screen.getByText('45-minute payment window')).toBeInTheDocument()
    // One rupee and one USDT method; "Other" can no longer be picked, so it is not counted.
    expect(screen.getByText('UBL')).toBeInTheDocument()
    expect(screen.getByText('BEP20')).toBeInTheDocument()
    expect(screen.getByText('45 min')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Show all 5 payment methods' }))
    expect(within(screen.getByRole('list', { name: 'Payment methods' })).getAllByRole('listitem').map((i) => i.textContent)).toEqual(['UBL — United Bank Limited', 'NayaPay', 'Easypaisa', 'USDT BEP20', 'USDT by Binance UID'])
  })
  it('a selling maker means you buy, a buying maker means you sell', () => {
    drawCtm()
    expect(screen.getByRole('link', { name: 'Buy ITLG' })).toHaveAttribute('href', '/ctm/listings/c1')
    cleanup()
    drawCtm(ctm({ side: 'buy' }))
    expect(screen.getByRole('link', { name: 'Sell ITLG' })).toHaveAttribute('href', '/ctm/listings/c1')
    expect(screen.getByText('Wanted')).toBeInTheDocument()
  })
  it('opens the profile, and keeps download separate', () => {
    drawCtm()
    fireEvent.click(screen.getByRole('button', { name: /Fazal Elahi.*Online now.*View profile/ }))
    expect(open).toHaveBeenCalledWith('u9')
    fireEvent.click(screen.getByRole('button', { name: 'Download offer as image' }))
    expect(screen.getByRole('menuitem', { name: 'Download as Image' })).toBeInTheDocument()
    expect(open).toHaveBeenCalledTimes(1)
  })
  it('makes nothing up for a new trader or an unknown USDT rate', () => {
    const { container } = drawCtm(ctm({}, { totalCtmTrades: 0, completedCtmTrades: 0, ctmAvgRating: '0' }, { lastSeenAt: null }), null)
    expect(container.textContent).toContain('Last seen unknown')
    expect(container.textContent).toContain('0 trades')
    expect(container.textContent).not.toMatch(/%|★/)
    expect(screen.queryByText('USDT')).toBeNull()
  })
  it('drops "+N" when every method is already shown, and copes with none', () => {
    drawCtm(ctm({ usdtPaymentMethods: [], resolvedPaymentMethods: [{ id: 'c', type: 'easypaisa', label: 'Easypaisa' }] }))
    expect(screen.queryByRole('button', { name: /payment methods/ })).toBeNull()
    expect(screen.getByText('45 min')).toBeInTheDocument()
    cleanup()
    drawCtm(ctm({ usdtPaymentMethods: [], resolvedPaymentMethods: [] }))
    expect(screen.getByText('No payment methods')).toBeInTheDocument()
  })
  it.each([['Sold Out', { availableAmount: '0' }], ['Maker unavailable', { makerBondInsufficient: true }]])('%s replaces the button', (text, over) => {
    drawCtm(ctm(over))
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /ITLG/ })).toBeNull()
  })
})

describe('USDT card', () => {
  it('shows the one real quote at its own precision, with its basis and network', () => {
    const { container } = render(<UsdtAdCard ad={usdt()} />)
    expect(screen.getByText('292.505')).toBeInTheDocument()
    expect(screen.getByText('0.1–5,000 USDT')).toBeInTheDocument()
    expect(container.querySelectorAll('dt')).toHaveLength(4)
    expect([...container.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Available', 'Limit', 'PKR', 'USDT'])
    // The network is stated once, and USDT is not offered as a way to pay for USDT.
    expect(container.textContent!.match(/BEP20/g)).toHaveLength(1)
    expect(screen.getByText('30 min')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Buy USDT' })).toHaveAttribute('href', '/marketplace/listings/u1')
    expect(screen.getByRole('link', { name: /Ali Khan/ })).toHaveAttribute('href', '/profile/ali')
  })
  it('a buying maker means you sell', () => {
    render(<UsdtAdCard ad={usdt({ side: 'buy' })} />)
    expect(screen.getByRole('link', { name: 'Sell USDT' })).toBeInTheDocument()
  })
  it.each([
    ['Offline', {}, { availability: { online: false, hours: null, opensAt: '09:00' } }],
    ['Maker unavailable', { makerBondInsufficient: true }, {}],
    ['Sold Out', { availableAmount: '0' }, {}],
  ])('%s replaces the button', (text, over, seller) => {
    render(<UsdtAdCard ad={usdt(over, seller)} />)
    expect(screen.getByText(text)).toBeInTheDocument()
    if (text === 'Offline') expect(screen.getByText('back 09:00')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Buy USDT' })).toBeNull()
  })
  it('keeps collateral, reply time, merchant page and Featured', () => {
    render(<UsdtAdCard ad={usdt({ boostedUntil: now() }, { hasCollateral: true, isMerchant: true, merchantId: 'm1', merchantName: 'Khyber Exchange' })} />)
    for (const t of ['Collateral', /~9 min/, '★ Featured']) expect(screen.getByText(t)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /merchant page/ })).toHaveAttribute('href', '/merchant/m1')
  })
})

describe('market controls', () => {
  const bar = (active: boolean, onReset = vi.fn()) => render(<MarketFilterBar first={null} payment={null} amount={null} active={active} onReset={onReset} />)

  it('reset works only while a filter is on', () => {
    const onReset = vi.fn()
    bar(false, onReset)
    expect(screen.getByRole('button', { name: 'Reset filters' })).toBeDisabled()
    cleanup()
    bar(true, onReset)
    fireEvent.click(screen.getByRole('button', { name: 'Reset filters' }))
    expect(onReset).toHaveBeenCalledTimes(1)
  })
  it('keeps the previous layout in the more menu', () => {
    bar(false)
    expect(screen.queryByRole('button', { name: 'Revert to previous layout' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'More options' }))
    fireEvent.click(screen.getByRole('button', { name: 'Revert to previous layout' }))
    expect(localStorage.getItem(AD_LAYOUT_KEY)).toBe('legacy')
    expect(screen.queryByRole('button', { name: 'Use compact layout' })).toBeNull()
  })
  it('applies, refuses a reversed range, and clears', () => {
    const onApply = vi.fn()
    render(<AmountFilter unit="PKR" min="" max="" onApply={onApply} />)
    fireEvent.click(screen.getByRole('button', { name: 'Amount' }))
    fireEvent.change(screen.getByLabelText('Minimum (PKR)'), { target: { value: '500' } })
    fireEvent.change(screen.getByLabelText('Maximum (PKR)'), { target: { value: '100' } })
    expect(screen.getByRole('alert')).toHaveTextContent('Minimum is higher than maximum')
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('Maximum (PKR)'), { target: { value: '5000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    expect(onApply).toHaveBeenLastCalledWith('500', '5000')
    fireEvent.click(screen.getByRole('button', { name: 'Amount' }))
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(onApply).toHaveBeenLastCalledWith('', '')
  })
  it('shows the chosen range briefly', () => {
    expect([amountRangeText('', ''), amountRangeText('100', '5000'), amountRangeText('100', ''), amountRangeText('', '5000')]).toEqual([null, '100–5K', '≥100', '≤5K'])
  })
  it('shows a real zero', () => {
    const { container } = render(<MarketStat icon={Clock} value={0} label="trades" />)
    expect(container.textContent).toBe('0trades')
  })
})

describe('layout switch', () => {
  const both = <><AdLayoutSwitch /><CtmAdCard listing={ctm()} usdtPkr={292} onViewMerchant={open} /><UsdtAdCard ad={usdt()} /></>
  const cards = (c: HTMLElement) => [c.querySelectorAll('[data-ad-card]').length, c.querySelectorAll('.border-l-4').length]

  it('changes both markets at once, draws one version, and is remembered', () => {
    const { container, unmount } = render(both)
    expect(cards(container)).toEqual([2, 0])
    fireEvent.click(screen.getByRole('button', { name: 'Revert to previous layout' }))
    expect(cards(container)).toEqual([0, 2])
    expect(localStorage.getItem(AD_LAYOUT_KEY)).toBe('legacy')
    unmount()
    const again = render(both)
    expect(cards(again.container)).toEqual([0, 2])
    fireEvent.click(screen.getByRole('button', { name: 'Use compact layout' }))
    expect(cards(again.container)).toEqual([2, 0])
  })
  it('still switches when the browser blocks storage', () => {
    const blocked = () => { throw new DOMException('blocked', 'SecurityError') }
    vi.spyOn(storage, 'getItem').mockImplementation(blocked)
    vi.spyOn(storage, 'setItem').mockImplementation(blocked)
    const { container } = render(both)
    fireEvent.click(screen.getByRole('button', { name: 'Revert to previous layout' }))
    expect(cards(container)).toEqual([0, 2])
    fireEvent.click(screen.getByRole('button', { name: 'Use compact layout' }))
    expect(cards(container)).toEqual([2, 0])
  })
  it('the server draws the compact card whatever is stored', () => {
    localStorage.setItem(AD_LAYOUT_KEY, 'legacy')
    expect(renderToString(both)).toContain('data-ad-card')
  })
  it('both versions lead to the same offer', () => {
    const hrefs = () => [...new Set(screen.getAllByRole('link', { name: /^(Buy|Sell)/ }).map((a) => a.getAttribute('href')))]
    render(both)
    const before = hrefs()
    fireEvent.click(screen.getByRole('button', { name: 'Revert to previous layout' }))
    expect(hrefs()).toEqual(before)
  })
})
