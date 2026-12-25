import type { SavedDeliveryAddress } from './api'
import { plural } from './fmt'
import { toast } from './toast'

/** "Address updated, also in 3 listings and 1 open bid" */
export function savedAddressMessage(done: string, a: SavedDeliveryAddress): string {
  const parts = [
    a.updatedListings ? `${a.updatedListings} ${plural(a.updatedListings, 'listing')}` : '',
    a.updatedBids ? `${a.updatedBids} open ${plural(a.updatedBids, 'bid')}` : '',
    a.updatedTrades ? `${a.updatedTrades} open ${plural(a.updatedTrades, 'trade')}` : '',
  ].filter(Boolean)
  const last = parts.pop()
  return last ? `${done}, also in ${parts.length ? `${parts.join(', ')} and ${last}` : last}` : done
}

/** Set when someone had already started sending to the old address. */
export function savedAddressWarning(a: SavedDeliveryAddress): string | null {
  const n = a.warnedTrades
  if (!n) return null
  return `${n} ${plural(n, 'trade')} may already be paying your old address. We alerted the other person. Check the trade chat now.`
}

/** The toasts after adding or editing a saved address. */
export function announceSavedAddress(done: string, a: SavedDeliveryAddress) {
  toast.success(savedAddressMessage(done, a))
  const warning = savedAddressWarning(a)
  if (warning) toast.error('Trade in progress', warning)
}
