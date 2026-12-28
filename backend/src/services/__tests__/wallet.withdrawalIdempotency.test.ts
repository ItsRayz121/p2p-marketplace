import { describe, it, expect, vi, beforeEach } from 'vitest'

// requestWithdrawal talks to Redis, Prisma and a few services. Everything is mocked so the
// test exercises only the new guard rails: per-user idempotency scoping, the in-flight
// lock, address validation, and fee/total arithmetic.

const store = new Map<string, string>()
const redisMock = {
  get: vi.fn(async (k: string) => store.get(k) ?? null),
  set: vi.fn(async (k: string, v: string, ...rest: unknown[]) => {
    if (rest.includes('NX') && store.has(k)) return null
    store.set(k, v)
    return 'OK'
  }),
  del: vi.fn(async (k: string) => { store.delete(k); return 1 }),
}

const txWallet = { id: 'w1', balance: '1000', lockedBalance: '0' }
const walletUpdate = vi.fn(async () => ({}))
const withdrawalCreate = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: `wd_${withdrawalCreate.mock.calls.length}`, orderRef: 'WDR-X', ...data }))
const tx = {
  $queryRaw: vi.fn(async () => [txWallet]),
  wallet: { update: walletUpdate },
  withdrawal: { create: withdrawalCreate },
  transaction: { create: vi.fn(async () => ({})) },
}
const dbMock = {
  $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => {
    await new Promise((r) => setTimeout(r, 15)) // widen the race window
    return fn(tx)
  }),
  trustedWithdrawalAddress: { findFirst: vi.fn(async () => null) },
  // The $100+ (email-confirmed) path checks the balance before filing the request.
  wallet: { findUnique: vi.fn(async (): Promise<{ balance: string; lockedBalance: string } | null> => ({ balance: '1000', lockedBalance: '0' })) },
  withdrawal: { create: withdrawalCreate, findMany: vi.fn(async () => []) },
  // requestWithdrawal checks admin-set feature limits (tradingHold.assertFeatureAllowed).
  user: { findUnique: vi.fn(async () => ({ restrictedFeatures: [], restrictionReason: null })) },
  platformConfig: { findUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
    if (where.key.startsWith('withdrawal_gas_fee_')) return { value: '0.1' }
    if (where.key.startsWith('withdrawal_platform_fee_')) return { value: '0.2' }
    if (where.key === 'withdrawal_max_usd') return { value: '100000' } // the cap has its own tests
    return null
  }) },
}

vi.mock('../../lib/prisma', () => ({ db: dbMock }))
vi.mock('../../lib/redis', () => ({ redis: redisMock }))
vi.mock('../../lib/env', () => ({ env: { FRONTEND_URL: 'https://example.test' } }))
vi.mock('../../lib/audit', () => ({ recordAuditLog: vi.fn(async () => {}) }))
vi.mock('../../lib/blockedAddresses', () => ({ assertAddressAllowed: vi.fn(async () => {}) }))
vi.mock('../../lib/payoutGuard', () => ({ assertPayoutsOpen: vi.fn(async () => {}), checkWithdrawalPattern: vi.fn(async () => true) }))
vi.mock('../../lib/hash', () => ({ generateOrderRef: () => 'WDR-TEST' }))
vi.mock('../../lib/withdrawal.sender', () => ({ sendWithdrawalOnChain: vi.fn(async () => {}) }))
vi.mock('../chainRegistry.service', () => ({ getChainByNetworkLabel: vi.fn(), isEvmNetwork: vi.fn() }))
vi.mock('../depositAddress.service', () => ({ getOrCreateEvmDepositAddress: vi.fn(), getOrCreateAptosDepositAddress: vi.fn() }))
vi.mock('../email.service', () => ({ sendWithdrawalEmail: vi.fn(async () => {}), sendWithdrawalConfirmationEmail: vi.fn(async () => {}) }))
const tierCfg = {
  tier1MaxUsd: 100,
  coinPricesUsd: { USDT: 1 },
  autoApproveEnabled: true,
  emailConfirmationEnabled: false,
  emailConfirmationTtlMins: 30,
  addressActivationHours: 24,
}
vi.mock('../withdrawal-risk.service', () => ({
  assessWithdrawalRisk: vi.fn(),
  getWithdrawalTierConfig: vi.fn(async () => tierCfg),
}))
vi.mock('../withdrawal-security.service', () => ({
  assertWithdrawalNotLocked: vi.fn(async () => {}),
  storeConfirmationTokens: vi.fn(async () => ({ confirmToken: 'c', cancelToken: 'x' })),
  consumeConfirmToken: vi.fn(),
  consumeCancelToken: vi.fn(),
  incrementResendCount: vi.fn(),
  MAX_RESENDS: 3,
  cancelExpiredConfirmations: vi.fn(),
}))

const { requestWithdrawal } = await import('../wallet.service')

const GOOD_ADDR = 'TKzxdSv2FZKQrEqkKVgp5DcwEXBEKMg2Ax'
const base = { coin: 'USDT', network: 'TRC20', amount: 10, toAddress: GOOD_ADDR }

beforeEach(() => {
  store.clear()
  vi.clearAllMocks()
})

describe('requestWithdrawal idempotency and validation', () => {
  it('two concurrent requests with the same key debit the wallet once and both get that withdrawal', async () => {
    const [a, b] = await Promise.all([
      requestWithdrawal('u1', { ...base, idempotencyKey: 'key-1' }),
      requestWithdrawal('u1', { ...base, idempotencyKey: 'key-1' }),
    ])
    expect(withdrawalCreate).toHaveBeenCalledTimes(1)
    expect((b as { id: string }).id).toBe((a as { id: string }).id)
  })

  it('a duplicate whose first request never finishes gets a 409 instead of a second debit', async () => {
    // Simulate the first request being stuck: its lock is held and no result is ever stored.
    store.set('idempotency:withdrawal:u1:key-stuck:lock', '1')
    vi.useFakeTimers()
    const p = requestWithdrawal('u1', { ...base, idempotencyKey: 'key-stuck' })
    const assertion = expect(p).rejects.toMatchObject({ statusCode: 409 })
    await vi.advanceTimersByTimeAsync(9_000)
    await assertion
    vi.useRealTimers()
    expect(withdrawalCreate).not.toHaveBeenCalled()
  })

  it('a retry after completion replays the cached result without a second debit', async () => {
    const first = await requestWithdrawal('u1', { ...base, idempotencyKey: 'key-2' })
    const second = await requestWithdrawal('u1', { ...base, idempotencyKey: 'key-2' })
    expect(withdrawalCreate).toHaveBeenCalledTimes(1)
    expect((second as { id: string }).id).toBe((first as { id: string }).id)
  })

  it("another user's identical key never returns the first user's withdrawal", async () => {
    const a = await requestWithdrawal('u1', { ...base, idempotencyKey: 'shared-key' })
    const b = await requestWithdrawal('u2', { ...base, idempotencyKey: 'shared-key' })
    expect(withdrawalCreate).toHaveBeenCalledTimes(2)
    expect((b as { id: string }).id).not.toBe((a as { id: string }).id)
    expect((b as { userId: string }).userId).toBe('u2')
  })

  it('rejects a malformed on-chain address before touching the wallet', async () => {
    await expect(
      requestWithdrawal('u1', { ...base, toAddress: 'not-an-address', idempotencyKey: 'key-3' }),
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(dbMock.$transaction).not.toHaveBeenCalled()
  })

  it('rejects an unsafe idempotency key', async () => {
    await expect(requestWithdrawal('u1', { ...base, idempotencyKey: 'bad key\n' })).rejects.toMatchObject({ statusCode: 400 })
    expect(dbMock.$transaction).not.toHaveBeenCalled()
  })

  it('debits amount + fee exactly (0.1 + 0.2 fee has no float residue)', async () => {
    await requestWithdrawal('u1', { ...base, amount: 0.1, idempotencyKey: 'key-4' })
    const arg = (walletUpdate.mock.calls[0] as unknown[])[0] as { data: { balance: { decrement: { toString(): string } } } }
    expect(arg.data.balance.decrement.toString()).toBe('0.4')
  })

  it('releases the lock after a failure so the same key can be retried', async () => {
    txWallet.balance = '1'
    await expect(requestWithdrawal('u1', { ...base, idempotencyKey: 'key-5' })).rejects.toMatchObject({ statusCode: 400 })
    txWallet.balance = '1000'
    await expect(requestWithdrawal('u1', { ...base, idempotencyKey: 'key-5' })).resolves.toBeTruthy()
  })
})

describe('$100+ withdrawals (email confirmation) check the balance up front', () => {
  beforeEach(() => { tierCfg.emailConfirmationEnabled = true })

  it('an empty wallet gets "Insufficient balance" and no request is filed', async () => {
    dbMock.wallet.findUnique.mockResolvedValueOnce({ balance: '0', lockedBalance: '0' })
    await expect(requestWithdrawal('u1', { ...base, amount: 1000, idempotencyKey: 'big-1' }))
      .rejects.toMatchObject({ statusCode: 400, code: 'INSUFFICIENT_BALANCE' })
    expect(withdrawalCreate).not.toHaveBeenCalled()
  })

  it('no wallet at all is also refused', async () => {
    dbMock.wallet.findUnique.mockResolvedValueOnce(null)
    await expect(requestWithdrawal('u1', { ...base, amount: 200, idempotencyKey: 'big-2' }))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
    expect(withdrawalCreate).not.toHaveBeenCalled()
  })

  it('locked funds and the fee count: 100 available with 0.3 fee cannot cover a 100 withdrawal', async () => {
    dbMock.wallet.findUnique.mockResolvedValueOnce({ balance: '150', lockedBalance: '50' })
    await expect(requestWithdrawal('u1', { ...base, amount: 100, idempotencyKey: 'big-3' }))
      .rejects.toMatchObject({ code: 'INSUFFICIENT_BALANCE' })
  })

  it('a covered request is filed as awaiting email confirmation, without debiting yet', async () => {
    const wd = await requestWithdrawal('u1', { ...base, amount: 500, idempotencyKey: 'big-4' })
    expect((wd as { status: string }).status).toBe('email_pending')
    expect(walletUpdate).not.toHaveBeenCalled()
    tierCfg.emailConfirmationEnabled = false
  })
})
