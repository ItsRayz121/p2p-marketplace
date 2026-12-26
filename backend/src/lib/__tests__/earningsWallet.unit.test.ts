import { describe, expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
import { creditEarningsTx, EARNINGS_NETWORK } from '../earningsWallet'

describe('creditEarningsTx', () => {
  it('pays into the BEP20 wallet even when the user only has a TRC20 one, and writes one ledger row', async () => {
    const amount = new Prisma.Decimal('1.72')
    const upsert = vi.fn(async (_a: unknown) => ({ id: 'w1', balance: amount }))
    const create = vi.fn(async (_a: unknown) => ({}))
    const findFirst = vi.fn(async () => ({ network: 'TRC20' }))
    const tx = { wallet: { upsert, findFirst }, transaction: { create } } as unknown as Prisma.TransactionClient
    const w = await creditEarningsTx(tx, { userId: 'u', amount, type: 'referral_reward', metadata: { source: 'x' } })
    expect(EARNINGS_NETWORK).toBe('BEP20')
    expect(w.id).toBe('w1')
    expect(findFirst).not.toHaveBeenCalled()
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId_coin_network: { userId: 'u', coin: 'USDT', network: 'BEP20' } },
      update: { balance: { increment: amount } },
    }))
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ walletId: 'w1', type: 'referral_reward', amount, status: 'completed' }) })
  })
})
