// Where a trader gets paid (wallet address, exchange UID, JazzCash number, IBAN) is private
// until a trade starts. Listings are readable by anyone, and a public address invites
// look-alike "poisoned" addresses and people pretending to be the seller. The owner still
// gets everything; the trade itself reads the stored row, never what this returns.

type Dest = { method: string; network?: string | null; address: string; label?: string }

/** Last 3 characters only, enough to tell two accounts of one trader apart. */
export function maskRef(ref: string): string {
  const s = ref.replace(/\s+/g, '')
  return s.length > 6 ? `•••• ${s.slice(-3)}` : '••••'
}

export function maskMethods<T extends { id: string; ref?: string }>(methods: T[]): Omit<T, 'accountName'>[] {
  return methods.map((m) => {
    const { accountName: _name, ...rest } = m as T & { accountName?: string }
    return (rest.ref ? { ...rest, ref: maskRef(rest.ref) } : rest) as Omit<T, 'accountName'>
  })
}

/** Keep the choices (method and network), drop the addresses. */
function hideAddresses(dests: unknown): Omit<Dest, 'label'>[] | null {
  if (!Array.isArray(dests) || dests.length === 0) return null
  return (dests as Dest[]).map((d) => ({ method: d.method, ...(d.network !== undefined ? { network: d.network } : {}), address: '' }))
}

export function publicCtmListing<T extends object>(l: T): T {
  const x = l as T & { usdtSettlementDestinations?: unknown }
  return { ...l, settlementMethod: '', usdtSettlementDestinations: hideAddresses(x.usdtSettlementDestinations), reviewNote: null, reviewedBy: null, reviewedAt: null }
}

interface AdLike { settlementMethod: string | null; settlementDestinations: unknown; tokenDeliveryTypes: string[]; networks: string[]; network: string | null }

export function publicAd<T extends AdLike>(ad: T): T {
  let dests = hideAddresses(ad.settlementDestinations)
  if (!dests && ad.settlementMethod) {
    // Older ads hold one address and no list: name its method so the page can still offer it.
    const method = ad.tokenDeliveryTypes.find((t) => t !== 'wallet_blockchain') ?? 'wallet_blockchain'
    dests = [{ method, network: method === 'wallet_blockchain' ? (ad.networks[0] ?? ad.network) : null, address: '' }]
  }
  return { ...ad, settlementMethod: null, settlementDestinations: dests }
}
