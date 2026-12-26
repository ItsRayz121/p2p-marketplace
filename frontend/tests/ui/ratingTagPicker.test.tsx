import { describe, it, expect } from 'vitest'
import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { RatingTagPicker } from '@/components/trade/RatingTagPicker'

function Harness() {
  const [tags, setTags] = useState<string[]>([])
  return <><RatingTagPicker value={tags} onChange={setTags} /><output>{tags.join(',')}</output></>
}

describe('RatingTagPicker', () => {
  it('shows two tags, and keeps the others selectable under More', () => {
    render(<Harness />)
    expect(screen.queryByText('Patient')).toBeNull()
    fireEvent.click(screen.getByText('Fast Payment'))
    fireEvent.click(screen.getByRole('button', { name: /More/ }))
    fireEvent.click(screen.getByText('Patient'))
    expect(screen.getByRole('status').textContent).toBe('Fast Payment,Patient')
    expect(screen.getByRole('button', { name: /More \(1\)/ })).toBeTruthy()
  })

  it('offers the comment as the last item under More, once', () => {
    function WithComment() {
      const [open, setOpen] = useState(false)
      return <><RatingTagPicker value={[]} onChange={() => {}} commentOpen={open} onAddComment={() => setOpen(true)} />{open && <textarea aria-label="Comment" />}</>
    }
    render(<WithComment />)
    expect(screen.queryByText('Add a comment')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /More/ }))
    fireEvent.click(screen.getByText('Add a comment'))
    expect(screen.getByLabelText('Comment')).toBeTruthy()
    // The menu closed, and no longer offers it.
    expect(screen.queryByText('Patient')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /More/ }))
    expect(screen.getByText('Patient')).toBeTruthy()
    expect(screen.queryByText('Add a comment')).toBeNull()
  })
})
