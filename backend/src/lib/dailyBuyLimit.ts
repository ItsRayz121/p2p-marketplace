import { Prisma } from '@prisma/client'
import { AppError } from './errors'

const WINDOW_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

type Amount = Prisma.Decimal | number | string

/**
 * The 24h window is over, or never started. `dailyBuyReset` is null until a user's
 * first buy, so null MUST count as over: otherwise the reset time is never written
 * and the "daily" counter silently becomes a lifetime one.
 */
function windowIsOver(reset: Date | null | undefined, now: Date): boolean {
  return !reset || now >= reset
}

/** What the user has used of today's limit, for display. */
export function currentDailyBuyUsed(
  user: { dailyBuyUsed: Amount | null; dailyBuyReset: Date | null },
  now = new Date(),
): number {
  return windowIsOver(user.dailyBuyReset, now) ? 0 : Number(user.dailyBuyUsed ?? 0)
}

const pkr = (n: Prisma.Decimal) => `PKR ${n.toDecimalPlaces(0, Prisma.Decimal.ROUND_DOWN).toNumber().toLocaleString('en-US')}`

/**
 * Check a buy against the buyer's daily limit and return the fields to save.
 * Throws DAILY_LIMIT_EXCEEDED when it does not fit. Call it with a row locked
 * FOR UPDATE and write the result in the same transaction.
 *
 * @param viewer who sees the error: 'self' is the buyer, 'counterparty' the seller
 *               (who must not be shown the buyer's figures)
 */
export function applyDailyBuy(
  buyer: { dailyBuyUsed: Amount; dailyBuyLimit: Amount; dailyBuyReset: Date | null },
  fiatAmount: Amount,
  viewer: 'self' | 'counterparty',
  now = new Date(),
): { dailyBuyUsed: Prisma.Decimal; dailyBuyReset: Date } {
  const over = windowIsOver(buyer.dailyBuyReset, now)
  const used = new Prisma.Decimal(over ? 0 : buyer.dailyBuyUsed)
  const reset = over ? new Date(now.getTime() + WINDOW_MS) : buyer.dailyBuyReset!
  const limit = new Prisma.Decimal(buyer.dailyBuyLimit)
  const total = used.add(fiatAmount)

  if (total.gt(limit)) {
    let message: string
    if (viewer === 'counterparty') {
      message = "This trade is over the buyer's daily buying limit. Try a smaller amount or another ad."
    } else if (used.lte(0)) {
      message = `This trade is over your daily buying limit of ${pkr(limit)}. Try a smaller amount.`
    } else {
      const hours = Math.max(1, Math.ceil((reset.getTime() - now.getTime()) / HOUR_MS))
      const left = Prisma.Decimal.max(limit.sub(used), 0)
      message = `You have ${pkr(left)} left of your daily buying limit. It resets in about ${hours} hour${hours === 1 ? '' : 's'}.`
    }
    throw new AppError('DAILY_LIMIT_EXCEEDED', message, 400)
  }

  return { dailyBuyUsed: total, dailyBuyReset: reset }
}
