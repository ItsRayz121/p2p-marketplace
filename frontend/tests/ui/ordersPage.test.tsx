import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const api = vi.hoisted(() => ({ getMyTrades: vi.fn() }))
const push = vi.hoisted(() => vi.fn())
const toastError = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), tradesApi: api }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }))
vi.mock('@/lib/toast', () => ({ toast: { error: toastError, success: vi.fn() } }))
vi.mock('@/lib/swrCache', async (orig) => ({ ...(await orig<typeof import('@/lib/swrCache')>()), swrGet: () => undefined, swrSet: () => {} }))

import OrdersPage from '@/app/(platform)/orders/page'

const trade = (i: number, over: Record<string, unknown> = {}) => ({
  id: `t${i}`, buyerId: i % 2 ? 'me' : 'other', sellerId: i % 2 ? 'other' : 'me', status: 'crypto_released', coin: 'USDT',
  amount: '10', price: '280', fiatAmount: '2800', createdAt: '2026-10-01T00:00:00Z',
  buyer: { id: 'b', username: `buyer${i}`, fullName: null, avatarUrl: null }, seller: { id: 's', username: `seller${i}`, fullName: `Seller ${i}`, avatarUrl: null },
  ...over,
})
const rows = (n: number, from = 1) => Array.from({ length: n }, (_, k) => trade(from + k))

beforeEach(() => { api.getMyTrades.mockReset(); push.mockReset(); toastError.mockReset() })
afterEach(cleanup)

describe('orders list', () => {
  it('the error screen clears once a later fetch (new filter) succeeds', async () => {
    const user = userEvent.setup()
    api.getMyTrades.mockRejectedValueOnce(new Error('Network down'))
    render(<OrdersPage />)
    expect(await screen.findByText('Network down')).toBeInTheDocument()
    api.getMyTrades.mockResolvedValue({ trades: rows(2), total: 2 })
    await user.click(screen.getByRole('button', { name: 'Completed' }))
    await waitFor(() => expect(screen.queryByText('Network down')).toBeNull())
    expect(screen.getAllByText(/2 total orders/)).toHaveLength(1)
  })

  it('a failed "Load more" keeps the orders on screen, tells the user, and lets them retry', async () => {
    const user = userEvent.setup()
    api.getMyTrades.mockResolvedValueOnce({ trades: rows(20), total: 25 })
    render(<OrdersPage />)
    const more = await screen.findByRole('button', { name: 'Load more' })
    api.getMyTrades.mockRejectedValueOnce(new Error('Timed out'))
    await user.click(more)
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Timed out'))
    expect(screen.queryByText('Timed out')).toBeNull() // not an error screen
    expect(screen.getByText('25 total orders')).toBeInTheDocument()
    // retry asks for page 2 again (the counter was rolled back, not left ahead)
    api.getMyTrades.mockResolvedValueOnce({ trades: rows(5, 21), total: 25 })
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull())
    expect(api.getMyTrades.mock.calls.at(-1)?.[0]).toMatchObject({ page: 2 })
  })

  it('filter chips expose their pressed state', async () => {
    api.getMyTrades.mockResolvedValue({ trades: rows(1), total: 1 })
    render(<OrdersPage />)
    await screen.findAllByText(/1 total orders/)
    // "All" exists once for status and once for role; both start pressed
    expect(screen.getAllByRole('button', { name: 'All', pressed: true })).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Completed', pressed: false })).toBeInTheDocument()
  })

  it('every order can be opened with the keyboard through a real link', async () => {
    api.getMyTrades.mockResolvedValue({ trades: rows(2), total: 2 })
    render(<OrdersPage />)
    const links = await screen.findAllByRole('link', { name: /Open order with/ })
    expect(links).toHaveLength(2)
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['/trade/t1', '/trade/t2'])
  })
})
