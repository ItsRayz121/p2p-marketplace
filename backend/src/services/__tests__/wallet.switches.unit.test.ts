import { beforeEach, describe, expect, it, vi } from 'vitest'

// The two user-money switches: deposits off, automatic withdrawals off.
const m = vi.hoisted(() => ({
  depositsValue: undefined as string | undefined,
  tierRow: null as Record<string, unknown> | null,
  create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'wd1', ...data })),
  txCreate: vi.fn(async (_a: { data: { metadata: Record<string, unknown> } }) => ({})),
  walletUpdate: vi.fn(async () => ({})),
  send: vi.fn(async () => {}),
  paused: false,
  addressAllowed: vi.fn(async (..._a: unknown[]) => {}),
  evmAddress: vi.fn(async () => ({ address: '0xabc', derivationIndex: 1 })),
  aptosAddress: vi.fn(async () => ({ address: '0xdef', derivationIndex: 1 })),
}))

vi.mock('../../lib/prisma', () => ({
  db: {
    $transaction: async (fn: (t: unknown) => unknown) => fn({
      $queryRaw: async () => [{ id: 'w1', balance: '50', lockedBalance: '0' }],
      wallet: { update: m.walletUpdate },
      withdrawal: { create: m.create },
      transaction: { create: m.txCreate },
    }),
    withdrawalTierConfig: { findUnique: async () => m.tierRow },
    withdrawal: { findUnique: async () => ({ id: 'wd1', userId: 'u1', status: 'email_pending', toAddress: '0xblocked', orderRef: 'WDR-1' }) },
    trustedWithdrawalAddress: { findFirst: async () => null },
    user: { findUnique: async () => ({ email: null, restrictedFeatures: [], restrictionReason: null }) },
    platformConfig: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        where.key === 'user_deposits_enabled' && m.depositsValue !== undefined ? { value: m.depositsValue } : null,
    },
  },
}))
vi.mock('../../lib/redis', () => ({ redis: { get: async () => null, set: async () => 'OK', del: async () => 1 } }))
vi.mock('../../lib/env', () => ({ env: { FRONTEND_URL: 'https://example.test' } }))
vi.mock('../../lib/audit', () => ({ recordAuditLog: vi.fn(async () => {}) }))
vi.mock('../../lib/blockedAddresses', () => ({ assertAddressAllowed: m.addressAllowed }))
vi.mock('../../lib/payoutGuard', () => ({
  assertPayoutsOpen: async () => { if (m.paused) throw Object.assign(new Error('paused'), { code: 'PAYOUTS_PAUSED' }) },
  checkWithdrawalPattern: async () => true,
}))
vi.mock('../../lib/hash', () => ({ generateOrderRef: () => 'WDR-TEST' }))
vi.mock('../../lib/withdrawal.sender', () => ({ sendWithdrawalOnChain: m.send }))
vi.mock('../chainRegistry.service', () => ({
  isEvmNetwork: async (n: string) => n !== 'APTOS',
  getChainByNetworkLabel: async () => ({ chainId: 56, name: 'BSC', nativeSymbol: 'BNB', minConfirmations: 3, tokens: [{ symbol: 'USDT' }] }),
}))
vi.mock('../depositAddress.service', () => ({ getOrCreateEvmDepositAddress: m.evmAddress, getOrCreateAptosDepositAddress: m.aptosAddress }))
vi.mock('../email.service', () => ({ sendWithdrawalEmail: vi.fn(async () => {}), sendWithdrawalConfirmationEmail: vi.fn(async () => {}) }))
vi.mock('../withdrawal-security.service', () => ({
  assertWithdrawalNotLocked: async () => {}, storeConfirmationTokens: vi.fn(), consumeConfirmToken: async () => true,
  consumeCancelToken: vi.fn(), incrementResendCount: vi.fn(), MAX_RESENDS: 3, cancelExpiredConfirmations: vi.fn(),
}))

import { confirmWithdrawal, getDepositAddress, getMaxWithdrawalAmount, requestWithdrawal } from '../wallet.service'

const small = { coin: 'USDT', network: 'BEP20', amount: 1, toAddress: '0x467da810050d0e426875d350c6ae10e4508f4ed2' }

beforeEach(() => { vi.clearAllMocks(); m.depositsValue = undefined; m.tierRow = null; m.paused = false })

describe('deposit switch', () => {
  it.each([undefined, 'false', 'TRUE', '1'])('refuses every network when the setting is %s', async (value) => {
    m.depositsValue = value
    for (const network of ['BEP20', 'ERC20', 'APTOS']) {
      await expect(getDepositAddress('u1', 'USDT', network)).rejects.toMatchObject({ code: 'DEPOSIT_DISABLED', statusCode: 403 })
    }
    expect(m.evmAddress).not.toHaveBeenCalled()
    expect(m.aptosAddress).not.toHaveBeenCalled()
  })

  it("issues addresses again when it is exactly 'true'", async () => {
    m.depositsValue = 'true'
    await expect(getDepositAddress('u1', 'USDT', 'BEP20')).resolves.toMatchObject({ address: '0xabc' })
  })
})

describe('automatic withdrawals', () => {
  it('holds a small withdrawal for an admin by default, with the balance debited once', async () => {
    const wd = await requestWithdrawal('u1', { ...small, idempotencyKey: 'k1' })
    expect(wd).toMatchObject({ status: 'pending', tier: 2 })
    expect(m.txCreate.mock.calls[0]?.[0].data.metadata.tier).toBe(2) // the wallet page shows "Pending Review", not "Sending"
    expect(m.walletUpdate).toHaveBeenCalledTimes(1)
    expect(m.send).not.toHaveBeenCalled()
  })

  it('sends by itself only when an admin has saved the switch as on', async () => {
    m.tierRow = {
      tier1MaxUsd: 100, tier2MaxUsd: 999999, tier3MaxUsd: 999999, autoApproveEnabled: true, firstWithdrawalReview: false,
      newWalletReview: false, velocityWindowMins: 60, velocityMaxCount: 10, coinPricesUsd: { USDT: 1 },
      emailConfirmationEnabled: true, emailConfirmationTtlMins: 15, addressActivationHours: 24,
    }
    const wd = await requestWithdrawal('u1', { ...small, idempotencyKey: 'k2' })
    expect(wd).toMatchObject({ status: 'auto_approved', tier: 1 })
    expect(m.send).toHaveBeenCalledTimes(1)
  })
})

describe('withdrawal limit and payout pause', () => {
  it('allows exactly 3 USDT and refuses anything above it, before touching the balance', async () => {
    await expect(requestWithdrawal('u1', { ...small, amount: 3.01, idempotencyKey: 'k3' })).rejects.toMatchObject({ code: 'WITHDRAWAL_LIMIT' })
    expect(m.walletUpdate).not.toHaveBeenCalled()
    await expect(requestWithdrawal('u1', { ...small, amount: 3, idempotencyKey: 'k4' })).resolves.toMatchObject({ status: 'pending' })
  })
  it('converts the limit for other coins and gives 0 for one without a price', async () => {
    expect(await getMaxWithdrawalAmount('BNB', { BNB: 600 })).toBe(0.005)
    expect(await getMaxWithdrawalAmount('XYZ', { BNB: 600 })).toBe(0)
  })
  it('takes nothing from the balance while payouts are paused', async () => {
    m.paused = true
    await expect(requestWithdrawal('u1', { ...small, idempotencyKey: 'k5' })).rejects.toMatchObject({ code: 'PAYOUTS_PAUSED' })
    expect(m.walletUpdate).not.toHaveBeenCalled()
  })
  it('refuses to confirm by email when the address was blocked after the request', async () => {
    m.addressAllowed.mockRejectedValueOnce(Object.assign(new Error('blocked'), { code: 'ADDRESS_BLOCKED' }))
    await expect(confirmWithdrawal('wd1', 'u1', 'token')).rejects.toMatchObject({ code: 'ADDRESS_BLOCKED' })
    expect(m.addressAllowed).toHaveBeenCalledWith('0xblocked', 'u1', 'Withdrawal WDR-1')
    expect(m.walletUpdate).not.toHaveBeenCalled()
  })
})
