import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QuickRecord } from '@/components/portfolio/QuickRecord'
import type { PortfolioAsset } from '@/lib/portfolio/types'

afterEach(cleanup)

const asset = (id: string, name: string, archivedAt: string | null = null) =>
  ({ id, name, symbol: null, sourceUrl: null, network: null, contractAddress: null, createdAt: '2026-01-01T00:00:00Z', archivedAt }) as unknown as PortfolioAsset

async function recordFor(typedName: string) {
  const onAddAsset = vi.fn(async () => asset('new', typedName))
  const onRecordEvent = vi.fn(async () => {})
  const user = userEvent.setup()
  render(
    <QuickRecord
      assets={[asset('usdt', 'USDT'), asset('rubi', 'RUBI')]} archived={[asset('old', 'Old Coin', '2026-02-01T00:00:00Z')]}
      positions={new Map()} currency="PKR" onAddAsset={onAddAsset} onRecordEvent={onRecordEvent} onClose={() => {}}
    />,
  )
  await user.selectOptions(screen.getByLabelText('Token'), 'new')
  await user.type(screen.getByLabelText('Token name'), typedName)
  await user.type(screen.getByLabelText('Quantity'), '20')
  await user.type(screen.getByLabelText('Rate per token'), '5.5')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  return { onAddAsset, onRecordEvent }
}

describe('quick record: a typed token name', () => {
  it.each([['Tether', 'usdt'], [' rubi ', 'rubi']])('%s uses the token already in the list', async (name, id) => {
    const { onAddAsset, onRecordEvent } = await recordFor(name)
    await waitFor(() => expect(onRecordEvent).toHaveBeenCalledWith(id, expect.objectContaining({ type: 'BUY', quantity: '20', consideration: '110' })))
    expect(onAddAsset).not.toHaveBeenCalled()
  })

  it('of an archived token does not start a second copy', async () => {
    const { onAddAsset, onRecordEvent } = await recordFor('old coin')
    expect(await screen.findByText('Old Coin is archived. Restore it before adding records.')).toBeInTheDocument()
    expect(onAddAsset).not.toHaveBeenCalled()
    expect(onRecordEvent).not.toHaveBeenCalled()
  })

  it('that is new adds the token once, then records', async () => {
    const { onAddAsset, onRecordEvent } = await recordFor('SIDRA')
    await waitFor(() => expect(onRecordEvent).toHaveBeenCalledWith('new', expect.anything()))
    expect(onAddAsset).toHaveBeenCalledTimes(1)
  })
})
