import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

const idea = (query: string, page: object | null, coveredBy: object | null = null) => ({ query, countries: ['Pakistan'], sources: ['Google'], isNew: false, coveredBy, page })
vi.mock('@/lib/api', () => ({
  ApiError: class extends Error {},
  blogApi: { adminTopicIdeas: vi.fn(async () => ({
    ideas: [idea('how to sell usdt', { path: '/marketplace', answers: false }), idea('100 usdt to pkr', { path: '/markets/usdt', answers: true })],
    trending: [{ query: 'binance hack', country: 'Pakistan', traffic: '2000+' }],
    news: [], checkedAt: '2026-12-24T00:00:00Z',
    site: { status: 'ok', queries: [{ query: 'rupchain', clicks: 50, impressions: 900, position: 1 }, { query: 'usdt rate', clicks: 1, impressions: 40, position: 12 }] },
  })) },
}))

import { TopicIdeasPanel } from '@/components/admin/TopicIdeasPanel'

describe('TopicIdeasPanel', () => {
  it('separates article gaps from searches a price page answers, and shows trends and near misses', async () => {
    render(<TopicIdeasPanel />)
    fireEvent.click(screen.getByRole('button', { name: 'Find topics' }))
    await screen.findByText('how to sell usdt')
    expect(screen.queryByText('100 usdt to pkr')).toBeNull()
    expect(screen.getByRole('link', { name: '/marketplace' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Covered (1)' }))
    expect(screen.getByRole('link', { name: 'Price page' }).getAttribute('href')).toBe('/markets/usdt')

    fireEvent.click(screen.getByRole('button', { name: 'Trending (1)' }))
    expect(screen.getByText('binance hack')).toBeTruthy()
    expect(screen.getByText(/2000\+ searches/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Your site' }))
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]!.textContent).toContain('usdt rateClose to the top') // the near miss comes first
    expect(rows[1]!.textContent).not.toContain('Close to the top')
  })
})
