import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

const api = vi.hoisted(() => ({ getStatus: vi.fn(), getConfig: vi.fn(), socialGet: vi.fn() }))
vi.mock('@/lib/api', async (orig) => ({
  ...(await orig<typeof import('@/lib/api')>()),
  kycApi: { getStatus: api.getStatus },
  marketplaceApi: { getConfig: api.getConfig },
  socialLinksApi: { get: api.socialGet },
}))
vi.mock('@/hooks/usePolling', () => ({ usePolling: () => ({ isPolling: false }) }))
vi.mock('@/hooks/useFileUpload', () => ({ useFileUpload: () => ({ upload: vi.fn(), uploading: false, error: null, progress: null }) }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { tradeStats: { badge: 'new', trustScore: 0, completedTrades: 0, completionRate: 0 } } }) }))

import KycPage from '@/app/(platform)/kyc/page'

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset())
  api.socialGet.mockResolvedValue({ links: [] })
})
afterEach(cleanup)

const status = (o: Record<string, unknown>) => ({ status: 'pending', level: 'basic', latestSubmission: { id: 's1', createdAt: '2026-10-15T10:00:00Z' }, review: null, makerContactTelegram: '', ...o })

describe('KYC page shows only real values', () => {
  it('pending: no invented review-time estimate; shows when status was last checked', async () => {
    api.getStatus.mockResolvedValue(status({ status: 'pending' }))
    api.getConfig.mockResolvedValue({})
    render(<KycPage />)
    expect(await screen.findByText('Under Review')).toBeInTheDocument()
    expect(screen.queryByText(/~\s*8\s*hours/i)).toBeNull()
    expect(screen.queryByText('Avg Review Time')).toBeNull()
    expect(screen.getByText('Last checked')).toBeInTheDocument()
    // a real clock time (HH:MM), not a placeholder dash, once the status response arrived
    expect(screen.getByText('Last checked').nextElementSibling?.textContent).toMatch(/\d{1,2}:\d{2}/)
  })

  it('approved basic: the upgrade limit comes from the admin config, not a hard-coded number', async () => {
    api.getStatus.mockResolvedValue(status({ status: 'approved', level: 'basic' }))
    api.getConfig.mockResolvedValue({ kycLimitEnhancedDaily: 350000 })
    render(<KycPage />)
    expect(await screen.findByText('Daily limit increases to PKR 350,000')).toBeInTheDocument()
    expect(screen.queryByText(/200,000/)).toBeNull()
  })

  it('approved basic: no limit claim at all when the config does not provide one', async () => {
    api.getStatus.mockResolvedValue(status({ status: 'approved', level: 'basic' }))
    api.getConfig.mockResolvedValue({})
    render(<KycPage />)
    expect(await screen.findByText(/Upgrade to Level 2/)).toBeInTheDocument()
    expect(screen.queryByText(/Daily limit increases/)).toBeNull()
  })

  it('approved basic: an invalid configured limit is ignored rather than shown', async () => {
    api.getStatus.mockResolvedValue(status({ status: 'approved', level: 'basic' }))
    api.getConfig.mockResolvedValue({ kycLimitEnhancedDaily: 'abc' })
    render(<KycPage />)
    expect(await screen.findByText(/Upgrade to Level 2/)).toBeInTheDocument()
    expect(screen.queryByText(/Daily limit increases/)).toBeNull()
  })
})
