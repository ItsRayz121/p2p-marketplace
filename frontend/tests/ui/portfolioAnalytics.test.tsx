import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const api = vi.hoisted(() => ({
  listAssets: vi.fn(), addAsset: vi.fn(), updateAsset: vi.fn(), summary: vi.fn(),
  listEvents: vi.fn(), addEvent: vi.fn(), deleteEvent: vi.fn(), setPrice: vi.fn(), performance: vi.fn(), importCtm: vi.fn(),
}))
vi.mock('@/lib/api', () => ({ portfolioApi: api }))

import { PortfolioPanel } from '@/components/portfolio/PortfolioPanel'

const asset = { id: 'MEC', name: 'Meta Earth', symbol: null, sourceUrl: null, network: null, contractAddress: null, createdAt: '2026-10-16T00:00:00Z', archivedAt: null }
const pos = (o: Record<string, unknown> = {}) => ({
  assetId: 'MEC', quantity: '60', knownRemainingBasis: '60600', basisComplete: true, realizedKnown: '0', realizedComplete: true,
  unresolvedSales: [], soldCount: 0, soldIncompleteCount: 0, price: null, value: null, unrealized: null, ...o,
})
const summary = (position = pos(), o: Record<string, unknown> = {}) => ({
  currency: 'PKR', method: 'FIFO', fx: { usdtPkr: '280' }, fxUnavailableAssets: [], prices: {}, asOf: '2026-10-16T10:00:00Z',
  summary: {
    positions: [position], pricedValue: '0', knownRemainingBasis: '0', knownUnrealized: '0', knownRealized: '0', knownTotalPnl: '0',
    unpricedAssets: ['MEC'], unknownBasisAssets: [], unresolvedAssets: [], partial: true, ...o,
  },
})
const point = (t: string, o: Record<string, unknown> = {}) => ({ t, costBasis: '60600', realized: '0', value: null, priced: 0, held: 1, complete: true, ...o })
const perf = (points: unknown[], period: Record<string, unknown> = {}) => ({
  currency: 'PKR', from: '2026-01-01T00:00:00.000Z', to: '2026-10-16T00:00:00.000Z', fxUnavailableAssets: [], points,
  period: {
    realized: '0', realizedComplete: true, moneyIn: '0', moneyOut: '0', openingsAdded: 0, valueStart: null, valueEnd: null,
    gain: null, gainUnavailableReason: 'A price is missing at the start or the end of this period.', returnPct: null, returnMethod: 'MODIFIED_DIETZ', ...period,
  },
})

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset())
  api.listAssets.mockResolvedValue([asset])
  api.summary.mockResolvedValue(summary())
  api.listEvents.mockResolvedValue([])
  api.importCtm.mockResolvedValue({ dryRun: true, created: 0, restored: 0, voided: 0, alreadyImported: 0, attention: [], hasImportedBefore: false, preview: [], skippedForLimit: 0 })
})

describe('the metrics use plain, exact names', () => {
  it('shows what was bought, sold and earned in the period', async () => {
    api.performance.mockResolvedValue(perf([point('2026-01-01T00:00:00Z'), point('2026-10-16T00:00:00Z')]))
    render(<PortfolioPanel />)
    for (const label of ['Bought', 'Sold', 'Profit from sales']) expect(await screen.findByText(label)).toBeInTheDocument()
  })

  it('leaves out a result that is not known instead of printing zero', async () => {
    api.performance.mockResolvedValue(perf([point('2026-01-01T00:00:00Z')], { realized: '0', realizedComplete: false }))
    render(<PortfolioPanel />)
    await screen.findByText('Bought')
    expect(screen.queryByText('Profit from sales')).toBeNull()
  })

  it('shows the known part of partly known sales, with the caveat in its tip', async () => {
    api.performance.mockResolvedValue(perf([point('2026-01-01T00:00:00Z')], { realized: '300', realizedComplete: false }))
    render(<PortfolioPanel />)
    expect(await screen.findByText('PKR +300.00')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'About Profit from sales' }))
    expect(screen.getByText(/cost is not recorded are left out/)).toBeInTheDocument()
  })

  it('a period with no sales at all is a genuine zero', async () => {
    api.performance.mockResolvedValue(perf([point('2026-01-01T00:00:00Z')], { realized: '0', realizedComplete: true }))
    render(<PortfolioPanel />)
    await screen.findByText('Bought')
    expect(screen.getAllByText('PKR 0.00').length).toBeGreaterThan(0)
  })
})

describe('a chart with nothing to draw is left out', () => {
  it('held but never priced: no value chart and no explanation of what is missing', async () => {
    api.performance.mockResolvedValue(perf([point('2026-01-01T00:00:00Z'), point('2026-10-16T00:00:00Z')]))
    render(<PortfolioPanel />)
    await screen.findByText('Bought')
    expect(screen.queryByText('Portfolio Value Over Time')).toBeNull()
    expect(screen.queryByText(/No prices were recorded|Unavailable/)).toBeNull()
  })

  it('nothing known at all: the whole section is hidden', async () => {
    api.performance.mockResolvedValue(perf([point('2026-01-01T00:00:00Z', { held: 0, costBasis: '0' })]))
    render(<PortfolioPanel />)
    await vi.waitFor(() => expect(api.performance).toHaveBeenCalled())
    await vi.waitFor(() => expect(screen.queryByRole('heading', { name: 'Performance' })).toBeNull())
  })

  it('a shorter period with nothing in it says so and keeps the period choice', async () => {
    api.performance.mockResolvedValueOnce(perf([point('2026-01-01T00:00:00Z')])).mockResolvedValue(perf([]))
    const user = userEvent.setup()
    render(<PortfolioPanel />)
    await screen.findByText('Bought')
    await user.click(screen.getByRole('radio', { name: '7D' }))
    expect(await screen.findByText('Nothing recorded in this period.')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'All time' })).toBeInTheDocument()
  })
})

describe('charts are described in text (the table control is gone)', () => {
  it('has no "View the data as a table" control and gives screen readers the facts as text', async () => {
    api.performance.mockResolvedValue(perf([
      point('2026-01-01T00:00:00Z', { costBasis: '100', realized: '0' }),
      point('2026-01-02T00:00:00Z', { costBasis: null, realized: '5' }),
    ]))
    const { container } = render(<PortfolioPanel />)
    await screen.findAllByText('Cost and Realized Profit Over Time')
    expect(screen.queryByText('View the data as a table')).toBeNull()
    expect(container.querySelector('table caption')).toBeNull()
    const desc = [...container.querySelectorAll('svg[role="img"] desc')].map((d) => d.textContent ?? '')
    expect(desc.some((t) => /known value/.test(t) && /unknown value/.test(t))).toBe(true)
  })
})
