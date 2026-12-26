import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Modal } from '@/components/ui/Modal'
import { InfoTip } from '@/components/portfolio/InfoTip'

afterEach(cleanup)

it('Escape closes a "?" tip inside a dialog and leaves the dialog open', () => {
  const onClose = vi.fn()
  render(<Modal isOpen onClose={onClose} title="Update price"><InfoTip about="the note" text="Only for you" /><input aria-label="Price" /></Modal>)
  fireEvent.click(screen.getByRole('button', { name: 'About the note' }))
  expect(screen.getByText('Only for you')).toBeTruthy()
  fireEvent.keyDown(screen.getByLabelText('Price'), { key: 'Escape' })
  expect(screen.queryByText('Only for you')).toBeNull()
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.keyDown(screen.getByLabelText('Price'), { key: 'Escape' })
  expect(onClose).toHaveBeenCalled()
})
