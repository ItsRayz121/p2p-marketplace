import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ getLinkedAccounts: vi.fn(), holdLinkedAccounts: vi.fn(), setPayoutAddressBlocked: vi.fn() }))
vi.mock('@/lib/api', () => ({ adminApi: api }))

import { LinkedAccounts } from '@/components/admin/LinkedAccounts'

const member = (id: string, over = {}) => ({
  id, username: `user_${id}`, email: `${id}@x.test`, fullName: 'Alex Hunt', createdAt: '2026-12-20T00:00:00Z',
  isBanned: false, isSuspended: false, tradingHold: false, canWithdraw: true, isStaff: false, link: 'address', ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  api.holdLinkedAccounts.mockResolvedValue({ held: 1 })
  api.setPayoutAddressBlocked.mockResolvedValue(undefined)
  api.getLinkedAccounts.mockResolvedValue([{
    addresses: [{ address: '0xscam', blocked: false }],
    members: [member('a'), member('b', { link: 'name' }), member('c', { isStaff: true })],
  }])
})

describe('LinkedAccounts', () => {
  it('preselects wallet matches only, and holds after a confirmation', async () => {
    const onHeld = vi.fn()
    render(<LinkedAccounts onHeld={onHeld} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Hold selected (1)' }))
    expect(api.holdLinkedAccounts).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Hold accounts' }))
    await waitFor(() => expect(api.holdLinkedAccounts).toHaveBeenCalledWith(['a']))
    await waitFor(() => expect(onHeld).toHaveBeenCalled())
  })

  it('lets an admin add a same-name account but never a staff one', async () => {
    render(<LinkedAccounts onHeld={() => {}} />)
    fireEvent.click(await screen.findByLabelText('Select user_b'))
    expect(screen.getByRole('button', { name: 'Hold selected (2)' })).toBeTruthy()
    expect(screen.getByLabelText<HTMLInputElement>('Select user_c').disabled).toBe(true)
  })

  it('blocks an address', async () => {
    render(<LinkedAccounts onHeld={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Block address' }))
    await waitFor(() => expect(api.setPayoutAddressBlocked).toHaveBeenCalledWith('0xscam', true))
  })
})
