import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const api = vi.hoisted(() => ({
  listAssets: vi.fn(), addAsset: vi.fn(), updateAsset: vi.fn(), summary: vi.fn(),
  listEvents: vi.fn(), addEvent: vi.fn(), deleteEvent: vi.fn(), updateEvent: vi.fn(), eventHistory: vi.fn(),
  listAllEvents: vi.fn(), listExcluded: vi.fn(),
  setPrice: vi.fn(), performance: vi.fn(), importCtm: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ portfolioApi: api }))

import { PortfolioPanel } from '@/components/portfolio/PortfolioPanel'
import { PortfolioTab } from '@/components/portfolio/PortfolioTab'
import { HISTORY_PAGE_SIZE, totalValue, unitPrice } from '@/components/portfolio/TransactionHistory'
import { averageCost, TokenCard } from '@/components/portfolio/TokenCard'

const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString()
const asset = (id: string, name: string, o: Record<string, unknown> = {}) => ({
  id, name, symbol: null, sourceUrl: null, network: null, contractAddress: null, createdAt: '2026-10-16T00:00:00Z', ...o,
})
const pos = (assetId: string, o: Record<string, unknown> = {}) => ({
  assetId, quantity: '0', knownRemainingBasis: '0', basisComplete: true, realizedKnown: '0', realizedComplete: true,
  unresolvedSales: [], soldCount: 0, soldIncompleteCount: 0, price: null, value: null, unrealized: null, ...o,
})
const sum = (positions: unknown[], prices: Record<string, unknown> = {}, o: Record<string, unknown> = {}, root: Record<string, unknown> = {}) => ({
  currency: 'PKR', method: 'FIFO', fx: { usdtPkr: '280' }, fxUnavailableAssets: [], prices, asOf: new Date().toISOString(),
  summary: {
    positions, pricedValue: '0', knownRemainingBasis: '0', knownUnrealized: '0', knownRealized: '0', knownTotalPnl: '0',
    unpricedAssets: [], unknownBasisAssets: [], unresolvedAssets: [], partial: false, ...o,
  },
  ...root,
})
const emptyPerf = {
  currency: 'PKR', from: '2026-01-01T00:00:00Z', to: '2026-10-16T00:00:00Z', fxUnavailableAssets: [], points: [],
  period: { realized: '0', realizedComplete: true, moneyIn: '0', moneyOut: '0', openingsAdded: 0, valueStart: null, valueEnd: null, gain: null, gainUnavailableReason: 'x', returnPct: null, returnMethod: 'MODIFIED_DIETZ' },
}
const noImport = { dryRun: true, created: 0, restored: 0, voided: 0, alreadyImported: 0, attention: [], hasImportedBefore: false, preview: [], skippedForLimit: 0 }

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset())
  api.listAssets.mockResolvedValue([asset('MEC', 'Meta Earth'), asset('SDA', 'Sidra')])
  api.performance.mockResolvedValue(emptyPerf)
  api.importCtm.mockResolvedValue(noImport)
  api.listEvents.mockResolvedValue([])
  api.summary.mockResolvedValue(sum([]))
})

describe('the overview stays plain', () => {
  it('has no Review button, chips or notes about what is missing', async () => {
    api.summary.mockResolvedValue(sum(
      [pos('MEC', { quantity: '10', basisComplete: false, realizedComplete: false }), pos('SDA', { quantity: '5', price: '2', value: '10', unresolvedSales: [{ eventId: 'x', quantity: '2' }] })],
      {},
      { partial: true, pricedValue: '10', unpricedAssets: ['MEC'], unknownBasisAssets: ['MEC', 'SDA'], unresolvedAssets: ['SDA'] },
    ))
    const user = userEvent.setup()
    render(<PortfolioPanel />)
    const card = await screen.findByRole('button', { name: /^Meta Earth/ })
    expect(screen.queryByRole('button', { name: /Review/ })).toBeNull()
    expect(screen.queryByText(/Partial|Unavailable|Earlier history/)).toBeNull()
    await user.click(card)
    expect(await screen.findByRole('button', { name: 'Update price' })).toBeInTheDocument()
    expect(screen.queryByText(/Needs review|earlier history/)).toBeNull()
  })

  it('offers trades that were left out as one small link; unfinished ones do not count', async () => {
    api.importCtm.mockResolvedValue({ ...noImport, attention: [{ reason: 'in_progress', count: 2 }] })
    const { unmount } = render(<PortfolioPanel />)
    await screen.findByRole('button', { name: /^Meta Earth/ })
    await vi.waitFor(() => expect(api.importCtm).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: 'Add missed RupChain trades' })).toBeNull()
    unmount()
  })

  it('shows USDT as USDT with its logo, never as Tether, and leaves look-alikes alone', async () => {
    api.listAssets.mockResolvedValue([asset('U', 'Tether', { symbol: 'USDT', logoUrl: 'https://example.com/wrong.png' }), asset('G', 'Tether Gold', { symbol: 'XAUT' })])
    const { container } = render(<PortfolioPanel />)
    expect(await screen.findByRole('button', { name: 'USDT' })).toBeInTheDocument()
    expect(container.querySelector('img[src="/logos/token/usdt.svg"]')).not.toBeNull()
    expect(screen.queryByText('Tether')).toBeNull()
    expect(screen.getByRole('button', { name: 'Tether Gold (XAUT)' })).toBeInTheDocument()
  })
})

describe('quick record from the overview', () => {
  async function open() {
    const user = userEvent.setup()
    render(<PortfolioPanel />)
    await screen.findByRole('button', { name: /^Meta Earth/ })
    await user.click(screen.getByRole('button', { name: '+ Add record' }))
    await screen.findByRole('dialog', { name: 'Add record' })
    return user
  }

  it('token, amount, rate and day are enough: the total is worked out', async () => {
    api.addEvent.mockResolvedValue({})
    const user = await open()
    await user.selectOptions(screen.getByLabelText('Token'), 'SDA')
    await user.type(screen.getByLabelText('Quantity'), '20')
    await user.type(screen.getByLabelText('Rate per token'), '5.5')
    expect(screen.getByLabelText('Amount paid (PKR)')).toHaveValue('110')
    await user.clear(screen.getByLabelText('Quantity'))
    await user.type(screen.getByLabelText('Quantity'), '40')
    expect(screen.getByLabelText('Amount paid (PKR)')).toHaveValue('220')
    await user.click(screen.getByRole('radio', { name: 'Yesterday' }))
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(api.addEvent).toHaveBeenCalledTimes(1))
    const [id, input] = api.addEvent.mock.calls[0]!
    expect(id).toBe('SDA')
    expect(input).toMatchObject({ type: 'BUY', quantity: '40', consideration: '220', quote: 'PKR' })
    expect(Math.round((Date.now() - Date.parse(input.occurredAt)) / 3_600_000)).toBe(24)
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('a token that is not in the list is added by name, once, even if the first save fails', async () => {
    api.addAsset.mockResolvedValue(asset('NEW', 'Rubi'))
    api.addEvent.mockRejectedValueOnce(new Error('Server is busy')).mockResolvedValue({})
    const user = await open()
    await user.selectOptions(screen.getByLabelText('Token'), 'new')
    await user.type(screen.getByLabelText('Quantity'), '1')
    await user.type(screen.getByLabelText('Rate per token'), '9')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Enter the token name.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Token name'), 'Rubi')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Server is busy')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(api.addEvent).toHaveBeenCalledTimes(2))
    expect(api.addAsset).toHaveBeenCalledTimes(1)
    expect(api.addEvent.mock.calls[1]![0]).toBe('NEW')
  })

  it('typing the name of a token already in the list uses that token', async () => {
    api.addEvent.mockResolvedValue({})
    const user = await open()
    await user.selectOptions(screen.getByLabelText('Token'), 'new')
    await user.type(screen.getByLabelText('Token name'), 'sidra')
    await user.type(screen.getByLabelText('Quantity'), '1')
    await user.type(screen.getByLabelText('Rate per token'), '9')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(api.addEvent).toHaveBeenCalledTimes(1))
    expect(api.addAsset).not.toHaveBeenCalled()
    expect(api.addEvent.mock.calls[0]![0]).toBe('SDA')
  })

  it('selling more than was recorded asks for the buy first, but can still be saved', async () => {
    api.summary.mockResolvedValue(sum([pos('MEC', { quantity: '5', price: '1', value: '5' })]))
    api.addEvent.mockResolvedValue({})
    const user = await open()
    await user.click(screen.getByRole('radio', { name: 'Sell' }))
    await user.type(screen.getByLabelText('Quantity'), '8')
    await user.type(screen.getByLabelText('Amount received (PKR)'), '80')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Your records show 5 held/)).toBeInTheDocument()
    expect(api.addEvent).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Save anyway' }))
    await vi.waitFor(() => expect(api.addEvent).toHaveBeenCalledTimes(1))
  })
})

describe('token cards', () => {
  const priced = (observedAt: string, source?: string) => sum(
    [pos('MEC', { quantity: '60', knownRemainingBasis: '60600', price: '1200', value: '72000', unrealized: '11400' }), pos('SDA')],
    { MEC: { price: '1200', original: '1200', quote: 'PKR', observedAt, ...(source ? { source } : {}) } },
  )

  it('shows quantity, value, profit/loss, average cost and how current the price is', async () => {
    api.summary.mockResolvedValue(priced(iso(0), 'platform'))
    render(<PortfolioPanel />)
    const card = await screen.findByRole('button', { name: /^Meta Earth/ })
    expect(card).toHaveTextContent('60 held')
    expect(card).toHaveTextContent('PKR 72,000.00')
    expect(card).toHaveTextContent('+11,400.00')
    expect(screen.queryByRole('img', { name: /out of date/ })).toBeNull() // a fresh price carries no marker
  })

  it('rows carry no action buttons: everything is done on the token page', async () => {
    api.summary.mockResolvedValue(priced(iso(0)))
    render(<PortfolioPanel />)
    await screen.findByRole('button', { name: /^Meta Earth/ })
    expect(screen.queryByRole('group', { name: /Actions for/ })).toBeNull()
    for (const name of ['Record buy', 'Record sell', 'Add previous holdings', 'History', 'Update price', 'Add price']) {
      expect(screen.queryByRole('button', { name })).toBeNull()
    }
  })

  it('a stale price is flagged on the row', async () => {
    api.summary.mockResolvedValue(priced(iso(15)))
    render(<PortfolioPanel />)
    expect(await screen.findByRole('img', { name: /Price 15 days ago; it may be out of date/ })).toBeInTheDocument()
  })

  it('the token page has one Add record form with a Buy / Sell switch', async () => {
    api.summary.mockResolvedValue(priced(iso(0)))
    const user = userEvent.setup()
    render(<PortfolioPanel />)
    await user.click(await screen.findByRole('button', { name: /^Meta Earth/ }))
    await user.click(await screen.findByRole('button', { name: '+ Add record' }))
    expect(await screen.findByRole('dialog', { name: 'Add record' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Buy' })).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('radio', { name: 'Sell' }))
    expect(screen.getByRole('radio', { name: 'Sell' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByLabelText('Amount received (PKR)')).toBeInTheDocument()
  })

  it('an unknown cost shows no average cost, and unknown profit is not printed as zero', async () => {
    api.summary.mockResolvedValue(sum(
      [pos('MEC', { quantity: '10', basisComplete: false, price: '12', value: '120' })],
      { MEC: { price: '12', original: '12', quote: 'PKR', observedAt: iso(0) } },
    ))
    render(<PortfolioPanel />)
    const card = await screen.findByRole('button', { name: /^Meta Earth/ })
    expect(card).toHaveTextContent('P/L —')
    expect(card).not.toHaveTextContent('Avg cost')
    expect(averageCost({ quantity: '10', basisComplete: false, knownRemainingBasis: '0' } as never)).toBeNull()
    expect(averageCost({ quantity: '0', basisComplete: true, knownRemainingBasis: '0' } as never)).toBeNull()
  })

  it('shows average cost like other amounts: 2 decimals for money-sized, more only for tiny prices', () => {
    expect(averageCost({ quantity: '0.65', basisComplete: true, knownRemainingBasis: '27502000' } as never)).toBe('42,310,769.23')
    expect(averageCost({ quantity: '1000', basisComplete: true, knownRemainingBasis: '50000' } as never)).toBe('50.00')
    expect(averageCost({ quantity: '1000000', basisComplete: true, knownRemainingBasis: '12.34' } as never)).toBe('0.000012')
  })
})

describe('Price used: RupChain price or the price I got', () => {
  const withPlatform = () => sum(
    [pos('MEC', { quantity: '10', knownRemainingBasis: '100', price: '12', value: '120', unrealized: '20' })],
    { MEC: { price: '12', original: '12', quote: 'PKR', observedAt: iso(0), source: 'platform' } },
  )
  async function openBuy() {
    const user = userEvent.setup()
    render(<PortfolioPanel />)
    await user.click(await screen.findByRole('button', { name: /^Meta Earth/ }))
    await user.click(await screen.findByRole('button', { name: '+ Add record' }))
    await screen.findByRole('dialog')
    return user
  }

  it('one tap uses the RupChain price: the amount follows the quantity and is sent as a platform price', async () => {
    api.summary.mockResolvedValue(withPlatform())
    api.addEvent.mockResolvedValue({})
    const user = await openBuy()
    await user.click(screen.getByRole('button', { name: /^Use RupChain price \(PKR 12\)/ }))
    expect(screen.queryByLabelText('Amount paid (PKR)')).toBeNull()
    expect(screen.getByTestId('platform-total')).toHaveTextContent('Enter a quantity')
    await user.type(screen.getByLabelText('Quantity'), '100')
    expect(screen.getByTestId('platform-total')).toHaveTextContent('1,200.00 PKR')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(api.addEvent).toHaveBeenCalledTimes(1))
    expect(api.addEvent.mock.calls[0]![1]).toMatchObject({ type: 'BUY', quantity: '100', consideration: '1200', priceBasis: 'platform' })
  })

  it('starts on the user’s own price and shows the price per token it implies', async () => {
    api.summary.mockResolvedValue(withPlatform())
    api.addEvent.mockResolvedValue({})
    const user = await openBuy()
    await user.type(screen.getByLabelText('Quantity'), '100')
    await user.type(screen.getByLabelText('Amount paid (PKR)'), '1300')
    expect(screen.getByLabelText('Rate per token')).toHaveValue('13')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(api.addEvent).toHaveBeenCalledTimes(1))
    expect(api.addEvent.mock.calls[0]![1]).toMatchObject({ consideration: '1300', priceBasis: 'own' })
  })

  it('the RupChain price is only offered for an entry dated now, in the currency it is quoted in', async () => {
    api.summary.mockResolvedValue(withPlatform())
    const user = await openBuy()
    expect(screen.getByRole('button', { name: /^Use RupChain price/ })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'USDT' }))
    expect(screen.queryByRole('button', { name: /^Use RupChain price/ })).toBeNull()
    await user.click(screen.getByRole('radio', { name: 'PKR' }))
    expect(screen.getByRole('button', { name: /^Use RupChain price/ })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Other date' }))
    fireEvent.change(screen.getByLabelText('Date and time'), { target: { value: '2026-01-01T10:00' } })
    expect(screen.queryByRole('button', { name: /^Use RupChain price/ })).toBeNull()
    expect(screen.getByLabelText('Amount paid (PKR)')).toBeInTheDocument()
  })

  it('when the portfolio is shown in USDT the RupChain price is offered in USDT too (converted at the current rate)', async () => {
    api.summary.mockResolvedValue(sum(
      [pos('MEC', { quantity: '10', knownRemainingBasis: '4', price: '0.04', value: '0.4', unrealized: '0.1' })],
      { MEC: { price: '0.04', original: '12', quote: 'PKR', observedAt: iso(0), source: 'platform' } },
      {}, { currency: 'USDT' },
    ))
    const user = await openBuy()
    expect(screen.getByRole('radio', { name: 'USDT' })).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('button', { name: /^Use RupChain price/ }))
    expect(screen.getByText(/USDT 0.04 per token/)).toBeInTheDocument()
    await user.type(screen.getByLabelText('Quantity'), '100')
    expect(screen.getByTestId('platform-total')).toHaveTextContent('4.00 USDT')
    await user.click(screen.getByRole('radio', { name: 'PKR' }))
    expect(screen.getByText(/PKR 12 per token/)).toBeInTheDocument()
    expect(screen.getByTestId('platform-total')).toHaveTextContent('1,200.00 PKR')
  })

  it('a token with no RupChain price (or a price the user typed) offers no choice and states no basis', async () => {
    api.summary.mockResolvedValue(sum(
      [pos('MEC', { quantity: '10', knownRemainingBasis: '100', price: '12', value: '120', unrealized: '20' })],
      { MEC: { price: '12', original: '12', quote: 'PKR', observedAt: iso(0) } },
    ))
    api.addEvent.mockResolvedValue({})
    const user = await openBuy()
    expect(screen.queryByRole('button', { name: /RupChain price/ })).toBeNull()
    await user.type(screen.getByLabelText('Quantity'), '5')
    await user.type(screen.getByLabelText('Amount paid (PKR)'), '70')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await vi.waitFor(() => expect(api.addEvent).toHaveBeenCalledTimes(1))
    expect(api.addEvent.mock.calls[0]![1]).not.toHaveProperty('priceBasis')
  })

  it('an opening holding never has a price basis', async () => {
    api.summary.mockResolvedValue(withPlatform())
    const user = userEvent.setup()
    render(<PortfolioPanel />)
    await user.click(await screen.findByRole('button', { name: /^Meta Earth/ }))
    await user.click(await screen.findByRole('button', { name: 'More actions' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Add previous holdings' }))
    await screen.findByRole('dialog', { name: 'Add previous holdings' })
    expect(screen.queryByRole('button', { name: /RupChain price/ })).toBeNull()
  })
})

describe('All transactions', () => {
  const row = (o: Record<string, unknown> = {}) => ({
    id: 'e1', assetId: 'MEC', assetName: 'Meta Earth', assetSymbol: null, type: 'BUY', occurredAt: '2026-09-01T10:00:00.000Z', quantity: '100',
    consideration: '100000', fee: '1000', basis: null, zeroCost: false, quote: 'PKR', fxRate: null, fxSource: null, note: null,
    source: 'manual', voided: false, voidReason: null, priceBasis: null, ...o,
  })
  async function open() {
    const user = userEvent.setup()
    render(<PortfolioPanel />)
    await user.click(await screen.findByRole('button', { name: 'Transactions' }))
    return user
  }
  beforeEach(() => {
    api.listAllEvents.mockResolvedValue({ total: 2, items: [row(), row({ id: 'e2', type: 'SELL', quantity: '40', consideration: '52000', fee: '0', source: 'ctm', priceBasis: 'platform' })] })
  })

  it('shows date, token, type, quantity, unit price, fee, total and source', async () => {
    await open()
    const table = await screen.findByRole('table')
    const cols = within(table).getAllByRole('columnheader').map((h) => h.textContent)
    expect(cols).toEqual(['Date', 'Token', 'Type', 'Quantity', 'Unit price', 'Fee', 'Total', 'Source'])
    const buy = within(table).getAllByRole('row')[1]!
    expect(buy).toHaveTextContent('Buy')
    expect(buy).toHaveTextContent('1,000 PKR') // unit price
    expect(buy).toHaveTextContent('1,000.00 PKR') // fee
    expect(buy).toHaveTextContent('101,000.00 PKR') // total = amount + fee
    expect(buy).toHaveTextContent('Entered by me')
    const sell = within(table).getAllByRole('row')[2]!
    expect(sell).toHaveTextContent('1,300 PKR')
    expect(sell).toHaveTextContent('RupChain trade')
    expect(sell).toHaveTextContent('RupChain price')
    expect(api.listAllEvents).toHaveBeenCalledWith({ limit: HISTORY_PAGE_SIZE, offset: 0 })
  })

  it('imported entries that are not counted say why; costs that are not recorded are not shown as zero', async () => {
    api.listAllEvents.mockResolvedValue({ total: 2, items: [
      row({ source: 'ctm', voided: true, voidReason: 'disputed' }),
      row({ id: 'e3', type: 'OPENING', consideration: null, fee: null, basis: null }),
    ] })
    await open()
    const table = await screen.findByRole('table')
    expect(within(table).getByText(/Not counted: in or after a dispute/)).toBeInTheDocument()
    expect(within(table).getByText('Cost not recorded')).toBeInTheDocument()
  })

  it('searching and filtering go to the server, return to the first page, and an empty result says so', async () => {
    const user = await open()
    await screen.findByRole('table')
    api.listAllEvents.mockResolvedValue({ total: 0, items: [] })
    await user.type(screen.getByLabelText('Search by token or note'), 'sid')
    await vi.waitFor(() => expect(api.listAllEvents).toHaveBeenLastCalledWith({ limit: HISTORY_PAGE_SIZE, offset: 0, q: 'sid' }))
    await user.selectOptions(screen.getByLabelText('Type'), 'SELL')
    await user.selectOptions(screen.getByLabelText('Source'), 'ctm')
    await user.selectOptions(screen.getByLabelText('Status'), 'not_counted')
    await vi.waitFor(() => expect(api.listAllEvents).toHaveBeenLastCalledWith({ limit: HISTORY_PAGE_SIZE, offset: 0, q: 'sid', type: 'SELL', source: 'ctm', status: 'not_counted' }))
    expect(await screen.findByText('Nothing matches these filters.')).toBeInTheDocument()
  })

  it('pages through a long history', async () => {
    api.listAllEvents.mockImplementation(async (q: { offset: number }) => ({ total: 60, items: [row({ id: `e${q.offset}` })] }))
    const user = await open()
    expect(await screen.findByText('Showing 1 to 25 of 60')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('Showing 26 to 50 of 60')).toBeInTheDocument()
    await waitFor(() => expect(api.listAllEvents).toHaveBeenLastCalledWith({ limit: HISTORY_PAGE_SIZE, offset: HISTORY_PAGE_SIZE }))
  })

  it('a token name opens that token', async () => {
    const user = await open()
    const table = await screen.findByRole('table')
    await user.click(within(table).getAllByRole('button', { name: 'Meta Earth' })[0]!)
    expect(await screen.findByRole('heading', { name: 'Meta Earth' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Transactions' })).toBeNull()
  })

  it('is not offered where the tracker cannot list across tokens', () => {
    render(<PortfolioTab assets={[asset('MEC', 'Meta Earth') as never]} summary={sum([]) as never} />)
    expect(screen.queryByRole('button', { name: 'Transactions' })).toBeNull()
  })
})

describe('transaction maths (exact decimal, no floats)', () => {
  it('unit price is the recorded total over the quantity', () => {
    expect(unitPrice({ type: 'BUY', quantity: '3', consideration: '10' })).toBe('3.33333333')
    expect(unitPrice({ type: 'SELL', quantity: '40', consideration: '52000' })).toBe('1,300')
    expect(unitPrice({ type: 'OPENING', quantity: '5', consideration: null })).toBeNull()
    expect(unitPrice({ type: 'BUY', quantity: '0', consideration: '10' })).toBeNull()
  })
  it('total adds a buy fee and subtracts a sell fee; an opening shows its cost or nothing', () => {
    expect(totalValue({ type: 'BUY', consideration: '100', fee: '1.5', basis: null, zeroCost: false })).toBe('101.5')
    expect(totalValue({ type: 'SELL', consideration: '100', fee: '1.5', basis: null, zeroCost: false })).toBe('98.5')
    expect(totalValue({ type: 'OPENING', consideration: null, fee: null, basis: '500', zeroCost: false })).toBe('500')
    expect(totalValue({ type: 'OPENING', consideration: null, fee: null, basis: null, zeroCost: false })).toBeNull()
    expect(totalValue({ type: 'OPENING', consideration: null, fee: null, basis: '0', zeroCost: true })).toBe('0')
  })
})

describe('token card profit', () => {
  const card = (o: Record<string, unknown>) => render(<ul><TokenCard asset={asset('a', 'Alpha') as never} position={pos('a', { quantity: '5', soldCount: 1, realizedKnown: '5000', ...o }) as never} price={undefined} shown="PKR" onOpen={() => {}} /></ul>)
  it('includes sales, but shows no number while the cost of what is held is unknown', () => {
    const { unmount } = card({ value: '100', unrealized: '-1000' })
    expect(screen.getByText(/4,000/)).toBeInTheDocument()
    unmount()
    card({ value: '100', unrealized: null })
    expect(screen.queryByText(/5,000/)).toBeNull()
    expect(screen.getByText('P/L —')).toBeInTheDocument()
  })
})
