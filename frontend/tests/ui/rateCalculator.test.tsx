import { StrictMode } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react'
import { rateFreshness, RATE_STALE_AFTER_MS } from '@/lib/rateFreshness'

const get = vi.fn()
vi.mock('@/lib/api', () => ({ api: { get: (...a: unknown[]) => get(...a) } }))

import { RateCalculator } from '@/app/_components/home/RateCalculator'

const NOW = new Date('2026-11-20T10:00:00Z').getTime()

function summary(updatedAt: string) {
  return {
    usdt: { buyRatePkr: 280, sellRatePkr: 284, buyListingCount: 3, sellListingCount: 4 },
    communityTokens: [],
    gasFees: [],
    updatedAt,
  }
}

describe('rateFreshness', () => {
  it('labels age and flips to stale exactly at the threshold', () => {
    expect(rateFreshness(new Date(NOW - 10_000).toISOString(), NOW)).toEqual({ ago: 'just now', stale: false })
    expect(rateFreshness(new Date(NOW - 3 * 60_000).toISOString(), NOW)).toEqual({ ago: '3 min ago', stale: false })
    expect(rateFreshness(new Date(NOW - RATE_STALE_AFTER_MS).toISOString(), NOW)?.stale).toBe(true)
    expect(rateFreshness(new Date(NOW - 125 * 60_000).toISOString(), NOW)?.ago).toBe('2 h ago')
  })
  it('never claims freshness for a missing or garbage timestamp, and clamps clock skew', () => {
    expect(rateFreshness(undefined, NOW)).toBeNull()
    expect(rateFreshness('nope', NOW)).toBeNull()
    expect(rateFreshness(new Date(NOW + 60_000).toISOString(), NOW)).toEqual({ ago: 'just now', stale: false })
  })
})

// The calculator opens on community tokens; these tests use the USDT tab.
const openUsdt = () => fireEvent.click(screen.getByRole('button', { name: /USDT Marketplace/ }))

describe('RateCalculator', () => {
  it('opens on community tokens, then gas, then USDT', () => {
    get.mockReturnValue(new Promise(() => {}))
    render(<RateCalculator />)
    const tabs = screen.getByRole('group', { name: 'Calculator type' }).querySelectorAll('button')
    expect([...tabs].map((t) => t.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false'])
    expect(tabs[0]).toHaveTextContent('Community Tokens')
    expect(tabs[2]).toHaveTextContent('USDT Marketplace')
  })

  beforeEach(() => {
    get.mockReset()
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
  })
  afterEach(() => vi.restoreAllMocks())

  it('shows the server timestamp, links labels to inputs and exposes pressed state', async () => {
    get.mockResolvedValue(summary(new Date(NOW - 20_000).toISOString()))
    render(<RateCalculator />)
    openUsdt()
    expect(await screen.findByText(/Rates as of/)).toBeInTheDocument()
    expect(screen.getByText(/just now/)).toBeInTheDocument()
    expect(screen.queryByText(/out of date/)).not.toBeInTheDocument()
    // label is programmatically tied to the input
    expect(screen.getByLabelText('You enter')).toBeInstanceOf(HTMLInputElement)
    // the active side/unit buttons report their state
    expect(screen.getByRole('button', { name: 'Buy' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Sell' })).toHaveAttribute('aria-pressed', 'false')
    // no decorative "live" pulse on a snapshot
    expect(document.querySelector('.animate-pulse')).toBeNull()
  })

  it('warns when the snapshot is old instead of implying it is live', async () => {
    get.mockResolvedValue(summary(new Date(NOW - 10 * 60_000).toISOString()))
    render(<RateCalculator />)
    openUsdt()
    expect(await screen.findByText(/may be out of date/)).toBeInTheDocument()
  })

  it('does not fabricate a time when the API timestamp is invalid', async () => {
    get.mockResolvedValue(summary('garbage'))
    render(<RateCalculator />)
    openUsdt()
    expect(await screen.findByText(/Rate time unavailable/)).toBeInTheDocument()
    expect(screen.queryByText(/Rates as of/)).not.toBeInTheDocument()
  })

  it('refresh keeps what the user typed and shows the new snapshot', async () => {
    get.mockResolvedValueOnce(summary(new Date(NOW - 10 * 60_000).toISOString()))
    render(<RateCalculator />)
    openUsdt()
    const input = (await screen.findByLabelText('You enter')) as HTMLInputElement
    fireEvent.change(input, { target: { value: '100' } })
    expect(screen.getByText('PKR 28,400')).toBeInTheDocument()

    get.mockResolvedValueOnce({ ...summary(new Date(NOW).toISOString()), usdt: { buyRatePkr: 290, sellRatePkr: 300, buyListingCount: 1, sellListingCount: 1 } })
    fireEvent.click(screen.getByRole('button', { name: 'Refresh rates' }))
    await waitFor(() => expect(screen.getByText('PKR 30,000')).toBeInTheDocument())
    expect((screen.getByLabelText('You enter') as HTMLInputElement).value).toBe('100')
    expect(screen.queryByText(/out of date/)).not.toBeInTheDocument()
  })

  it('a failed refresh keeps the last rates, flags them stale and announces the failure', async () => {
    get.mockResolvedValueOnce(summary(new Date(NOW).toISOString()))
    render(<RateCalculator />)
    openUsdt()
    await screen.findByLabelText('You enter')
    get.mockRejectedValueOnce(new Error('offline'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh rates' }))
    })
    expect(await screen.findByRole('alert')).toHaveTextContent(/last rates we loaded/)
    expect(screen.getByText(/may be out of date/)).toBeInTheDocument()
    expect(screen.getByLabelText('You enter')).toBeInTheDocument()
  })

  it('an older, slower response can never overwrite a newer one', async () => {
    // StrictMode mounts the effect twice, so two initial requests are in flight.
    let resolveOld!: (v: unknown) => void
    get.mockImplementationOnce(() => new Promise((r) => { resolveOld = r }))
    get.mockResolvedValueOnce({ ...summary(new Date(NOW).toISOString()), usdt: { buyRatePkr: 290, sellRatePkr: 300, buyListingCount: 1, sellListingCount: 1 } })
    render(<StrictMode><RateCalculator /></StrictMode>)
    openUsdt()
    const input = (await screen.findByLabelText('You enter')) as HTMLInputElement
    fireEvent.change(input, { target: { value: '100' } })
    expect(screen.getByText('PKR 30,000')).toBeInTheDocument()
    await act(async () => {
      resolveOld({ ...summary(new Date(NOW - 60 * 60_000).toISOString()), usdt: { buyRatePkr: 1, sellRatePkr: 2, buyListingCount: 1, sellListingCount: 1 } })
    })
    expect(screen.getByText('PKR 30,000')).toBeInTheDocument()
    expect(screen.queryByText(/out of date/)).not.toBeInTheDocument()
  })

  it('turns stale on its own while the page stays open, without refetching', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    try {
      get.mockResolvedValue(summary(new Date(NOW - 4 * 60_000).toISOString()))
      render(<RateCalculator />)
      openUsdt()
      await screen.findByLabelText('You enter')
      expect(screen.queryByText(/out of date/)).not.toBeInTheDocument()
      ;(Date.now as unknown as ReturnType<typeof vi.fn>).mockReturnValue(NOW + 2 * 60_000)
      await act(async () => { vi.advanceTimersByTime(30_000) })
      expect(screen.getByText(/may be out of date/)).toBeInTheDocument()
      expect(get).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('treats a far-future timestamp as just now rather than showing a negative age', async () => {
    get.mockResolvedValue(summary(new Date(NOW + 3 * 3_600_000).toISOString()))
    render(<RateCalculator />)
    openUsdt()
    expect(await screen.findByText(/just now/)).toBeInTheDocument()
  })

  it('announces a typed estimate once after the user pauses, not on every keystroke', async () => {
    get.mockResolvedValue(summary(new Date(NOW).toISOString()))
    render(<RateCalculator />)
    openUsdt()
    const input = await screen.findByLabelText('You enter')
    const live = () => document.querySelector('p[role=status].sr-only') as HTMLElement
    for (const v of ['1', '15', '150']) fireEvent.change(input, { target: { value: v } })
    expect(live()).toHaveTextContent('')
    await waitFor(() => expect(live()).toHaveTextContent('PKR 42,600'), { timeout: 3000 })
    expect(live().textContent).not.toMatch(/PKR 284\b|PKR 4,260/)
  })

  it('keeps keyboard focus on Refresh while loading and sends only one request for repeated activation', async () => {
    get.mockResolvedValueOnce(summary(new Date(NOW).toISOString()))
    render(<RateCalculator />)
    openUsdt()
    await screen.findByLabelText('You enter')
    let resolve!: (v: unknown) => void
    get.mockImplementationOnce(() => new Promise((r) => { resolve = r }))
    const btn = screen.getByRole('button', { name: 'Refresh rates' })
    btn.focus()
    fireEvent.click(btn)
    fireEvent.click(btn)
    expect(btn).toHaveAttribute('aria-disabled', 'true')
    expect(btn).not.toBeDisabled()
    expect(document.activeElement).toBe(btn)
    expect(get).toHaveBeenCalledTimes(2) // initial load + exactly one refresh
    await act(async () => { resolve(summary(new Date(NOW).toISOString())) })
    expect(btn).toHaveAttribute('aria-disabled', 'false')
  })

  it('shows an alert with a working Retry when the first load fails', async () => {
    get.mockRejectedValueOnce(new Error('boom'))
    render(<RateCalculator />)
    openUsdt()
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn.t load live rates/)
    get.mockResolvedValueOnce(summary(new Date(NOW).toISOString()))
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }))
    expect(await screen.findByLabelText('You enter')).toBeInTheDocument()
  })
})
