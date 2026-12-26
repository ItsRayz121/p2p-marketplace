import { Prisma } from '@prisma/client'

/**
 * Network label of the RupChain USDT balance that earnings are paid into. It must be one the Wallet page
 * shows and withdrawals are sent on. Never copy the network of "whichever USDT wallet exists": accounts used
 * to start with an empty TRC20 wallet, so earnings landed where their owner could not see them.
 */
export const EARNINGS_NETWORK = 'BEP20'

/** Credit earnings (referral, points, tasks) to the user's USDT balance and write the ledger row, inside the caller's transaction. */
export async function creditEarningsTx(
  tx: Prisma.TransactionClient,
  e: { userId: string; amount: Prisma.Decimal; type: 'referral_reward' | 'airdrop_redeem' | 'task_reward'; metadata: Prisma.InputJsonObject },
): Promise<{ id: string; balance: Prisma.Decimal }> {
  const wallet = await tx.wallet.upsert({
    where: { userId_coin_network: { userId: e.userId, coin: 'USDT', network: EARNINGS_NETWORK } },
    create: { userId: e.userId, coin: 'USDT', network: EARNINGS_NETWORK, balance: e.amount, lockedBalance: new Prisma.Decimal(0) },
    update: { balance: { increment: e.amount } },
  })
  await tx.transaction.create({
    data: { walletId: wallet.id, type: e.type, amount: e.amount, fee: new Prisma.Decimal(0), status: 'completed', metadata: e.metadata },
  })
  return wallet
}
