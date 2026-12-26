import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const updateAd = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => ({})))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams('edit=a1') }))
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { kycStatus: 'approved' } }) }))
vi.mock('@/components/maker/MakerGuard', () => ({ MakerGuard: ({ children }: { children: React.ReactNode }) => children }))
vi.mock('@/hooks/useLogoRegistry', () => ({ useLogoRegistry: () => null }))
vi.mock('@/lib/api', () => ({
  apiRequest: async () => [{ id: 'mine', type: 'easypaisa', accountName: 'A', mobileNumber: '0300' }],
  savedTermsApi: { getAll: async () => [] },
  walletApi: { getSavedAddresses: async () => [] },
  marketplaceApi: { getRate: async () => ({ rate: 285 }), getUsdtInsight: async () => null },
  adsApi: {
    updateAd,
    getAd: async () => ({ side: 'sell', network: 'BEP20', networks: ['BEP20'], priceType: 'fixed', price: '285', minOrder: '10', maxOrder: '100', availableAmount: '100', paymentMethods: ['removed', 'mine'], tokenDeliveryTypes: ['wallet_blockchain'], tradeWindow: 45, terms: '' }),
  },
}))
import Page from '@/app/(platform)/create-ad/page'

afterEach(cleanup)

it('drops an account that was removed since the ad was posted, and offers no price type change it could not save', async () => {
  render(<Page />)
  expect(await screen.findByRole('button', { name: 'Fixed Price' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Float/ })).toBeNull()
  fireEvent.submit(document.querySelector('form')!)
  await waitFor(() => expect(updateAd).toHaveBeenCalled())
  expect(updateAd.mock.calls[0]![1]).toMatchObject({ paymentMethods: ['mine'], price: 285 })
})
