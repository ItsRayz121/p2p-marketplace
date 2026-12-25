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
})
