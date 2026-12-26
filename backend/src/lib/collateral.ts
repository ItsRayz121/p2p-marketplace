import type { Prisma } from '@prisma/client'

/**
 * Take a released or seized collateral lock back off the ONE wallet it was placed in. Taking it off every wallet
 * of the coin would push the others' lockedBalance below zero, and `balance - lockedBalance` would then report
 * money that is not there. Call it inside the transaction that claimed the lock.
 */
export async function releaseLockedAmount(
  tx: Prisma.TransactionClient,
  lock: { userId: string; coin: string; walletId: string | null; amount: Prisma.Decimal },
): Promise<void> {
  // A lock from before walletId was stored: use the wallet that holds at least that much locked.
  const walletId = lock.walletId ?? (await tx.wallet.findFirst({
    where: { userId: lock.userId, coin: lock.coin, lockedBalance: { gte: lock.amount } },
    orderBy: { lockedBalance: 'desc' },
    select: { id: true },
  }))?.id
  if (!walletId) return
  await tx.wallet.updateMany({ where: { id: walletId }, data: { lockedBalance: { decrement: lock.amount } } })
}
