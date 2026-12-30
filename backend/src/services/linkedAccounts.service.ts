import { db } from '../lib/prisma'
import { normalizeAddress } from '../lib/gas/gas.paymentGuards'
import { getBlockedAddresses } from '../lib/blockedAddresses'
import { addressPattern } from '../lib/addressRisk'
import { isCloudflareIp } from '../lib/cloudflareIps'
import { isSyntheticEmail } from '../lib/syntheticEmail'

/**
 * Accounts that look like one person, for the admin Scammer List.
 *
 * Linked when they share a wallet address (gas delivery, withdrawal or saved address), or signed up from
 * the same IP with the same full name. IP alone is not enough: mobile networks put thousands of people
 * behind one IP. One website account plus one Telegram account of the same person is not a duplicate
 * (see isOnePerson). Accounts with only the same name as a known-bad group are listed as "name" matches,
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

/**
 * Pure: the strongest reason each user is listed, and only the people behind that same reason.
 * A blocked wallet beats a shared wallet, which beats the sign-up IP.
 */
export function linkDetails(edges: Edge[], isBlocked: (address: string) => boolean = () => false): Map<string, { address?: string; with: string[] }> {
  const rank = (e: Edge) => (!e.address ? 0 : isBlocked(e.address) ? 2 : 1)
  const best = new Map<string, Edge>()
  for (const e of edges) for (const u of e.users) {
    const b = best.get(u)
    if (!b || rank(e) > rank(b)) best.set(u, e)
  }
  return new Map([...best].map(([u, e]) => [u, { ...(e.address ? { address: e.address } : {}), with: e.users.filter((o) => o !== u) }]))
}

type Identity = { email: string; telegramId: bigint | null; isBanned: boolean; tradingHold: boolean }

/**
 * Pure: a group that is just one person using RupChain on the website and in Telegram. Opening the
 * Telegram app makes a second account by itself, so the same IP and name on exactly one of each is normal.
 * Two website accounts, two Telegrams, or a banned or held account among them still count as linked.
 */
export function isOnePerson(group: RawGroup, edges: Edge[], users: Map<string, Identity>): boolean {
  const ids = [...group.users.keys()]
  if (ids.length !== 2) return false
  const pair = ids.map((id) => users.get(id))
  if (pair.some((u) => !u || u.isBanned || u.tradingHold)) return false
  const telegramOnly = pair.filter((u) => u!.telegramId !== null && isSyntheticEmail(u!.email)).length
  const websiteOnly = pair.filter((u) => u!.telegramId === null && !isSyntheticEmail(u!.email)).length
  return telegramOnly === 1 && websiteOnly === 1 && edges.some((e) => !e.address && ids.every((id) => e.users.includes(id)))
}

const MAX_GROUPS = 50
/** Same rule as the admin screen: not staff, not banned, not marked fine, and not fully on hold. */
const needsReview = (m: { isStaff: boolean; isBanned: boolean; cleared: boolean; tradingHold: boolean; canWithdraw: boolean }) =>
  !m.isStaff && !m.isBanned && !m.cleared && !(m.tradingHold && !m.canWithdraw)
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

/** Groups for the admin screen: the ones that still need a decision first, so reviewed ones never push them out. */
export async function getLinkedAccounts() {
  return (await getAllLinkedAccounts()).slice(0, MAX_GROUPS)
}

/** An address was just blocked: accounts marked "not suspicious" before that need a fresh look. */
export async function reopenLinkedTo(address: string): Promise<void> {
  const a = normalizeAddress(address)
  const ids = (await getAllLinkedAccounts())
    .filter((g) => g.addresses.some((x) => normalizeAddress(x.address) === a))
    .flatMap((g) => g.members.filter((m) => m.cleared).map((m) => m.id))
  if (ids.length > 0) await db.user.updateMany({ where: { id: { in: ids } }, data: { linkClearedAt: null } })
}

export async function getAllLinkedAccounts() {
  const blocked = await getBlockedAddresses()
  const [byAddress, sameIpAndName] = await Promise.all([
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
    db.$queryRaw<Array<{ ip: string; users: string[] }>>`
      SELECT "registrationIp" AS ip, array_agg(id) AS users FROM "User"
      WHERE "registrationIp" IS NOT NULL AND trim("fullName") <> ''
      GROUP BY "registrationIp", lower(trim("fullName"))
      HAVING count(*) > 1`,
  ])

  // Cloudflare's own addresses are the site's proxy, shared by everyone.
  const byIpAndName: Edge[] = sameIpAndName.filter((r) => !isCloudflareIp(r.ip)).map((r) => ({ users: r.users }))

  const select = {
    id: true, username: true, email: true, avatarUrl: true, fullName: true, createdAt: true, role: true,
    isBanned: true, isSuspended: true, tradingHold: true, restrictedFeatures: true, linkClearedAt: true, kycLevel: true, telegramId: true,
  } as const
  const edges: Edge[] = [...byAddress, ...byIpAndName]
  const merged = mergeLinks(edges)
  const details = linkDetails(edges, (a) => blocked.has(normalizeAddress(a)))
  const known = await db.user.findMany({ where: { id: { in: merged.flatMap((g) => [...g.users.keys()]) } }, select })
  const users = new Map(known.map((u) => [u.id, u]))

  const usesBlocked = (g: RawGroup) => [...g.addresses].some((a) => blocked.has(normalizeAddress(a)))
  const raw = merged.filter((g) => usesBlocked(g) || !isOnePerson(g, edges, users))

  const isBad = (g: RawGroup) =>
    usesBlocked(g) ||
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
        const { role, restrictedFeatures, linkClearedAt, telegramId: _telegramId, ...rest } = u
        const d = link === 'name' ? undefined : details.get(id)
        const names = (d?.with ?? []).map((o) => users.get(o)?.username).filter((n): n is string => !!n)
        return [{ ...rest, link, cleared: linkClearedAt !== null, sharedAddress: d?.address ?? null, sharedWith: names.slice(0, 5), sharedMore: Math.max(0, names.length - 5), isStaff: role === 'admin' || role === 'super_admin', canWithdraw: !restrictedFeatures.includes('withdraw') }]
      }).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()),
    }))
    .map((g) => ({ g, open: g.members.some(needsReview), blocked: g.addresses.some((x) => x.blocked) }))
    .sort((a, b) => Number(b.open) - Number(a.open) || Number(b.blocked) - Number(a.blocked) || b.g.members.length - a.g.members.length)
    .map(({ g }) => g)
}
