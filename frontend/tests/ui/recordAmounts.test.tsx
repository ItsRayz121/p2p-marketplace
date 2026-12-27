import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { EventForm } from '@/components/portfolio/EventForm'
import { GasCalcPopup } from '@/app/gas/_components/GasCalcPopup'
import { toPlainAmount } from '@/lib/portfolio/format'

afterEach(cleanup)

describe('toPlainAmount', () => {
  it.each([
    ['1605', '1605'], [' 0.535 ', '0.535'], ['.535', '0.535'], ['5.', '5'], ['0,535', '0.535'], ['1,5', '1.5'],
    ['1,605', '1605'], ['25,000.50', '25000.50'], ['1,25,000', '125000'], ['1 300', '1300'], ['۱۳۰۰', '1300'], ['٠٫٥', '0.5'],
    ['0,125', '0.125'],
  ])('%s is read as %s', (typed, plain) => expect(toPlainAmount(typed)).toBe(plain))
  it.each(['', '.', ',', 'abc', '1e3', '-2', '1.2.3', '1,2,3', '1.234,56'])('%s is never turned into a number', (typed) =>
    expect(toPlainAmount(typed)).not.toMatch(/^\d+(\.\d+)?$/))
})

describe('recording a sale', () => {
  const setup = () => {
    const onSubmit = vi.fn(async () => {})
    render(<EventForm assetName="ITLG" defaultType="SELL" onSubmit={onSubmit} onCancel={() => {}} usdtPkr="292" />)
    return { onSubmit, user: userEvent.setup() }
  }
  const total = () => screen.getByLabelText('Amount received (PKR)')

  it.each(['0.535', '.535', '0,535'])('multiplies quantity by a rate typed as %s and saves it', async (rate) => {
    const { onSubmit, user } = setup()
    await user.type(screen.getByLabelText('Quantity'), '1,300')
    await user.type(screen.getByLabelText('Rate per token'), rate)
    expect(total()).toHaveValue('695.5')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ quantity: '1300', consideration: '695.5' })))
  })

  it('removes the amount error as soon as the amount is corrected', async () => {
    const { user } = setup()
    await user.type(screen.getByLabelText('Quantity'), '1300')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    await user.type(total(), '1605')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByLabelText('Rate per token')).toHaveValue('1.23461538')
  })

  it('blames only the quantity when a rate was typed without one', async () => {
    const { user } = setup()
    await user.type(screen.getByLabelText('Rate per token'), '0.535')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getAllByRole('alert')).toHaveLength(1)
    expect(screen.getByRole('alert')).toHaveTextContent(/quantity/)
    await user.type(screen.getByLabelText('Quantity'), '1300')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(total()).toHaveValue('695.5')
  })
})

describe('gas amount calculator', () => {
  it('shows the fee and the final amount to pay', async () => {
    const user = userEvent.setup()
    render(<GasCalcPopup symbol="BNB" priceUsd={467.5} pkrPerUsd={292} platformFeeUsd={0.25} onUse={() => {}} onClose={() => {}} />)
    await user.type(screen.getByRole('spinbutton'), '0.01')
    // 4.675 + 0.25 = 4.925 USDT
    expect(screen.getByText('0.25 USDT')).toBeInTheDocument()
    expect(screen.getByTestId('calc-total')).toHaveTextContent('4.93 USDT')
    expect(screen.getByTestId('calc-total')).toHaveTextContent('PKR 1,438')
    await user.click(screen.getByRole('button', { name: 'PKR' }))
    await user.clear(screen.getByRole('spinbutton'))
    await user.type(screen.getByRole('spinbutton'), '1460')
    expect(screen.getByTestId('calc-total')).toHaveTextContent('5.25 USDT')
    expect(screen.getByTestId('calc-total')).toHaveTextContent('PKR 1,533')
  })
})
