import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, fireEvent, waitFor, act } from '@testing-library/react'
import type { MarketRow, MarketsOverview } from '@/lib/api'

const getOverview = vi.fn()
const getReference = vi.fn()
vi.mock('@/lib/api', () => ({ marketsApi: { getOverview: (...a: unknown[]) => getOverview(...a), getReference: (...a: unknown[]) => getReference(...a) } }))
vi.mock('next/link', () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }))

import { MarketsTable } from '@/components/markets/MarketsTable'

const NOW = new Date('2026-11-20T10:00:00Z').getTime()
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString()

function row(over: Partial<MarketRow> & { slug: string }): MarketRow {
  return {
    kind: 'ctm', symbol: over.slug.toUpperCase(), name: `${over.slug} token`, logoUrl: null,
    lastPricePkr: 100, lastPriceUsdt: 0.35, buyPricePkr: 99, sellPricePkr: 101, changePercent24h: 1,
    sparkline: [], totalVolumePkr: '1000', totalTrades: 4, lastTradedAt: iso(3_600_000),
    dataSource: 'completed_trades', lowData: false, ...over,
  }
}

const ROWS: MarketRow[] = [
  row({ slug: 'usdt', kind: 'usdt', symbol: 'USDT', name: 'Tether USD', lastPricePkr: 284, totalVolumePkr: null, totalTrades: null }),
  row({ slug: 'aaa', symbol: 'AAA', name: 'Alpha Token', lastPricePkr: 50, totalVolumePkr: '9000', totalTrades: 38, changePercent24h: 3 }),
  row({ slug: 'bbb', symbol: 'BBB', name: 'Beta Token', lastPricePkr: 500, totalVolumePkr: '100', totalTrades: 2, changePercent24h: -1 }),
  row({ slug: 'trx', kind: 'gas', symbol: 'TRX', name: 'Tron', lastPricePkr: 70, totalVolumePkr: null, totalTrades: null, changePercent24h: null, lastTradedAt: iso(120_000), dataSource: 'live_market', buyPricePkr: null, sellPricePkr: null }),
]

const overview = (updatedAt: string, rows = ROWS): MarketsOverview => ({ rows, usdtPkrRate: 284, updatedAt })
const order = () => screen.getAllByRole('link').map((a) => within(a).getAllByText(/^(USDT|AAA|BBB|TRX)$/)[0].textContent)

beforeEach(() => {
  getOverview.mockReset()
  getReference.mockReset().mockResolvedValue({ items: [] })
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
})
afterEach(() => vi.restoreAllMocks())

describe('MarketsTable: filters, search and sort', () => {
  it('keeps the server order by default and links every card to its market', () => {
    render(<MarketsTable initial={overview(iso(10_000))} />)
    expect(order()).toEqual(['USDT', 'AAA', 'BBB', 'TRX'])
    expect(screen.getAllByRole('link')[1]).toHaveAttribute('href', '/markets/aaa')
  })

  it('filters by kind with counts and exposes pressed state', () => {
    render(<MarketsTable initial={overview(iso(10_000))} />)
    expect(screen.getByRole('button', { name: /All\s*4/ })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: /Gas\s*1/ }))
    expect(order()).toEqual(['TRX'])
    fireEvent.click(screen.getByRole('button', { name: /Tokens\s*3/ }))
    expect(order()).toEqual(['USDT', 'AAA', 'BBB'])
    expect(screen.getByRole('button', { name: /Tokens\s*3/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('searches by name and symbol, combines with the filter, and clears with a labelled button', () => {
    render(<MarketsTable initial={overview(iso(10_000))} />)
    const input = screen.getByLabelText('Search tokens by name or symbol') as HTMLInputElement
    fireEvent.change(input, { target: { value: 'alpha' } })
    expect(order()).toEqual(['AAA'])
    fireEvent.change(input, { target: { value: 'trx' } })
    expect(order()).toEqual(['TRX'])
    fireEvent.click(screen.getByRole('button', { name: /Tokens/ }))
    expect(screen.getByText(/match “trx”/)).toBeInTheDocument()
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.change(input, { target: { value: 'beta' } })
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(input.value).toBe('')
    expect(document.activeElement).toBe(input)
    expect(order()).toEqual(['USDT', 'AAA', 'BBB'])
  })

  it('offers "Clear search and filters" from an empty result and restores everything', () => {
    render(<MarketsTable initial={overview(iso(10_000))} />)
    fireEvent.click(screen.getByRole('button', { name: /Gas/ }))
    fireEvent.change(screen.getByLabelText(/Search tokens/), { target: { value: 'zzz' } })
    expect(screen.getByText(/No gas tokens match “zzz”/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }))
    expect(order()).toEqual(['USDT', 'AAA', 'BBB', 'TRX'])
  })

  it('sorts by volume with missing values last in both directions, and returns to default order', () => {
    render(<MarketsTable initial={overview(iso(10_000))} />)
    const select = screen.getByLabelText('Sort')
    fireEvent.change(select, { target: { value: 'volume' } })
    expect(order()).toEqual(['AAA', 'BBB', 'USDT', 'TRX'])
    fireEvent.click(screen.getByRole('button', { name: /Order: highest first/ }))
    expect(order()).toEqual(['BBB', 'AAA', 'USDT', 'TRX'])
    expect(screen.getByRole('button', { name: /Order: lowest first/ })).toBeInTheDocument()
    fireEvent.change(select, { target: { value: 'default' } })
    expect(order()).toEqual(['USDT', 'AAA', 'BBB', 'TRX'])
    expect(screen.queryByRole('button', { name: /Order:/ })).not.toBeInTheDocument()
  })

  it('sort, filter and search work together', () => {
    render(<MarketsTable initial={overview(iso(10_000))} />)
    fireEvent.change(screen.getByLabelText('Sort'), { target: { value: 'price' } })
    fireEvent.click(screen.getByRole('button', { name: /Tokens/ }))
    expect(order()).toEqual(['BBB', 'USDT', 'AAA'])
    fireEvent.change(screen.getByLabelText(/Search tokens/), { target: { value: 'token' } })
    expect(order()).toEqual(['BBB', 'AAA'])
  })

  it('announces the result count once after the user pauses, not per keystroke', async () => {
    render(<MarketsTable initial={overview(iso(10_000))} />)
    const live = () => document.querySelector('p[role=status].sr-only') as HTMLElement
    expect(live()).toHaveTextContent('')
    const input = screen.getByLabelText(/Search tokens/)
    for (const v of ['a', 'al', 'alp']) fireEvent.change(input, { target: { value: v } })
    expect(live()).toHaveTextContent('')
    await waitFor(() => expect(live()).toHaveTextContent('Showing 1 of 4 markets'), { timeout: 3000 })
  })
})

describe('MarketsTable: card content', () => {
  it('shows labelled buy/sell averages, price source and compact activity from existing fields only', () => {
    render(<MarketsTable initial={overview(iso(10_000))} />)
    const aaa = screen.getAllByRole('link')[1]
    expect(within(aaa).getByText('Buy avg')).toBeInTheDocument()
    expect(within(aaa).getByText('Price: RupChain trades')).toBeInTheDocument()
    expect(within(aaa).getByText('Total vol PKR 9K · 38 trades · Last trade 1 h ago')).toBeInTheDocument()
  })

  it('does not invent volume or trades for USDT, and words gas as a price update', () => {
    render(<MarketsTable initial={overview(iso(10_000))} />)
    const [usdt, , , trx] = screen.getAllByRole('link')
    expect(within(usdt).getByText('Last trade 1 h ago')).toBeInTheDocument()
    expect(within(usdt).queryByText(/Total vol|\d+ trades?\b/)).not.toBeInTheDocument()
    expect(within(trx).getByText('Price updated 2 min ago')).toBeInTheDocument()
    expect(within(trx).getByText('Price: External market price')).toBeInTheDocument()
    expect(within(trx).queryByText(/Buy avg|Last trade/)).not.toBeInTheDocument()
  })
})

/** The snapshot time sits behind the "?" (a warning sign once the prices are old). Returns its text. */
const priceTime = () => {
  const name = /When these prices were updated|Prices may be out of date/
  if (!screen.queryByRole('dialog', { name: /./ })) fireEvent.click(screen.getByRole('button', { name }))
  return screen.getByRole('dialog').textContent ?? ''
}

describe('MarketsTable: freshness and polling', () => {
  it('shows the snapshot time and age, and no warning for a fresh snapshot', () => {
    render(<MarketsTable initial={overview(iso(30_000))} />)
    expect(priceTime()).toMatch(/Price snapshot.*\(just now\)/)
    expect(priceTime()).not.toMatch(/out of date|last checked/)
  })

  it('warns when the snapshot is older than five minutes, and for a missing or invalid time says so', () => {
    const { unmount } = render(<MarketsTable initial={overview(iso(10 * 60_000))} />)
    expect(screen.getByRole('button', { name: 'Prices may be out of date' })).toBeInTheDocument()
    expect(priceTime()).toMatch(/These prices may be out of date\./)
    unmount()
    render(<MarketsTable initial={overview('garbage')} />)
    expect(priceTime()).toBe('Snapshot time unavailable')
  })

  describe('with the poll timer', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }))
    afterEach(() => vi.useRealTimers())
    const tick = async () => { await act(async () => { vi.advanceTimersByTime(45_000) }) }

    it('a failed poll keeps the last rows, warns, and never resets freshness; recovery clears it', async () => {
      render(<MarketsTable initial={overview(iso(30_000))} />)
      const before = priceTime()
      getOverview.mockRejectedValueOnce(new Error('offline'))
      await tick()
      await waitFor(() => expect(priceTime()).toMatch(/Couldn’t refresh/))
      expect(order()).toEqual(['USDT', 'AAA', 'BBB', 'TRX'])
      expect(priceTime()).toContain(before)
      expect(priceTime()).not.toMatch(/last checked/)

      getOverview.mockResolvedValueOnce(overview(new Date(NOW).toISOString(), [ROWS[0]]))
      await tick()
      await waitFor(() => expect(screen.queryByText(/Couldn’t refresh/)).not.toBeInTheDocument())
      expect(order()).toEqual(['USDT'])
      expect(priceTime()).toMatch(/last checked/)
    })

    it('polls with an AbortSignal so the API read-cache can never answer in place of the network', async () => {
      render(<MarketsTable initial={overview(iso(30_000))} />)
      getOverview.mockResolvedValue(overview(new Date(NOW).toISOString()))
      await tick()
      expect(getOverview).toHaveBeenCalledWith({ signal: expect.any(AbortSignal) })
    })

    it('aborts an in-flight poll when the page unmounts', async () => {
      const { unmount } = render(<MarketsTable initial={overview(iso(30_000))} />)
      getOverview.mockReturnValue(new Promise(() => {}))
      await tick()
      const signal = getOverview.mock.calls[0][0].signal as AbortSignal
      expect(signal.aborted).toBe(false)
      unmount()
      expect(signal.aborted).toBe(true)
    })

    it('a malformed poll response counts as a failure and keeps the last good rows', async () => {
      render(<MarketsTable initial={overview(iso(30_000))} />)
      getOverview.mockResolvedValueOnce({ nope: true })
      await tick()
      expect(await screen.findByText(/Couldn’t refresh/)).toBeInTheDocument()
      expect(order()).toHaveLength(4)
    })

    it('never moves the list backwards to an older snapshot', async () => {
      render(<MarketsTable initial={overview(iso(30_000))} />)
      getOverview.mockResolvedValueOnce(overview(iso(30 * 60_000), [ROWS[0]]))
      await tick()
      await waitFor(() => expect(priceTime()).toMatch(/last checked/))
      expect(order()).toHaveLength(4)
    })

    it('the stale warning appears by itself as time passes, without a request', async () => {
      render(<MarketsTable initial={overview(iso(4 * 60_000))} />)
      expect(screen.queryByText(/out of date/)).not.toBeInTheDocument()
      ;(Date.now as unknown as ReturnType<typeof vi.fn>).mockReturnValue(NOW + 2 * 60_000)
      getOverview.mockReturnValue(new Promise(() => {})) // never settles: only the clock tick can change the UI
      await act(async () => { vi.advanceTimersByTime(30_000) })
      expect(screen.getByText('These prices may be out of date.')).toBeInTheDocument()
    })
  })
})
