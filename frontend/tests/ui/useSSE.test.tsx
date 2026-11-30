import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useAuthStore } from '@/store/auth.store'

const refresh = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock('@/lib/api', () => ({ refreshAccessTokenShared: () => refresh.fn() }))
import { useSSE } from '@/hooks/useSSE'

// A ticket fetch still in flight when the access token rotated (or the component
// unmounted) used to open a second EventSource that nothing owned: duplicate events
// and connections that piled up. Only the latest attempt may open a stream.

class FakeEventSource {
  static instances: FakeEventSource[] = []
  closed = false
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) { FakeEventSource.instances.push(this) }
  close() { this.closed = true }
}

type Deferred = { resolve: (ticket: string) => void; reject401: () => void }
let pending: Deferred[] = []

beforeEach(() => {
  FakeEventSource.instances = []
  pending = []
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => {
    pending.push({
      resolve: (ticket) => resolve(new Response(JSON.stringify({ data: { ticket } }), { status: 200 })),
      reject401: () => resolve(new Response('{}', { status: 401 })),
    })
  })))
})
afterEach(() => { vi.unstubAllGlobals() })

const open = () => FakeEventSource.instances.filter((es) => !es.closed)

describe('useSSE', () => {
  it('opens one stream when the token rotates while a ticket fetch is in flight', async () => {
    act(() => { useAuthStore.setState({ accessToken: 'token-a' }) })
    const { unmount } = renderHook(() => useSSE(() => {}))
    expect(pending).toHaveLength(1)

    act(() => { useAuthStore.setState({ accessToken: 'token-b' }) }) // rotate before the first fetch returns
    expect(pending).toHaveLength(2)

    await act(async () => { pending[1].resolve('ticket-b'); pending[0].resolve('ticket-a') })

    expect(open()).toHaveLength(1)
    expect(open()[0].url).toContain('ticket-b')
    unmount()
    expect(open()).toHaveLength(0)
  })

  it('opens nothing if unmounted before the ticket arrives', async () => {
    act(() => { useAuthStore.setState({ accessToken: 'token-a' }) })
    const { unmount } = renderHook(() => useSSE(() => {}))
    unmount()
    await act(async () => { pending[0].resolve('ticket-a') })
    expect(FakeEventSource.instances).toHaveLength(0)
  })

  it('refreshes an expired token on a ticket 401 and reconnects with the new one', async () => {
    refresh.fn.mockImplementation(async () => { useAuthStore.setState({ accessToken: 'token-fresh' }); return 'token-fresh' })
    act(() => { useAuthStore.setState({ accessToken: 'token-expired' }) })
    const { unmount } = renderHook(() => useSSE(() => {}))
    await act(async () => { pending[0].reject401() })
    expect(refresh.fn).toHaveBeenCalledTimes(1)
    expect(pending).toHaveLength(2) // the new token triggered a fresh ticket request
    await act(async () => { pending[1].resolve('ticket-fresh') })
    expect(open()).toHaveLength(1)
    expect(open()[0].url).toContain('ticket-fresh')
    unmount()
  })

  it('refreshes only once if the ticket keeps returning 401 with a fresh token', async () => {
    refresh.fn.mockReset()
    refresh.fn.mockImplementation(async () => { useAuthStore.setState({ accessToken: 'token-fresh-2' }); return 'token-fresh-2' })
    act(() => { useAuthStore.setState({ accessToken: 'token-old' }) })
    const { unmount } = renderHook(() => useSSE(() => {}))
    await act(async () => { pending[0].reject401() })
    await act(async () => { pending[1].reject401() }) // still 401 after the refresh
    expect(refresh.fn).toHaveBeenCalledTimes(1)
    expect(open()).toHaveLength(0) // backing off, not looping
    unmount()
  })
})
