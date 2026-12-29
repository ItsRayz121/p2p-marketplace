import { db } from '../lib/prisma'
import { normalizeAddress } from '../lib/gas/gas.paymentGuards'
import { getBlockedAddresses } from '../lib/blockedAddresses'
import { addressPattern } from '../lib/addressRisk'

/**
 * Accounts that look like one person, for the admin Scammer List.
 *
 * Linked when they share a wallet address (gas delivery, withdrawal or saved address), or signed up from
 * the same IP with the same full name. IP alone is not enough: mobile networks put thousands of people
 * behind one IP. Accounts with only the same name as a known-bad group are listed as "name" matches,
 * a hint and not proof.
 */
export type LinkKind = 'address' | 'ip' | 'name'
export interface Edge { users: string[]; address?: string }
export interface RawGroup { users: Map<string, LinkKind>; addresses: Set<string> }

/** Pure: merge edges that share a user into groups. */
export function mergeLinks(edges: Edge[]): RawGroup[] {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== undefined && parent.get(r) !== r) r = parent.get(r)!
    parent.set(x, r)
    return r
  }
  for (const e of edges) for (const u of e.users) parent.set(find(u), find(e.users[0]!))

  const groups = new Map<string, RawGroup>()
  for (const e of edges) {
    if (e.users.length === 0) continue
    const root = find(e.users[0]!)
    const g = groups.get(root) ?? { users: new Map<string, LinkKind>(), addresses: new Set<string>() }
    if (e.address) g.addresses.add(e.address)
    for (const u of e.users) if (e.address || !g.users.has(u)) g.users.set(u, e.address ? 'address' : 'ip')
    groups.set(root, g)
  }
  return [...groups.values()]
}

/** Pure: who each user shares a wallet or sign-up IP with, so the admin can see why they are listed. */
export function linkDetails(edges: Edge[]): Map<string, { address?: string; with: string[] }> {
  const out = new Map<string, { address?: string; with: string[] }>()
  for (const e of edges) for (const u of e.users) {
    const d = out.get(u) ?? { with: [] }
    // A shared wallet is the stronger reason, so it replaces an IP match.
    if (e.address && !d.address) { d.address = e.address; d.with = [] }
    if (!d.address || e.address) for (const o of e.users) if (o !== u && !d.with.includes(o)) d.with.push(o)
    out.set(u, d)
  }
  return out
}

const MAX_GROUPS = 50
const nameKey = (n: string) => n.trim().toLowerCase()

/**
 * Users who gave an address nobody normal has (0xcdcd…, all zeros). New orders to those are refused,
 * so this mostly finds what came in earlier. The database only narrows it down; addressPattern decides.
 */
export async function getUnusualAddresses(): Promise<Map<string, string>> {
  const rows = await db.$queryRaw<Array<{ uid: string; address: string }>>`
    SELECT uid, address FROM (
      SELECT "userId" AS uid, "toAddress" AS address FROM "GasFeeOrder" WHERE "userId" IS NOT NULL
      UNION SELECT "userId", "toAddress" FROM "Withdrawal"
      UNION SELECT "userId", address FROM "SavedAddress"
    ) used
    WHERE length(address) >= 32 AND address ~* '(.)\\1{6}|(.{2,9})\\2\\2|(.{10,32})\\3'
    LIMIT 2000`
  return new Map(rows.filter((r) => addressPattern(r.address)).map((r) => [r.uid, r.address]))
}

export async function getLinkedAccounts() {
  const blocked = await getBlockedAddresses()
  const [byAddress, byIpAndName] = await Promise.all([
    // TON is left out: exchanges there share one address between customers and tell them apart by memo.
    db.$queryRaw<Array<{ address: string; users: string[] }>>`
      SELECT min(address) AS address, array_agg(DISTINCT uid) AS users
      FROM (
        SELECT "userId" AS uid, "toAddress" AS address FROM "GasFeeOrder"
          WHERE "userId" IS NOT NULL AND NOT ("isFreeGrant" AND "gasFreeCodeId" IS NULL) AND chain::text <> 'TON'
        UNION SELECT "userId", "toAddress" FROM "Withdrawal" WHERE upper(network) <> 'TON'
        UNION SELECT "userId", address FROM "SavedAddress" WHERE upper(network) <> 'TON'
      ) used
      GROUP BY lower(address)
      HAVING count(DISTINCT uid) > 1 OR lower(min(address)) = ANY(${[...blocked]}::text[])`,
    db.$queryRaw<Array<{ users: string[] }>>`
      SELECT array_agg(id) AS users FROM "User"
      WHERE "registrationIp" IS NOT NULL AND trim("fullName") <> ''
      GROUP BY "registrationIp", lower(trim("fullName"))
      HAVING count(*) > 1`,
  ])

  const select = {
    id: true, username: true, email: true, avatarUrl: true, fullName: true, createdAt: true, role: true,
    isBanned: true, isSuspended: true, tradingHold: true, restrictedFeatures: true, linkClearedAt: true,
  } as const
  const edges: Edge[] = [...byAddress, ...byIpAndName]
  const raw = mergeLinks(edges)
  const details = linkDetails(edges)
  const known = await db.user.findMany({ where: { id: { in: raw.flatMap((g) => [...g.users.keys()]) } }, select })
  const users = new Map(known.map((u) => [u.id, u]))

  const isBad = (g: RawGroup) =>
    [...g.addresses].some((a) => blocked.has(normalizeAddress(a))) ||
    [...g.users.keys()].some((id) => users.get(id)?.isBanned || users.get(id)?.tradingHold)

  const badNames = [...new Set(raw.filter(isBad).flatMap((g) => [...g.users.keys()].map((id) => nameKey(users.get(id)?.fullName ?? ''))))].filter(Boolean)
  const sameName = badNames.length === 0 ? [] : await db.user.findMany({
    where: { OR: badNames.map((n) => ({ fullName: { equals: n, mode: 'insensitive' as const } })) },
    select, take: 200,
  })
  for (const g of raw.filter(isBad)) {
    const names = new Set([...g.users.keys()].map((id) => nameKey(users.get(id)?.fullName ?? '')))
    for (const u of sameName) {
      if (g.users.has(u.id) || !names.has(nameKey(u.fullName))) continue
      users.set(u.id, u)
      g.users.set(u.id, 'name')
    }
  }

  return raw
    .map((g) => ({
      addresses: [...g.addresses].map((address) => ({ address, blocked: blocked.has(normalizeAddress(address)) })),
      members: [...g.users].flatMap(([id, link]) => {
        const u = users.get(id)
        if (!u) return []
        const { role, restrictedFeatures, linkClearedAt, ...rest } = u
        const d = link === 'name' ? undefined : details.get(id)
        const names = (d?.with ?? []).map((o) => users.get(o)?.username).filter((n): n is string => !!n)
        return [{ ...rest, link, cleared: linkClearedAt !== null, sharedAddress: d?.address ?? null, sharedWith: names.slice(0, 5), sharedMore: Math.max(0, names.length - 5), isStaff: role === 'admin' || role === 'super_admin', canWithdraw: !restrictedFeatures.includes('withdraw') }]
      }).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    }))
    .sort((a, b) => Number(b.addresses.some((x) => x.blocked)) - Number(a.addresses.some((x) => x.blocked)) || b.members.length - a.members.length)
    .slice(0, MAX_GROUPS)
}
