import { render, screen, waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getWithdrawals = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({ adminApi: { getWithdrawals } }))
vi.mock('@/hooks/usePolling', () => ({ usePolling: (fn: () => void) => { useEffect(() => { fn() }, [fn]) } }))
vi.mock('@/store/auth.store', () => ({ useAuthStore: () => ({ user: { id: 'a1', role: 'super_admin' } }) }))

import WithdrawalsPanel from '@/components/admin/WithdrawalsPanel'

const stuck = {
  id: 'wd1', orderRef: 'WDR-1', status: 'auto_approved', coin: 'USDT', network: 'ERC20', amount: '0.001', fee: '0',
  toAddress: '0x' + 'ab'.repeat(20), createdAt: '2026-12-24T23:51:51Z', tier: 1, riskFlags: [], user: { username: 'user_1' },
}

beforeEach(() => {
  getWithdrawals.mockReset()
  getWithdrawals.mockResolvedValue({ withdrawals: [stuck], pagination: { page: 1, limit: 20, total: 1, pages: 1 } })
})

describe('WithdrawalsPanel', () => {
  it('opens the list with the stuck withdrawal from an alert link, with Hold/Reject on the row', async () => {
    render(<WithdrawalsPanel initialTab="auto" />)
    await waitFor(() => expect(getWithdrawals).toHaveBeenCalledWith(expect.objectContaining({ status: 'auto_approved' })))
    expect(await screen.findByRole('button', { name: 'Hold/Reject' })).toBeTruthy()
  })

  it('still opens on Pending without a link, or with an unknown tab', async () => {
    render(<WithdrawalsPanel initialTab="nonsense" />)
    await waitFor(() => expect(getWithdrawals).toHaveBeenCalledWith(expect.objectContaining({ status: 'pending' })))
  })
})
