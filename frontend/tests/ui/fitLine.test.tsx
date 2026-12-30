import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { useFitLine } from '@/hooks/useFitLine'

function Row({ name }: { name: string }) {
  const ref = useFitLine<HTMLDivElement>(name)
  return <div ref={ref} data-testid="row"><span data-fit-text>{name}</span></div>
}

// jsdom has no layout: 10px a letter, and each step frees another 50px for the name.
const layout = () => {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.textContent!.length * 10 })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    const row = this.parentElement!
    return 100 + (row.hasAttribute('data-tight') ? 50 : 0) + (row.hasAttribute('data-tighter') ? 50 : 0)
  })
}
const steps = () => { const row = screen.getByTestId('row'); return [row.hasAttribute('data-tight'), row.hasAttribute('data-tighter')] }

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('one-line rows', () => {
  it.each([
    ['fits', 10, [false, false]],
    ['needs the first step', 14, [true, false]],
    ['needs both steps', 18, [true, true]],
    ['is cut only after both steps', 60, [true, true]],
  ])('a name that %s', (_n, letters, expected) => {
    layout()
    render(<Row name={'x'.repeat(letters)} />)
    expect(steps()).toEqual(expected)
  })
  it('opens up again when the content gets shorter', () => {
    layout()
    const { rerender } = render(<Row name={'x'.repeat(18)} />)
    rerender(<Row name="Jo" />)
    expect(steps()).toEqual([false, false])
  })
})
