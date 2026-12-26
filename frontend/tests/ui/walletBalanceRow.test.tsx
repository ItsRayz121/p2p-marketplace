import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { WalletBalanceRow } from '@/components/wallet/WalletBalanceRow'

const b = (network: string, total: string, locked = '0') => ({ coin: 'USDT', network, available: String(Number(total) - Number(locked)), locked, total })
afterEach(cleanup)

describe('WalletBalanceRow', () => {
  it('withdraws from a network RupChain pays out on', () => {
    const onWithdraw = vi.fn()
    render(<WalletBalanceRow balances={[b('BEP20', '1.72')]} onWithdraw={onWithdraw} />)
    fireEvent.click(screen.getByRole('button', { name: 'Withdraw USDT on BEP20' }))
    expect(onWithdraw).toHaveBeenCalledWith(expect.objectContaining({ network: 'BEP20' }))
  })
  it('still shows money on TRC20, but sends the user to support because it cannot be paid out there', () => {
    render(<WalletBalanceRow balances={[b('BEP20', '0'), b('TRC20', '1.72')]} onWithdraw={() => {}} />)
    expect(screen.getByText('1.72 USDT')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Withdraw/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'Contact support to withdraw' })).toBeTruthy()
  })
  it('stays away when the wallet is empty and blocks withdrawing locked money', () => {
    const { container, rerender } = render(<WalletBalanceRow balances={[b('BEP20', '0')]} onWithdraw={() => {}} />)
    expect(container.innerHTML).toBe('')
    rerender(<WalletBalanceRow balances={[b('BEP20', '5', '5')]} onWithdraw={() => {}} />)
    expect(screen.getByText(/5 locked/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Withdraw USDT/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})
