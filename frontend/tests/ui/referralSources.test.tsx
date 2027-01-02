import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const { getSignupSources } = vi.hoisted(() => ({ getSignupSources: vi.fn() }))
vi.mock('@/lib/api', () => ({ adminApi: { getSignupSources } }))
import { ReferralSources } from '@/components/admin/referrals/ReferralSources'

const names = ['google', 'telegram', 'twitter', 'youtube', 'chatgpt', 'instagram', 'facebook', 'whatsapp', 'friend', 'tiktok', 'discord', 'coingecko.com']
const full = { total: 100, known: 78, sources: names.map((source, i) => ({ source, count: 12 - i })), rest: 0, direct: 15, notRecorded: 7 }

describe('ReferralSources', () => {
  beforeEach(() => getSignupSources.mockReset())

  it('shows ten sources and the smaller ones behind See more', async () => {
    getSignupSources.mockResolvedValue(full)
    render(<ReferralSources />)
    expect(await screen.findByText('Google')).toBeTruthy()
    expect(screen.getAllByRole('listitem')).toHaveLength(10)
    expect(screen.queryByText('coingecko.com')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /See more \(2 smaller sources\)/ }))
    expect(screen.getByText('coingecko.com')).toBeTruthy()
    expect(screen.getByText('Direct / unknown')).toBeTruthy()
    expect(screen.getByText('Not recorded')).toBeTruthy()
  })
  it('asks for the chosen period', async () => {
    getSignupSources.mockResolvedValue(full)
    render(<ReferralSources />)
    await screen.findByText('Google')
    expect(getSignupSources).toHaveBeenLastCalledWith(30)
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(getSignupSources).toHaveBeenLastCalledWith(undefined)
  })
  it('says so when there are no signups', async () => {
    getSignupSources.mockResolvedValue({ total: 0, known: 0, sources: [], rest: 0, direct: 0, notRecorded: 0 })
    render(<ReferralSources />)
    expect(await screen.findByText('No signups in this period')).toBeTruthy()
  })
})
