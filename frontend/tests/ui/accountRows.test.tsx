import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'

vi.mock('@/lib/api', () => ({ walletApi: { addSavedAddress: vi.fn() } }))
vi.mock('@/hooks/useLogoRegistry', () => ({ useLogoRegistry: () => null }))

import { AddressRows, PkrAccountRows, shortValue } from '@/components/listings/AccountRows'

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
  it('a tap uses the saved address, a second tap drops it, and the long value is shortened with a copy button', () => {
    render(<Harness list={[saved(LONG)]} />)
    expect(screen.getByText('Main · 0x1234…5678')).toBeInTheDocument()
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
  it('shows a short number in full without a copy button, and an IBAN shortened with one', () => {
    const onToggle = vi.fn()
    render(<PkrAccountRows selected={['a']} onToggle={onToggle} methods={[
      { id: 'a', type: 'easypaisa', displayName: '', accountName: 'Ali', mobileNumber: '03001234567' },
      { id: 'b', type: 'bank_transfer', displayName: '', accountName: 'Ali', bankName: 'UBL', ibanNumber: 'PK50UNIL0109000212345678' },
    ]} />)
    expect(screen.getByText('Ali · 03001234567')).toBeInTheDocument()
    expect(screen.getByText('Ali · PK50UN…5678')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Copy/ })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: /UBL\s*Ali/ }))
    expect(onToggle).toHaveBeenCalledWith('b')
  })

  it('keeps short values whole', () => {
    expect(shortValue('123456789')).toBe('123456789')
    expect(shortValue('someone.long@example.com')).toBe('someone.long@example.com')
  })
})
