import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { listLive, changedAdIds, mergePolledPage, addFailure, NO_FAILURES } from '@/lib/listLive'
import { ListingsLiveStatus } from '@/components/marketplace/ListingsLiveStatus'

afterEach(cleanup)

describe('listLive state', () => {
  const t0 = 1_000_000
  const live = (over = {}) => listLive({ lastOkAt: t0, now: t0, failures: 0, offline: false, ...over })
  it('says nothing because of age alone, or while the first refresh is still running', () => {
    expect(live({ now: t0 + 60 * 60_000 })).toEqual({ state: 'ok', ago: '1 h ago' })
    expect(live({ lastOkAt: null })).toEqual({ state: 'ok', ago: null })
  })

  it('speaks up only after three failed refreshes in a row, or when offline', () => {
    expect(live({ failures: 2 }).state).toBe('ok')
    expect(live({ failures: 3, now: t0 + 10 * 60_000 })).toEqual({ state: 'failed', ago: '10 min ago' })
    expect(live({ failures: 3, offline: true }).state).toBe('offline')
  })

  it('counts failures that happen together once', () => {
    let f = addFailure(NO_FAILURES, t0)
    f = addFailure(addFailure(f, t0 + 50), t0 + 900)
    expect(f.count).toBe(1)
    expect(addFailure(addFailure(f, t0 + 30_000), t0 + 60_000).count).toBe(3)
  })

  it('a clock earlier than the check time clamps to just now instead of going negative', () => {
    expect(live({ now: t0 - 60_000 }).ago).toBe('just now')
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
    expect(document.body.textContent).not.toMatch(/out of date/)
    expect(region.textContent).not.toMatch(/min ago/)
    expect(screen.getByText(/Last checked 2 min ago/)).toBeInTheDocument()
    // a later tick changes only the visible time, not the announced text
    const before = region.textContent
    rerender(<ListingsLiveStatus live={{ state: 'failed', ago: '3 min ago' }} onRetry={() => {}} retrying={false} />)
    expect(screen.getByRole('status').textContent).toBe(before)
    expect(screen.getByText(/Last checked 3 min ago/)).toBeInTheDocument()
  })

  it('offline has no Retry (nothing to retry yet) and failed does', () => {
    const { rerender } = render(<ListingsLiveStatus live={{ state: 'offline', ago: null }} onRetry={() => {}} retrying={false} />)
    expect(screen.queryByRole('button', { name: /retry/i })).toBeNull()
    rerender(<ListingsLiveStatus live={{ state: 'failed', ago: '2 min ago' }} onRetry={() => {}} retrying={false} />)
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
