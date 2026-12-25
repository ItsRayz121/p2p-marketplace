import type { SavedDeliveryAddress } from './api'
import { plural } from './fmt'

/** "Address updated, also in 3 listings and 1 open bid" */
export function savedAddressMessage(done: string, a: SavedDeliveryAddress): string {
  const parts = [
    a.updatedListings ? `${a.updatedListings} ${plural(a.updatedListings, 'listing')}` : '',
    a.updatedBids ? `${a.updatedBids} open ${plural(a.updatedBids, 'bid')}` : '',
  ].filter(Boolean)
  return parts.length ? `${done}, also in ${parts.join(' and ')}` : done
}
