import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

const h = vi.hoisted(() => ({ tab: '', summary: vi.fn(), listMine: vi.fn(), getInbox: vi.fn(), router: { push: vi.fn(), replace: vi.fn() } }))
vi.mock('next/navigation', () => ({ useRouter: () => h.router, useSearchParams: () => new URLSearchParams(h.tab) }))
vi.mock('@/lib/messaging', () => ({ messagingApi: { getSummary: h.summary, getInbox: () => Promise.resolve([]), search: vi.fn() } }))
vi.mock('@/lib/channels', () => ({ channelsApi: { listMine: h.listMine, suggested: () => Promise.resolve([]) } }))
vi.mock('@/lib/supportChat', () => ({ supportChatApi: { get: () => Promise.resolve({ conversation: null }) } }))
vi.mock('@/lib/api', async (original) => ({ ...(await original<object>()), announcementApi: { getInbox: h.getInbox } }))

import { ApiError } from '@/lib/api'
import { forget, userKey } from '@/lib/swrCache'
import { useAuthStore } from '@/store/auth.store'
import MessagesInboxPage from '@/app/(platform)/messages/page'
import OfficialInboxPage from '@/app/(platform)/messages/official/page'

const signIn = () => useAuthStore.setState({ user: { id: 'u1', username: 'ali' } as never })
const officialLink = () => document.querySelector('a[href="/messages/official"]')

beforeEach(() => {
  h.tab = ''
  h.summary.mockResolvedValue({ enabled: true, unreadThreads: 0, activeTrades: 0, officialUnread: true, officialImportant: { id: 'p', title: 'Withdrawals paused' } })
  forget(userKey('u1', 'msg-summary'))
  sessionStorage.clear()
})
afterEach(() => { cleanup(); vi.clearAllMocks(); useAuthStore.setState({ user: null }) })

describe('RupChain Official in Messages', () => {
  it('keeps the important line with Channels switched off, also on the Unread filter', async () => {
    signIn()
    sessionStorage.setItem('messages:filter', 'unread')
    h.listMine.mockRejectedValue(new ApiError('NOT_FOUND', 'Not found', 404))
    render(<MessagesInboxPage />)
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: /Channels/ })).toBeNull())
    expect(await screen.findByText('Withdrawals paused')).toBeTruthy()
  })
  it('stays reachable when the channel list fails to load', async () => {
    signIn()
    h.tab = 'tab=channels'
    h.listMine.mockRejectedValue(new Error('Server is busy'))
    render(<MessagesInboxPage />)
    expect(await screen.findByText('Server is busy')).toBeTruthy()
    expect(officialLink()).toBeTruthy()
  })
  it('loads the posts once, so the New label survives the user arriving late', async () => {
    h.getInbox
      .mockResolvedValueOnce({ items: [{ id: 'p', title: 'Hello', body: 'x', linkUrl: null, allowReplies: false, createdAt: '2026-12-02T00:00:00Z' }], seenAt: '2026-12-01T00:00:00Z' })
      .mockResolvedValue({ items: [], seenAt: '2026-12-03T00:00:00Z' })
    render(<OfficialInboxPage />)
    expect(await screen.findByText('New')).toBeTruthy()
    await act(async () => { signIn() })
    expect(h.getInbox).toHaveBeenCalledTimes(1)
    expect(screen.getByText('New')).toBeTruthy()
  })
})
