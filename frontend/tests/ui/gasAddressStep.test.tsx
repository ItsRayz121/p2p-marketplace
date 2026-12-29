import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
vi.mock('@/hooks/useLogoRegistry', () => ({ useLogoRegistry: () => null }))
import { GasFlowProvider, type GasFlowCtx } from '@/app/gas/_components/GasContext'
import { GasAddressStep } from '@/app/gas/_components/GasAddressStep'

const ADDRESS = '0x886fF6572dEf49068E086aA3db07B57e406cA308'
const draw = (address: string) => render(
  <GasFlowProvider value={{ selectedChain: { name: 'Optimism', symbol: 'OP', networkLabel: 'Optimism', addressType: 'EVM', category: 'evm' }, selectedToken: { symbol: 'ETH' }, address, addressError: '', amount: '0.0001', amountNum: 0.0001, priceUsd: 1548, gasValueUsd: 0.15, platformFeeUsdt: 0.25, computedUsd: 0.4, computedPkr: 119, networkFee: null } as unknown as GasFlowCtx}>
    <GasAddressStep />
  </GasFlowProvider>,
)
afterEach(cleanup)

it('confirms a valid address in one line, without repeating it', () => {
  const { container } = draw(ADDRESS)
  expect(screen.getByText('Valid Optimism address')).toBeInTheDocument()
  expect(container.textContent).not.toContain('0x886')
})
it('says nothing is valid until it is', () => {
  draw('0x123')
  expect(screen.queryByText(/^Valid/)).toBeNull()
})
