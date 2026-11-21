import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { listLive, changedAdIds, mergePolledPage, LIST_STALE_AFTER_MS } from '@/lib/listLive'
import { ListingsLiveStatus } from '@/components/marketplace/ListingsLiveStatus'

afterEach(cleanup)

describe('listLive state', () => {
  const t0 = 1_000_000
  it('is ok right after a good response and stale only once a poll cycle or three are missed', () => {
    expect(listLive({ lastOkAt: t0, now: t0 + 5_000, failed: false, offline: false })).toEqual({ state: 'ok', ago: 'just now' })
    expect(listLive({ lastOkAt: t0, now: t0 + LIST_STALE_AFTER_MS - 1, failed: false, offline: false }).state).toBe('ok')
    expect(listLive({ lastOkAt: t0, now: t0 + LIST_STALE_AFTER_MS, failed: false, offline: false })).toEqual({ state: 'stale', ago: '1 min ago' })
  })

  it('never claims ok before the first successful check', () => {
    expect(listLive({ lastOkAt: null, now: t0, failed: false, offline: false })).toEqual({ state: 'stale', ago: null })
  })

  it('offline beats failed beats stale, and the last good time is preserved', () => {
    const base = { lastOkAt: t0, now: t0 + 10 * 60_000 }
    expect(listLive({ ...base, failed: true, offline: true }).state).toBe('offline')
    expect(listLive({ ...base, failed: true, offline: false })).toEqual({ state: 'failed', ago: '10 min ago' })
  })

  it('a clock earlier than the check time clamps to just now instead of going negative', () => {
    expect(listLive({ lastOkAt: t0, now: t0 - 60_000, failed: false, offline: false }).ago).toBe('just now')
  })
})

describe('changedAdIds', () => {
  const ad = (id: string, price = '280', availableAmount = '100') => ({ id, price, availableAmount })
  it('flags only rows already shown whose price or available amount really changed', () => {
    const prev = [ad('a'), ad('b'), ad('c')]
    const next = [ad('a'), ad('b', '281'), ad('c', '280', '90'), ad('new', '999')]
    expect([...changedAdIds(prev, next)].sort()).toEqual(['b', 'c'])
  })
  it('treats numerically equal strings as unchanged ("280" vs "280.00")', () => {
    expect(changedAdIds([ad('a', '280')], [ad('a', '280.00', '100.000')]).size).toBe(0)
  })
  it('nothing changed, nothing flagged', () => {
    expect(changedAdIds([ad('a')], [ad('a')]).size).toBe(0)
  })
})

describe('mergePolledPage', () => {
  const rows = (...ids: string[]) => ids.map((id) => ({ id }))
  it('replaces the list when only the first page is loaded', () => {
    expect(mergePolledPage(rows('1', '2'), rows('2', '3'), 3)).toEqual(rows('2', '3'))
  })
  it('keeps rows loaded by "Load more" and does not duplicate ones now on page 1', () => {
    const prev = rows('1', '2', '3', '4', '5') // page size 3: 4 and 5 came from page 2
    const fresh = rows('1', '5', '2')
    expect(mergePolledPage(prev, fresh, 3).map((r) => r.id)).toEqual(['1', '5', '2', '4'])
  })
})

describe('ListingsLiveStatus', () => {
  it('renders nothing visible when healthy, but keeps a persistent empty status region', () => {
    render(<ListingsLiveStatus live={{ state: 'ok', ago: 'just now' }} onRetry={() => {}} retrying={false} />)
    expect(screen.getByRole('status')).toHaveTextContent('')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('announces the fixed sentence only; the changing time is outside the live region', () => {
    const { rerender } = render(<ListingsLiveStatus live={{ state: 'failed', ago: '2 min ago' }} onRetry={() => {}} retrying={false} />)
    const region = screen.getByRole('status')
    expect(region).toHaveTextContent("Couldn't refresh listings")
    expect(region.textContent).not.toMatch(/min ago/)
    expect(screen.getByText(/Last checked 2 min ago/)).toBeInTheDocument()
    // a later tick changes only the visible time, not the announced text
    const before = region.textContent
    rerender(<ListingsLiveStatus live={{ state: 'failed', ago: '3 min ago' }} onRetry={() => {}} retrying={false} />)
    expect(screen.getByRole('status').textContent).toBe(before)
    expect(screen.getByText(/Last checked 3 min ago/)).toBeInTheDocument()
  })

  it('offline has no Retry (nothing to retry yet) and stale/failed do', () => {
    const { rerender } = render(<ListingsLiveStatus live={{ state: 'offline', ago: null }} onRetry={() => {}} retrying={false} />)
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull()
    rerender(<ListingsLiveStatus live={{ state: 'stale', ago: '2 min ago' }} onRetry={() => {}} retrying={false} />)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  it('Retry calls back once, and is inert while a retry is running (aria-disabled keeps focus)', () => {
    const onRetry = vi.fn()
    const { rerender } = render(<ListingsLiveStatus live={{ state: 'failed', ago: '1 min ago' }} onRetry={onRetry} retrying={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)
    rerender(<ListingsLiveStatus live={{ state: 'failed', ago: '1 min ago' }} onRetry={onRetry} retrying />)
    const busy = screen.getByRole('button', { name: 'Checking…' })
    expect(busy).toHaveAttribute('aria-disabled', 'true')
    fireEvent.click(busy)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
