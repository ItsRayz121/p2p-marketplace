import { db } from './prisma'
import { AppError } from './errors'
import { checkAddress } from './addressRisk'
import { logger } from './logger'
import { getOwnWallets, normalizeAddress, parseAddressList } from './gas/gas.paymentGuards'
import { computeModerationStatus, recordModerationAction } from './moderation'
import { pauseUserListings } from './tradingHold'
import { createAdminNotif } from '../services/adminNotification.service'

/** Config key: comma separated wallet addresses we never send gas or withdrawals to. */
export const BLOCKED_ADDRESSES_KEY = 'blocked_payout_addresses'

/** Used until an admin saves the list for the first time. The December 2026 gas fraud paid out here. */
const DEFAULT_BLOCKED = ['0x467da810050d0e426875d350c6ae10e4508f4ed1']

export async function getBlockedAddresses(): Promise<Set<string>> {
  const row = await db.platformConfig.findUnique({ where: { key: BLOCKED_ADDRESSES_KEY } })
  return new Set(row ? parseAddressList(row.value) : DEFAULT_BLOCKED)
}

export async function setAddressBlocked(address: string, blocked: boolean): Promise<void> {
  const set = await getBlockedAddresses()
  const a = normalizeAddress(address)
  if (blocked) set.add(a)
  else set.delete(a)
  const value = [...set].join(',')
  await db.platformConfig.upsert({
    where: { key: BLOCKED_ADDRESSES_KEY },
    create: { key: BLOCKED_ADDRESSES_KEY, value },
    update: { value },
  })
}

/**
 * Trading hold plus no withdrawals. Staff accounts are skipped, and an account that already has both
 * is left alone. Login, chat and appeals keep working, and an admin can release it at any time.
 */
export async function holdAccounts(userIds: string[], reason: string, adminId: string | null): Promise<string[]> {
  if (userIds.length === 0) return []
  const users = await db.user.findMany({
    where: { id: { in: userIds }, role: { notIn: ['admin', 'super_admin'] } },
    select: {
      id: true, isBanned: true, isSuspended: true, bannedUntil: true, underReview: true,
      tradingHold: true, restrictedFeatures: true,
    },
  })
  const held: string[] = []
  for (const u of users) {
    const canWithdraw = !u.restrictedFeatures.includes('withdraw')
    if (u.tradingHold && !canWithdraw) continue
    await db.user.update({
      where: { id: u.id },
      data: {
        linkClearedAt: null, // an earlier "not suspicious" no longer stands
        ...(u.tradingHold ? {} : { tradingHold: true, tradingHoldReason: reason, tradingHoldSince: new Date(), tradingHoldBy: adminId }),
        ...(canWithdraw
          ? { restrictedFeatures: [...u.restrictedFeatures, 'withdraw'], restrictionReason: reason, restrictedAt: new Date(), restrictedBy: adminId }
          : {}),
      },
    })
    await pauseUserListings(u.id)
    const status = computeModerationStatus(u)
    await recordModerationAction({ targetUserId: u.id, moderatorId: adminId, action: 'trading_hold', reason, previousStatus: status, newStatus: status })
    held.push(u.id)
  }
  return held
}

/** A blocked address was used: hold the account behind it and tell admins (at most 5 times per address). */
export async function onBlockedAddressUsed(address: string, userId: string | null, what: string): Promise<void> {
  try {
    if (userId) await holdAccounts([userId], 'Security review of a payout address. Contact support.', null)
    await createAdminNotif({
      category: 'GAS',
      title: 'Blocked address used again',
      body: `${what} asked us to pay ${address}, which is on the blocked list. Nothing was sent.${userId ? ' The account is now on hold and cannot withdraw.' : ' It was a guest, so there is no account to hold.'}`,
      href: '/admin/scammer-list',
      metadata: { address, userId },
      repeatKey: `blocked-address:${normalizeAddress(address)}`,
      telegram: true,
    })
  } catch (err) {
    logger.error({ err, address, userId }, 'could not hold the account behind a blocked address')
  }
}

export async function assertAddressAllowed(address: unknown, userId: string | null, what: string): Promise<void> {
  if (typeof address !== 'string' || !address.trim()) return // the route's own validation reports this
  const a = normalizeAddress(address)
  if ((await getBlockedAddresses()).has(a)) {
    await onBlockedAddressUsed(address.trim(), userId, what)
    throw new AppError('ADDRESS_BLOCKED', 'We cannot send to this address. Contact support if you think this is a mistake.', 403)
  }
  const risk = checkAddress(address)
  const reason = risk?.level === 'fake' ? risk.reason
    : (await getOwnWallets()).has(a) ? 'This is a RupChain wallet. Enter the address of your own wallet.' : null
  if (!reason) return
  await createAdminNotif({
    category: 'GAS',
    title: 'Fake or wrong address refused',
    body: `${what} asked us to pay ${address.trim()}. ${reason} Nothing was created.`,
    href: userId ? `/admin/users/${userId}` : '/admin/scammer-list',
    metadata: { address: address.trim(), userId },
    repeatKey: `fake-address:${userId ?? 'guest'}`, // per person, so typing many addresses cannot flood admins
    telegram: false,
  })
  throw new AppError('INVALID_ADDRESS', reason, 400)
}
