import { Prisma } from '@prisma/client'
import { db } from '../lib/prisma'
import { assertTokenAddressFormat } from '../ctm/ctm.address'
import { AppError } from '../lib/errors'

/**
 * Listings and open bids hold their own copy of the owner's receiving address. When a saved address changes,
 * this finds every copy of the old one so it can be replaced together with the saved address.
 *
 * Trades are never touched: the other person may already have sent to the address the trade was opened with.
 */

const CTM = 'CTM' // network key of community token addresses in the address book
const CTM_ADDRESS_MAX = 100 // CtmListing.settlementMethod
const OPEN_BID = ['pending', 'accepted_pending_buyer']

export interface AddressSlot { id?: string; coin: string; network: string }
type Destination = { method: string; network?: string | null; address: string; label?: string }

const norm = (a: string) => { const t = a.trim(); return /^0x/i.test(t) ? t.toLowerCase() : t }
const kind = (a: string) => (a.includes('@') ? 'email' : /^0x/i.test(a.trim()) ? '0x' : 'other')
const same = (a: string | null | undefined, b: string) => (a ?? '').trim().toLowerCase() === b.toLowerCase()

/**
 * The addresses `slot` replaces, from the owner's own change history:
 *  - earlier versions of this saved address, and
 *  - when it is the only one saved for its token/network, addresses that were removed there
 *    (removing the old address and adding the new one is also "changing" it).
 * Anything still in the address book is left alone.
 */
async function replacedAddresses(userId: string, slot: AddressSlot, next: string) {
  const [siblings, logs] = await Promise.all([
    db.savedAddress.findMany({ where: { userId, coin: slot.coin, network: slot.network }, select: { id: true, address: true } }),
    db.auditLog.findMany({
      where: { actorId: userId, targetType: 'SavedAddress', action: { in: ['SAVED_ADDRESS_EDITED', 'SAVED_ADDRESS_REMOVED'] } },
      select: { targetId: true, metadata: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
  ])
  const others = siblings.filter((s) => s.id !== slot.id)
  const kept = new Set([next, ...others.map((s) => s.address)].map(norm))
  const own = new Set<string>()
  const inferred = new Set<string>()

  const current = siblings.find((s) => s.id === slot.id)
  if (current) own.add(norm(current.address))
  for (const log of logs) {
    const meta = (log.metadata ?? {}) as { coin?: string; network?: string; address?: string; before?: { address?: string } }
    const old = meta.before?.address ?? meta.address
    if (!old || meta.coin !== slot.coin || meta.network !== slot.network) continue
    if (slot.id && log.targetId === slot.id) own.add(norm(old))
    else if (others.length === 0 && kind(old) === kind(next)) inferred.add(norm(old))
  }
  for (const k of kept) { own.delete(k); inferred.delete(k) }
  return { own, inferred }
}

/** Database writes that move the owner's live listings and open bids to `next`. Run them with the saved-address write. */
export async function planAddressSync(userId: string, slot: AddressSlot, next: string) {
  const { own, inferred } = await replacedAddresses(userId, slot, next)
  const writes: Prisma.PrismaPromise<unknown>[] = []
  let listings = 0
  let bids = 0
  if (own.size === 0 && inferred.size === 0) return { writes, listings, bids }

  const isOld = (a: string | null | undefined) => !!a && (own.has(norm(a)) || inferred.has(norm(a)))
  const swap = (dests: unknown, matches: (d: Destination) => boolean) => {
    const list = Array.isArray(dests) ? (dests as Destination[]) : []
    let changed = false
    const out = list.map((d) => {
      if (!isOld(d.address) || !matches(d)) return d
      changed = true
      return { ...d, address: next }
    })
    return { changed, out }
  }

  if (slot.network === CTM) {
    const token = { symbol: { equals: slot.coin, mode: 'insensitive' as const } }
    const tokenShape = { select: { symbol: true, addressRegex: true, addressExample: true } }
    // Refuses the change when the address does not fit the token. For an address that is only inferred to
    // be a replacement, the listing is skipped instead.
    const fits = (t: Parameters<typeof assertTokenAddressFormat>[0], old: string, deliveryType: string | null) => {
      try {
        if (next.length > CTM_ADDRESS_MAX) throw new AppError('VALIDATION_ERROR', `Address is too long (max ${CTM_ADDRESS_MAX} characters)`, 400)
        assertTokenAddressFormat(t, next, deliveryType)
        return true
      } catch (err) {
        if (own.has(norm(old))) throw err
        return false
      }
    }
    const [mine, requestBids, listingBids] = await Promise.all([
      db.ctmListing.findMany({
        where: { side: 'buy', merchantProfile: { userId }, token, status: { notIn: ['completed', 'cancelled'] } },
        select: { id: true, settlementMethod: true, tokenDeliveryType: true, token: tokenShape },
      }),
      db.ctmBid.findMany({
        where: { bidderId: userId, status: { in: OPEN_BID }, buyerSettlementId: { not: null }, request: { token } },
        select: { id: true, buyerSettlementId: true, request: { select: { token: tokenShape } } },
      }),
      db.ctmListingBid.findMany({
        where: { bidderId: userId, status: { in: OPEN_BID }, buyerSettlementId: { not: null }, listing: { token } },
        select: { id: true, buyerSettlementId: true, listing: { select: { tokenDeliveryType: true, token: tokenShape } } },
      }),
    ])
    for (const l of mine) {
      if (!isOld(l.settlementMethod) || !fits(l.token, l.settlementMethod, l.tokenDeliveryType)) continue
      writes.push(db.ctmListing.update({ where: { id: l.id }, data: { settlementMethod: next } }))
      listings++
    }
    for (const b of requestBids) {
      if (!isOld(b.buyerSettlementId) || !fits(b.request.token, b.buyerSettlementId!, null)) continue
      writes.push(db.ctmBid.update({ where: { id: b.id }, data: { buyerSettlementId: next } }))
      bids++
    }
    for (const b of listingBids) {
      if (!isOld(b.buyerSettlementId) || !fits(b.listing.token, b.buyerSettlementId!, b.listing.tokenDeliveryType)) continue
      writes.push(db.ctmListingBid.update({ where: { id: b.id }, data: { buyerSettlementId: next } }))
      bids++
    }
    return { writes, listings, bids }
  }

  // USDT receiving accounts: the saved `network` is a chain (BEP20, Aptos) or an exchange (Binance, OKX, …).
  const [ads, ctm] = await Promise.all([
    db.ad.findMany({
      where: { userId, side: 'buy', status: { not: 'completed' } },
      select: { id: true, network: true, networks: true, tokenDeliveryTypes: true, settlementMethod: true, settlementDestinations: true },
    }),
    db.ctmListing.findMany({
      where: { merchantProfile: { userId }, paymentCurrency: 'USDT', status: { notIn: ['completed', 'cancelled'] } },
      select: { id: true, usdtSettlementDestinations: true },
    }),
  ])
  for (const ad of ads) {
    const stored = Array.isArray(ad.settlementDestinations) ? ad.settlementDestinations : []
    if (stored.length > 0) {
      const { changed, out } = swap(stored, (d) => same(d.method === 'wallet_blockchain' ? d.network : d.method, slot.network))
      if (!changed) continue
      // settlementMethod mirrors the first destination (see createAd).
      writes.push(db.ad.update({
        where: { id: ad.id },
        data: { settlementDestinations: out as unknown as Prisma.InputJsonValue, settlementMethod: out[0]!.address },
      }))
      listings++
    } else if (isOld(ad.settlementMethod)) {
      const usedOn = [ad.network, ...ad.networks, ...ad.tokenDeliveryTypes]
      if (!usedOn.some((n) => same(n, slot.network))) continue
      writes.push(db.ad.update({ where: { id: ad.id }, data: { settlementMethod: next } }))
      listings++
    }
  }
  for (const l of ctm) {
    const { changed, out } = swap(l.usdtSettlementDestinations, (d) => same(d.method, slot.network))
    if (!changed) continue
    writes.push(db.ctmListing.update({ where: { id: l.id }, data: { usdtSettlementDestinations: out as unknown as Prisma.InputJsonValue } }))
    listings++
  }
  return { writes, listings, bids }
}
