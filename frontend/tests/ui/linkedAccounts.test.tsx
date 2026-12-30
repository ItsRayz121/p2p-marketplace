import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ getLinkedAccounts: vi.fn(), holdLinkedAccounts: vi.fn(), setPayoutAddressBlocked: vi.fn(), setLinkCleared: vi.fn() }))
vi.mock('@/lib/api', () => ({ adminApi: api }))

import { LinkedAccounts } from '@/components/admin/LinkedAccounts'

const member = (id: string, over = {}) => ({
  id, username: `user_${id}`, email: `${id}@x.test`, fullName: 'Alex Hunt', createdAt: '2026-12-20T00:00:00Z',
  isBanned: false, isSuspended: false, tradingHold: false, canWithdraw: true, isStaff: false, link: 'address',
  cleared: false, sharedAddress: '0xscam', sharedWith: ['user_z'], sharedMore: 0, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  api.holdLinkedAccounts.mockResolvedValue({ held: 1 })
  api.setPayoutAddressBlocked.mockResolvedValue(undefined)
  api.setLinkCleared.mockResolvedValue(undefined)
  api.getLinkedAccounts.mockResolvedValue([{
    addresses: [{ address: '0xscam', blocked: false }],
    members: [member('a'), member('d'), member('b', { link: 'name' }), member('c', { isStaff: true })],
  }])
})

describe('LinkedAccounts', () => {
  it('holds the wallet matches together after a confirmation, leaving out same-name and staff accounts', async () => {
    const onHeld = vi.fn()
    render(<LinkedAccounts onHeld={onHeld} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Hold 2' }))
    expect(api.holdLinkedAccounts).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Hold accounts' }))
    await waitFor(() => expect(api.holdLinkedAccounts).toHaveBeenCalledWith(['a', 'd']))
    await waitFor(() => expect(onHeld).toHaveBeenCalled())
  })

  it('holds one account from its row, but offers nothing for staff', async () => {
    render(<LinkedAccounts onHeld={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Hold user_b' }))
    fireEvent.click(screen.getByRole('button', { name: 'Hold accounts' }))
    await waitFor(() => expect(api.holdLinkedAccounts).toHaveBeenCalledWith(['b']))
    expect(screen.queryByRole('button', { name: 'Hold user_c' })).toBeNull()
  })

  it('shows a trading hold that still allows withdrawals, and keeps Hold available', async () => {
    api.getLinkedAccounts.mockResolvedValue([{ addresses: [{ address: '0xscam', blocked: true }], members: [member('a', { tradingHold: true })] }])
    render(<LinkedAccounts onHeld={() => {}} />)
    expect(await screen.findByText('Trade hold')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Hold user_a' })).toBeTruthy()
  })

  it('shows one KYC icon: a tick for basic, a crown for enhanced, none without KYC', async () => {
    api.getLinkedAccounts.mockResolvedValue([{ addresses: [], members: [member('a', { kycLevel: 'basic' }), member('b', { kycLevel: 'enhanced' }), member('c', { kycLevel: 'none' })] }])
    render(<LinkedAccounts onHeld={() => {}} />)
    const icons = async (id: string) => [...(await screen.findByText(`user_${id}`)).closest('a')!.querySelectorAll('[aria-label*="KYC"]')].map((el) => el.getAttribute('aria-label'))
    expect(await icons('a')).toEqual(['KYC verified'])
    expect(await icons('b')).toEqual(['Enhanced KYC verified'])
    expect(await icons('c')).toEqual([])
  })

  it('loads the next groups once every shown account is decided', async () => {
    api.getLinkedAccounts.mockResolvedValue([{ addresses: [{ address: '0xscam', blocked: false }], members: [member('a')] }])
    render(<LinkedAccounts onHeld={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Mark user_a as not suspicious' }))
    await waitFor(() => expect(api.getLinkedAccounts).toHaveBeenCalledTimes(2))
  })

  it('remembers an account marked as not suspicious', async () => {
    render(<LinkedAccounts onHeld={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Mark user_b as not suspicious' }))
    await waitFor(() => expect(api.setLinkCleared).toHaveBeenCalledWith('b', true))
    expect(screen.queryByRole('button', { name: 'Hold user_b' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Review user_b again' })).toBeTruthy()
  })

  it('files a group with nothing left to decide under Reviewed', async () => {
    api.getLinkedAccounts.mockResolvedValue([{ addresses: [], members: [member('a', { cleared: true }), member('d', { tradingHold: true, canWithdraw: false })] }])
    render(<LinkedAccounts onHeld={() => {}} />)
    expect(await screen.findByText('Reviewed (1)')).toBeTruthy()
    expect(screen.getByText('Nothing left to review')).toBeTruthy()
  })

  it('blocks an address', async () => {
    render(<LinkedAccounts onHeld={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Block this address' }))
    await waitFor(() => expect(api.setPayoutAddressBlocked).toHaveBeenCalledWith('0xscam', true))
  })
})
