import { describe, it, expect, beforeEach, vi } from 'vitest'

// Node 22+ defines its own localStorage (undefined without --localstorage-file), which hides jsdom's.
const store = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, String(v)) },
  removeItem: (k: string) => { store.delete(k) },
  clear: () => store.clear(),
})
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Hint } from '@/components/ui/Hint'
import { Section } from '@/components/ui/Section'
import { ResponsiveTable } from '@/components/ui/ResponsiveTable'
import { humanize } from '@/lib/fmt'

describe('humanize', () => {
  it('turns API enums into plain words', () => {
    expect(humanize('payment_verified')).toBe('Payment verified')
    expect(humanize('PENDING')).toBe('Pending')
    expect(humanize('more-info_requested')).toBe('More info requested')
    expect(humanize(null)).toBe('')
  })
})

describe('Hint', () => {
  beforeEach(() => localStorage.clear())

  it('opens on tap and closes on Escape', async () => {
    const user = userEvent.setup()
    render(<Hint title="Min order">Smallest amount a buyer can order.</Hint>)
    const btn = screen.getByRole('button', { name: 'Min order' })
    expect(btn).toHaveAttribute('aria-expanded', 'false')
    await user.click(btn)
    expect(screen.getByRole('dialog')).toHaveTextContent('Smallest amount a buyer can order.')
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('issue: shows the fix and "Noted" hides it for this browser', async () => {
    const user = userEvent.setup()
    const { unmount } = render(
      <Hint kind="issue" title="No TRC20 address" fix="Add it under Wallets." issueKey="trc20:missing">Buyers can't pay on Tron.</Hint>,
    )
    await user.click(screen.getByRole('button', { name: 'Problem: No TRC20 address' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Add it under Wallets.')
    await user.click(screen.getByRole('button', { name: 'Noted' }))
    expect(screen.queryByRole('button', { name: /No TRC20 address/ })).toBeNull()
    unmount()

    // Same condition: stays hidden after a reload.
    render(<Hint kind="issue" title="No TRC20 address" issueKey="trc20:missing">x</Hint>)
    expect(screen.queryByRole('button', { name: /No TRC20 address/ })).toBeNull()
  })

  it('issue: a new condition key shows again', () => {
    localStorage.setItem('rc-hint-noted:trc20:missing', '1')
    render(<Hint kind="issue" title="TRC20 address invalid" issueKey="trc20:invalid">x</Hint>)
    expect(screen.getByRole('button', { name: 'Problem: TRC20 address invalid' })).toBeInTheDocument()
  })
})

describe('Section', () => {
  it('toggles with aria-expanded', async () => {
    const user = userEvent.setup()
    render(<Section title="Limits">body</Section>)
    const btn = screen.getByRole('button', { name: /Limits/ })
    expect(btn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('body')).toBeNull()
    await user.click(btn)
    expect(btn).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('body')).toBeInTheDocument()
  })
})

describe('ResponsiveTable', () => {
  const rows = [{ id: 'a', name: 'Order 1', status: 'paid' }]
  const table = () => (
    <ResponsiveTable
      rows={rows}
      rowKey={(r) => r.id}
      columns={[
        { key: 'name', header: 'Name', cell: (r) => r.name, primary: true },
        { key: 'status', header: 'Status', cell: (r) => r.status },
      ]}
    />
  )
  const stubWidth = (wide: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: wide, addEventListener() {}, removeEventListener() {} }))

  it('wide screen: one real table', () => {
    stubWidth(true)
    render(table())
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.getAllByText('Order 1')).toHaveLength(1)
  })

  it('phone: cards with every field labelled, no table', () => {
    stubWidth(false)
    render(table())
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('Order 1')).toBeInTheDocument()
    expect(screen.getByText('Status')).toBeInTheDocument()
    expect(screen.getByText('paid')).toBeInTheDocument()
  })
})
