import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const api = vi.hoisted(() => ({ suggested: vi.fn(), findByName: vi.fn(), join: vi.fn(), hide: vi.fn(), leave: vi.fn() }))
vi.mock('@/lib/channels', () => ({ channelsApi: api }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

import { ChannelsTab } from '@/components/channels/ChannelsTab'

const channel = (id: string, name: string) => ({
  id, name, slug: id, description: null, visibility: 'public', avatarUrl: null, memberCount: 3, ownerId: 'o', isMember: false,
  lastMessageAt: '2026-12-01T10:00:00Z', createdAt: '2026-12-01T10:00:00Z', autoShareListings: true,
  owner: { id: 'o', username: 'ali', fullName: 'Ali', avatarUrl: null },
})
beforeEach(() => { api.suggested.mockResolvedValue([]); api.findByName.mockResolvedValue([]) })
afterEach(() => { cleanup(); vi.clearAllMocks() })

describe('ChannelsTab', () => {
  it('shows a trade partner channel with its owner, no posts and no headings', async () => {
    api.suggested.mockResolvedValue([channel('a', 'Ali Rates')])
    render(<ChannelsTab newsUnread={false} mine={[]} reloadMine={() => {}} />)
    expect(await screen.findByText('Ali Rates')).toBeTruthy()
    expect(screen.getByText(/@ali/)).toBeTruthy()
    expect(screen.queryAllByRole('heading')).toHaveLength(0)
    expect(api.findByName).not.toHaveBeenCalled()
  })
  it('always shows RupChain Official first, with a mark for a new post', () => {
    render(<ChannelsTab newsUnread mine={[{ ...channel('a', 'Ali Rates'), visibility: 'public', myRole: 'subscriber' }]} reloadMine={() => {}} />)
    const links = screen.getAllByRole('link')
    expect(links[0]!.getAttribute('href')).toBe('/messages/official')
    expect(screen.getByLabelText('New post')).toBeTruthy()
  })
  it('hides a suggested channel and keeps hidden joined ones behind a button', async () => {
    api.suggested.mockResolvedValue([channel('a', 'Ali Rates')])
    api.hide.mockResolvedValue({ hidden: true })
    render(<ChannelsTab newsUnread={false} mine={[{ ...channel('b', 'Old News'), visibility: 'public', myRole: 'subscriber', hidden: true }]} reloadMine={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Options for Ali Rates' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hide' }))
    await waitFor(() => expect(screen.queryByText('Ali Rates')).toBeNull())
    expect(api.hide).toHaveBeenCalledWith('a', true)
    expect(screen.queryByText('Old News')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Hidden (1)' }))
    expect(screen.getByText('Old News')).toBeTruthy()
  })
  it('searches only once a full name is typed', async () => {
    api.findByName.mockResolvedValue([channel('b', 'Sara Rates')])
    render(<ChannelsTab newsUnread={false} mine={[]} reloadMine={() => {}} />)
    fireEvent.change(screen.getByLabelText('Exact channel name'), { target: { value: 'Sara Rates' } })
    expect(await screen.findByText('Sara Rates')).toBeTruthy()
    expect(api.findByName).toHaveBeenCalledWith('Sara Rates')
  })
})
