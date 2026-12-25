import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TradeSatellite } from '@/app/_components/home/TradeSatellite'

let seen: (on: boolean) => void = () => {}
const media = (reduce: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: reduce, addEventListener() {}, removeEventListener() {} }))
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const finished = () => screen.queryByText('Completed', { selector: 'b' }) !== null

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] })
  media(false)
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (e: unknown[]) => void) { seen = (on) => act(() => cb([{ isIntersecting: on }])) }
    observe() {}
    disconnect() {}
  })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

describe('the example trade on the home page', () => {
  it('starts over by itself again and again while it is on screen', async () => {
    render(<TradeSatellite />)
    seen(true)
    for (let run = 0; run < 3; run++) {
      await pass(8000)
      expect(finished()).toBe(true)
      await pass(3500)
      expect(finished()).toBe(false)
      await pass(0)
    }
  })
  it('rests off screen, and goes on when seen again', async () => {
    render(<TradeSatellite />)
    seen(true)
    await pass(7000)
    seen(false)
    await pass(60_000)
    expect(finished()).toBe(true)
    seen(true)
    await pass(500)
    expect(finished()).toBe(false)
  })
  it('can be paused, and stays still with reduced motion', async () => {
    const { unmount } = render(<TradeSatellite />)
    seen(true)
    await pass(7000)
    fireEvent.click(screen.getByRole('button', { name: 'Pause the example trade' }))
    await pass(60_000)
    expect(finished()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Play the example trade' }))
    await pass(500)
    expect(finished()).toBe(false)
    unmount()
    media(true)
    render(<TradeSatellite />)
    await pass(60_000)
    expect(finished()).toBe(true)
    expect(screen.queryByRole('button', { name: /the example trade/ })).toBeNull()
  })
})
