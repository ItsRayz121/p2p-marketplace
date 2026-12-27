// Limits for people who buy gas without an account. Logged-in users have their own limits.
import { db } from '../prisma'
import { redis } from '../redis'
import { env } from '../env'
import { AppError } from '../errors'
import { ipLimitKey } from '../clientIpKey'

const DAY_SECS = 86_400
const GUEST_ORDERS_PER_ADDRESS = 2

/** At most two orders a day to one wallet for guests. `0xAB…` and `0xab…` are the same wallet. */
export async function assertGuestDestinationLimit(userId: string | null, toAddress: string): Promise<void> {
  if (userId) return
  const todayStart = new Date()
  todayStart.setHours(0, 0, 0, 0)
  const isHex = /^0x[0-9a-f]+$/i.test(toAddress)
  // One order at a time per wallet, so several sent together can't all be counted as the first.
  const turn = await redis.set(`gas_guest_dest:${isHex ? toAddress.toLowerCase() : toAddress}`, '1', 'EX', 5, 'NX')
  if (turn !== 'OK') {
    throw new AppError('RATE_LIMITED', 'An order for this address was just created. Please wait a few seconds and try again.', 429)
  }
  const count = await db.gasFeeOrder.count({
    where: { toAddress: isHex ? { equals: toAddress, mode: 'insensitive' } : toAddress, createdAt: { gte: todayStart } },
  })
  if (count >= GUEST_ORDERS_PER_ADDRESS) {
    throw new AppError('DEST_LIMIT_EXCEEDED', 'Maximum 2 gas orders to the same destination per day for guest users.', 400)
  }
}

/**
 * Create a guest order within the daily spend limit. The amount is added first and checked after,
 * in one step, so orders sent at the same moment can't all pass the check. It is given back when
 * the order is refused or could not be saved.
 */
export async function withinGuestSpendLimit<T>(userId: string | null, ip: string, amount: number, create: () => Promise<T>): Promise<T> {
  if (userId) return create()
  const key = `gas_guest_spend:${ipLimitKey(ip)}:${new Date().toISOString().slice(0, 10)}`
  const total = Number(await redis.incrbyfloat(key, amount))
  await redis.expire(key, DAY_SECS)
  try {
    if (!(total <= env.GAS_GUEST_DAILY_LIMIT_USD)) {
      throw new AppError(
        'GUEST_LIMIT_EXCEEDED',
        `Guest orders are limited to $${env.GAS_GUEST_DAILY_LIMIT_USD} per day. Please create an account for higher limits.`,
        400,
      )
    }
    return await create()
  } catch (err) {
    await redis.incrbyfloat(key, -amount).catch(() => undefined) // the key expires within a day anyway
    throw err
  }
}
