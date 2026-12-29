import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'

vi.mock('@/lib/api', () => ({ walletApi: { addSavedAddress: vi.fn() } }))
vi.mock('@/hooks/useLogoRegistry', () => ({ useLogoRegistry: () => null }))

import { AddressRows, PkrAccountRows } from '@/components/listings/AccountRows'

afterEach(cleanup)

const LONG = '0x1234567890abcdef1234567890abcdef12345678'
const saved = (address: string, over = {}) => ({ id: address, coin: 'USDT', network: 'BEP20', address, label: 'Main', ...over })

function Harness({ list }: { list: ReturnType<typeof saved>[] }) {
  const [value, setValue] = useState('')
  const [on, setOn] = useState(false)
  return (
    <>
      <AddressRows
        logo={{ type: 'chain', slug: 'BEP20' }} title="USDT BEP20" network="BEP20" coin="USDT" noun="address" placeholder="0x…"
        value={value} selected={on} saved={list as never}
        onUse={(a) => { setOn(true); setValue(a) }} onClear={() => { setOn(false); setValue('') }} onSaved={() => {}}
      />
      <output>{on ? `on:${value}` : 'off'}</output>
    </>
  )
}
const state = () => screen.getByRole('status').textContent

describe('AddressRows', () => {
  it('a tap uses the saved address, a second tap drops it, and the long value is shown whole with a copy button', () => {
    render(<Harness list={[saved(LONG)]} />)
    expect(screen.getByText(LONG)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy USDT BEP20' })).toBeInTheDocument()
    const row = screen.getByRole('button', { name: /USDT BEP20\s*Main/ })
    fireEvent.click(row)
    expect(state()).toBe(`on:${LONG}`)
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(row)
    expect(state()).toBe('off')
  })

  it('the pencil opens a box to use another address', () => {
    render(<Harness list={[saved(LONG)]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Use another USDT BEP20 address' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '0xother' } })
    expect(state()).toBe('on:0xother')
  })

  it('with nothing saved, the row asks for an address and opens the box', () => {
    render(<Harness list={[saved(LONG, { network: 'Aptos' })]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Add your USDT BEP20 address' }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '0x1' } })
    expect(state()).toBe('on:0x1')
  })
})

describe('PkrAccountRows', () => {
  it('shows every number whole, with a copy button only for a long one', () => {
    const onToggle = vi.fn()
    render(<PkrAccountRows selected={['a']} onToggle={onToggle} methods={[
      { id: 'a', type: 'easypaisa', displayName: '', accountName: 'Ali', mobileNumber: '03001234567' },
      { id: 'b', type: 'bank_transfer', displayName: '', accountName: 'Ali', bankName: 'UBL', ibanNumber: 'PK50UNIL0109000212345678' },
    ]} />)
    expect(screen.getByText('03001234567')).toBeInTheDocument()
    expect(screen.getByText('PK50UNIL0109000212345678')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Copy/ })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: /UBL\s*Ali/ }))
    expect(onToggle).toHaveBeenCalledWith('b')
  })
})
