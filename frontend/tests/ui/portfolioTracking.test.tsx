import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const api = vi.hoisted(() => ({
  listAssets: vi.fn(), addAsset: vi.fn(), updateAsset: vi.fn(), summary: vi.fn(),
  listEvents: vi.fn(), addEvent: vi.fn(), deleteEvent: vi.fn(), updateEvent: vi.fn(), eventHistory: vi.fn(),
  listAllEvents: vi.fn(), listExcluded: vi.fn(), archive: vi.fn(),
  setPrice: vi.fn(), performance: vi.fn(), importCtm: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ portfolioApi: api }))

import { PortfolioPanel } from '@/components/portfolio/PortfolioPanel'

const asset = (id: string, name: string, o: Record<string, unknown> = {}) => ({
  id, name, symbol: null, sourceUrl: null, network: null, contractAddress: null, createdAt: '2026-10-16T00:00:00Z', archivedAt: null, ...o,
})
const pos = (assetId: string, o: Record<string, unknown> = {}) => ({
  assetId, quantity: '0', knownRemainingBasis: '0', basisComplete: true, realizedKnown: '0', realizedComplete: true,
  unresolvedSales: [], soldCount: 0, soldIncompleteCount: 0, price: null, value: null, unrealized: null, ...o,
})
const NAMES = ['MEC (Meta Earth)', 'Sidra Chain', 'InterLink Token', 'RUBI', 'VeryChat', 'Deltix Network', 'Tether USDT']
const IDS = ['MEC', 'SDA', 'ITL', 'RUBI', 'VERY', 'DLTX', 'USDT']
const tracking = { version: 1, startedAt: '2026-10-18T06:00:00Z', timezone: 'Asia/Karachi', startedToday: true, openingMarketValue: '23741.54' }

// The screenshot's portfolio: seven tokens, MEC with nothing held.
const held = (id: string, i: number) => pos(id, { quantity: String(10 + i), value: String(1000 + i), price: '100', unrealized: '5' })
const sum = (currency: 'PKR' | 'USDT' = 'PKR', root: Record<string, unknown> = {}) => ({
  currency, method: 'FIFO', fx: { usdtPkr: '280' }, fxUnavailableAssets: [], asOf: '2026-10-18T09:00:00Z',
  prices: Object.fromEntries(IDS.map((id) => [id, { price: '100', original: '100', quote: 'PKR', observedAt: '2026-10-18T05:00:00Z', source: 'platform' }])),
  summary: {
    positions: IDS.map((id, i) => (id === 'MEC' ? pos('MEC') : held(id, i))),
    pricedValue: '23741.54', knownRemainingBasis: '0', knownUnrealized: '30', knownRealized: '0', knownTotalPnl: '30',
    unpricedAssets: [], unknownBasisAssets: [], unresolvedAssets: [], partial: false,
  },
  assetsHeld: 6, tracking, ...root,
})
const perf = (o: Record<string, unknown> = {}) => ({
  currency: 'PKR', from: '2026-10-18T06:00:00.000Z', to: '2026-10-18T09:00:00.000Z', fxUnavailableAssets: [],
  points: [{ t: '2026-10-18T09:00:00.000Z', costBasis: '20000', realized: '0', value: '23741.54', priced: 6, held: 6, complete: true }],
  period: { realized: '0', realizedComplete: true, moneyIn: '0', moneyOut: '0', openingsAdded: 0, valueStart: '23741.54', valueEnd: '23741.54', gain: '0', gainUnavailableReason: null, returnPct: '0', returnMethod: 'MODIFIED_DIETZ' },
  tracking: { ...tracking, observations: 1 }, ...o,
})
const noImport = { dryRun: true, created: 0, restored: 0, voided: 0, alreadyImported: 0, attention: [], hasImportedBefore: false, preview: [], skippedForLimit: 0 }

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset())
  api.listAssets.mockResolvedValue(IDS.map((id, i) => asset(id, NAMES[i]!)))
  api.summary.mockImplementation(async (c: 'PKR' | 'USDT' = 'PKR') => sum(c))
  api.performance.mockResolvedValue(perf())
  api.importCtm.mockResolvedValue(noImport)
  api.listEvents.mockResolvedValue([])
  api.listAllEvents.mockResolvedValue({ total: 0, items: [] })
  api.archive.mockResolvedValue({ period: null })
})

const assetsHeldValue = () => within(screen.getByText('Assets Held').closest('div')!.parentElement!).getByText(/^\d+$/).textContent

describe('assets held follows one rule: a positive balance', () => {
  it('shows 6 for seven cards when one holds nothing, and moves that one under "Not currently held"', async () => {
    render(<PortfolioPanel />)
    await screen.findByText('Holdings')
    expect(assetsHeldValue()).toBe('6')
    const notHeld = screen.getByRole('heading', { name: 'Not currently held' }).parentElement!
    expect(within(notHeld).getByRole('button', { name: 'MEC (Meta Earth)' })).toBeInTheDocument()
    expect(within(notHeld).getByText('Not held')).toBeInTheDocument()
    expect(within(notHeld).queryByText(/PKR 0\.00/)).toBeNull() // no "PKR 0.00" for something not held
    // the six held ones are in the main list
    const cards = screen.getAllByRole('button', { name: /Sidra Chain|InterLink Token|RUBI|VeryChat|Deltix Network|USDT/ }).filter((b) => b.getAttribute('role') !== 'radio')
    expect(cards).toHaveLength(6)
  })
  it('the count is the same in PKR and USDT, and so are the quantities', async () => {
    const user = userEvent.setup()
    render(<PortfolioPanel />)
    await screen.findByText('Holdings')
    expect(assetsHeldValue()).toBe('6')
    const before = screen.getAllByText(/ held$/).map((n) => n.textContent)
    await user.click(screen.getByRole('radio', { name: 'USDT' }))
    await screen.findAllByText(/USDT 1,0/)
    expect(api.summary).toHaveBeenLastCalledWith('USDT')
    expect(assetsHeldValue()).toBe('6')
    expect(screen.getAllByText(/ held$/).map((n) => n.textContent)).toEqual(before)
  })
  it('falls back to counting positive balances when the server did not send a count (older data)', async () => {
    api.summary.mockResolvedValue(sum('PKR', { assetsHeld: undefined }))
    render(<PortfolioPanel />)
    await screen.findByText('Holdings')
    expect(assetsHeldValue()).toBe('6')
  })
})

describe('the chart after tracking started', () => {
  it('shows the title, a single clear observation, and no table control', async () => {
    render(<PortfolioPanel />)
    expect((await screen.findAllByText('Portfolio Value Over Time')).length).toBeGreaterThan(0)
    expect(screen.getByText(/The chart fills in as new values are recorded/)).toBeInTheDocument()
    expect(screen.queryByText('View the data as a table')).toBeNull()
    expect(screen.getByRole('radio', { name: 'Since start' })).toBeInTheDocument()
    expect(screen.getByText('Change since start')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'About these numbers' }))
    expect(screen.getByText(/tracking since/i)).toBeInTheDocument()
  })
  it('an unknown gain is left out instead of showing a number', async () => {
    api.performance.mockResolvedValue(perf({ period: { realized: '0', realizedComplete: true, moneyIn: '0', moneyOut: '0', openingsAdded: 0, valueStart: null, valueEnd: '1', gain: null, gainUnavailableReason: 'A valid price was missing for at least one token on the day tracking started, so the starting value is not known.', returnPct: null, returnMethod: 'MODIFIED_DIETZ' } }))
    render(<PortfolioPanel />)
    await screen.findAllByText('Portfolio Value Over Time')
    expect(screen.queryByText(/Change since start|Unavailable/)).toBeNull()
  })
  it('a range with no observations draws no chart and is not an error', async () => {
    api.performance.mockResolvedValue(perf({ points: [] }))
    render(<PortfolioPanel />)
    await screen.findByText('Change since start')
    expect(screen.queryByText('Portfolio Value Over Time')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })
  it('the chart starts open and folds away from its title', async () => {
    render(<PortfolioPanel />)
    const toggle = await screen.findByRole('button', { name: 'Portfolio Value Over Time' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('img', { name: 'Portfolio Value Over Time' })).toBeNull()
  })
  it('the chart still works in the old way for a portfolio with no tracking period yet', async () => {
    api.summary.mockResolvedValue(sum('PKR', { tracking: null }))
    api.performance.mockResolvedValue(perf({ tracking: undefined }))
    render(<PortfolioPanel />)
    expect((await screen.findAllByText('Portfolio Value Over Time')).length).toBeGreaterThan(0)
    expect(screen.getByRole('radio', { name: 'All time' })).toBeInTheDocument()
    expect(screen.queryByText('Change since start')).toBeNull()
  })
})

describe('a token carried into tracking', () => {
  it('starts with read-only opening holdings and says nothing about earlier history', async () => {
    api.listEvents.mockResolvedValue([{
      id: 'open:h1', assetId: 'SDA', type: 'OPENING', occurredAt: '2026-10-18T06:00:00Z', quantity: '199', consideration: null, fee: null, basis: '2200', zeroCost: false,
      quote: 'PKR', fxRate: null, fxSource: null, note: null, source: 'baseline', voided: false, voidReason: null, archived: false,
    }])
    const user = userEvent.setup()
    render(<PortfolioPanel />)
    await user.click(await screen.findByRole('button', { name: 'Sidra Chain' }))
    expect(await screen.findByText('Opening holdings')).toBeInTheDocument()
    const row = screen.getByText('Opening holdings').closest('tr')!
    expect(within(row).getByText('Read-only')).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: /Edit|Remove/ })).toBeNull()
    expect(screen.queryByText(/earlier history|tracking started/i)).toBeNull()
  })
})
