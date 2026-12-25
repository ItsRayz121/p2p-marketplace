import { expect, it } from 'vitest'
import { savedAddressMessage, savedAddressWarning } from '@/lib/savedAddressMessage'

const a = { id: '1', coin: 'RUBI', network: 'CTM', address: 'R1', label: 'x' }

it('says where else a changed address was applied', () => {
  expect(savedAddressMessage('Address updated', a)).toBe('Address updated')
  expect(savedAddressMessage('Address updated', { ...a, updatedListings: 1, updatedBids: 0 })).toBe('Address updated, also in 1 listing')
  expect(savedAddressMessage('Address updated', { ...a, updatedListings: 3, updatedBids: 2 })).toBe('Address updated, also in 3 listings and 2 open bids')
  expect(savedAddressMessage('Address updated', { ...a, updatedListings: 1, updatedBids: 1, updatedTrades: 1 })).toBe('Address updated, also in 1 listing, 1 open bid and 1 open trade')
})

it('warns only when someone may already be paying the old address', () => {
  expect(savedAddressWarning({ ...a, updatedTrades: 2, warnedTrades: 0 })).toBeNull()
  expect(savedAddressWarning({ ...a, warnedTrades: 1 })).toContain('1 trade may already be paying your old address')
})
