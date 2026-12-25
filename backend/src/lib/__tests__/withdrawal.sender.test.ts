import { describe, it, expect, vi, beforeEach } from 'vitest'

// The EVM auto-sender used to broadcast first and only claim the row afterwards. These tests pin
// the new behaviour: re-read + Redis claim inside the hot-wallet lock, before any broadcast.

const claims = new Map<string, string>()
const redisMock = {
  set: vi.fn(async (k: string, v: string, ...rest: unknown[]) => {
    if (rest.includes('NX') && claims.has(k)) return null
    claims.set(k, v)
    return 'OK'
  }),
  del: vi.fn(async (k: string) => { claims.delete(k); return 1 }),
  exists: vi.fn(async (k: string) => (claims.has(k) ? 1 : 0)),
}

const row = { status: 'auto_approved', txHash: null as string | null, amountUsd: null as number | null }
const dbMock = {
  withdrawal: {
    findUnique: vi.fn(async () => ({ ...row })),
    updateMany: vi.fn(async () => ({ count: 1 })),
  },
}

const broadcast = vi.fn(async () => {
  await new Promise((r) => setTimeout(r, 15)) // a real broadcast takes time
  return ('0x' + 'ab'.repeat(32)) as `0x${string}`
})
const gas = { address: null as string | null, usd: 1572 }
const HASH = '0x' + 'ab'.repeat(32)
const urls: string[] = []
const prepare = vi.fn(async () => ({}))
const getTransaction = vi.fn(async (): Promise<unknown> => { throw new Error('not found') })
const liveRpc = vi.fn(async () => 'http://rpc')
const nonceRead = vi.fn(async () => 7)
const markFailure = vi.fn()
class EvmRpcError extends Error {}
const finalize = vi.fn(async () => true)
const notif = vi.fn(async () => {})

vi.mock('viem', () => ({
  createWalletClient: () => ({ prepareTransactionRequest: prepare, signTransaction: async () => '0xsigned' }),
  createPublicClient: () => ({ sendRawTransaction: broadcast, getTransaction }),
  encodeFunctionData: () => '0xdata',
  keccak256: () => HASH,
  http: (url: string) => { urls.push(url); return {} },
  parseUnits: () => 1n,
}))
vi.mock('viem/accounts', () => ({ privateKeyToAccount: () => ({ address: '0xhot' }) }))
vi.mock('viem/chains', () => ({ arbitrum: {}, base: {}, bsc: {}, mainnet: {}, optimism: {}, polygon: {} }))
vi.mock('../env', () => ({ env: { GAS_SEED_CIPHERTEXT: 'x', BSC_RPC_URL: 'http://rpc', ETH_RPC_URL: 'http://rpc' } }))
vi.mock('../prisma', () => ({ db: dbMock }))
vi.mock('../redis', () => ({ redis: redisMock }))
vi.mock('../logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../gas/gasWalletService', () => ({
  decryptGasSeed: () => Buffer.alloc(32),
  deriveEvmPrivateKeyHex: () => '0x' + '11'.repeat(32),
  getEvmHotWalletAddress: () => gas.address, // null skips the gas pre-flight
  HOT_WALLET_INDEX: 0,
}))
vi.mock('../../services/chainRegistry.service', () => ({
  getChainByNetworkLabel: async () => ({ id: 'bsc', tokens: [{ symbol: 'USDT', address: '0xtoken', decimals: 18 }] }),
  getLiveRpcUrl: () => liveRpc(),
}))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: notif }))
vi.mock('../evmRpc', () => ({ EvmRpcError, getEvmGasPrice: async () => 70_000_000n, getTransactionCount: (...a: unknown[]) => nonceRead(...(a as [])) }))
vi.mock('../gas/rpcFallback', () => ({ markRpcFailure: markFailure }))
vi.mock('../hotWalletLock', () => ({ withHotWalletLock: async (_c: string, fn: () => unknown) => fn() }))
vi.mock('../gas/gas.balance', () => ({ getHotWalletBalance: async () => 1, getNativeUsdPrice: async () => gas.usd }))
const aptosSend = vi.fn()
const tierConfig = vi.fn(async () => ({ autoApproveEnabled: true }))
vi.mock('../withdrawal.aptos.sender', () => ({ sendAptosWithdrawalOnChain: (...a: unknown[]) => aptosSend(...a), aptosWithdrawalClaimHeld: async () => false }))
vi.mock('../../services/withdrawal-risk.service', () => ({ getWithdrawalTierConfig: () => tierConfig() }))
const paused = vi.fn(async () => false)
const patternOk = vi.fn(async () => true)
const blocked = new Set<string>()
const blockedUsed = vi.fn(async () => {})
vi.mock('../payoutGuard', () => ({ isPayoutsPaused: () => paused(), checkWithdrawalPattern: () => patternOk() }))
vi.mock('../blockedAddresses', () => ({ getBlockedAddresses: async () => blocked, onBlockedAddressUsed: blockedUsed }))
vi.mock('../gas/gas.paymentGuards', () => ({ normalizeAddress: (a: string) => a.trim().toLowerCase() }))
vi.mock('../withdrawal.finalize', () => ({ finalizeWithdrawalSent: finalize }))

const { sendWithdrawalOnChain, evmWithdrawalClaimHeld } = await import('../withdrawal.sender')

const wd = { id: 'wd1', userId: 'u1', coin: 'USDT', network: 'BEP20', amount: '10', fee: '0.3', toAddress: '0x' + 'cd'.repeat(20) }

beforeEach(() => {
  claims.clear()
  row.status = 'auto_approved'
  row.txHash = null
  row.amountUsd = null
  gas.address = null
  gas.usd = 1572
  vi.clearAllMocks()
  urls.length = 0
})

describe('sendWithdrawalOnChain (EVM)', () => {
  it('two concurrent sends of the same withdrawal broadcast once', async () => {
    await Promise.all([sendWithdrawalOnChain(wd), sendWithdrawalOnChain(wd)])
    expect(broadcast).toHaveBeenCalledTimes(1)
    expect(finalize).toHaveBeenCalledTimes(1)
  })

  it('sends nothing while payouts are paused, and moves the row to review', async () => {
    paused.mockResolvedValueOnce(true)
    await sendWithdrawalOnChain(wd)
    expect(broadcast).not.toHaveBeenCalled()
    expect(dbMock.withdrawal.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'pending' } }))
  })

  it('does not broadcast a withdrawal that was rejected before the send ran', async () => {
    row.status = 'rejected'
    await sendWithdrawalOnChain(wd)
    expect(broadcast).not.toHaveBeenCalled()
    expect(finalize).not.toHaveBeenCalled()
  })

  it('does not broadcast when a txHash is already recorded', async () => {
    row.txHash = '0x' + 'ee'.repeat(32)
    await sendWithdrawalOnChain(wd)
    expect(broadcast).not.toHaveBeenCalled()
  })

  it('releases the claim after a successful finalize', async () => {
    await sendWithdrawalOnChain(wd)
    expect(await evmWithdrawalClaimHeld('wd1')).toBe(false)
  })

  it('keeps the claim when finalize throws and the status cannot be salvaged (blocks a resend)', async () => {
    finalize.mockRejectedValueOnce(new Error('db down'))
    dbMock.withdrawal.updateMany.mockRejectedValueOnce(new Error('db still down'))
    await sendWithdrawalOnChain(wd)
    expect(await evmWithdrawalClaimHeld('wd1')).toBe(true)
    expect(notif).toHaveBeenCalled()
    // the recovery pass re-driving it must not broadcast again
    await sendWithdrawalOnChain(wd)
    expect(broadcast).toHaveBeenCalledTimes(1)
  })

  it('switches to a backup RPC when the primary is out of quota, and still sends', async () => {
    liveRpc.mockResolvedValueOnce('http://quota').mockResolvedValueOnce('http://backup')
    nonceRead.mockRejectedValueOnce(new EvmRpcError('HTTP 429: Monthly capacity limit exceeded'))
    await sendWithdrawalOnChain(wd)
    expect(markFailure).toHaveBeenCalledWith('http://quota')
    expect(urls.at(-1)).toBe('http://backup')
    expect(broadcast).toHaveBeenCalledTimes(1)
    expect(finalize).toHaveBeenCalledWith(wd, HASH)
    expect(notif).not.toHaveBeenCalled()
  })

  it('counts a broadcast error as sent when the network knows the transaction', async () => {
    broadcast.mockRejectedValueOnce(new Error('already known'))
    getTransaction.mockResolvedValueOnce({})
    await sendWithdrawalOnChain(wd)
    expect(finalize).toHaveBeenCalledWith(wd, HASH)
  })

  it('never resends when the broadcast outcome is unknown (would pay twice)', async () => {
    broadcast.mockRejectedValueOnce(new Error('timeout'))
    await sendWithdrawalOnChain(wd)
    expect(await evmWithdrawalClaimHeld('wd1')).toBe(true)
    expect(notif).toHaveBeenCalledWith(expect.objectContaining({ body: expect.stringContaining(HASH) }))
    await sendWithdrawalOnChain(wd)
    expect(broadcast).toHaveBeenCalledTimes(1)
  })

  it('uses one repeat key per withdrawal and keeps API keys out of the alert', async () => {
    prepare.mockRejectedValueOnce(new Error('failed at https://eth-mainnet.g.alchemy.com/v2/SECRET'))
    await sendWithdrawalOnChain(wd)
    const n = (notif.mock.calls as unknown as Array<[{ repeatKey: string; body: string }]>)[0]![0]
    expect(n.repeatKey).toBe('withdrawal-send:wd1')
    expect(n.body).not.toContain('SECRET')
  })

  it('releases the claim when the node refuses the transaction outright, so it can be retried', async () => {
    broadcast.mockRejectedValueOnce(Object.assign(new Error('too many requests'), { status: 429 }))
    await sendWithdrawalOnChain(wd)
    expect(await evmWithdrawalClaimHeld('wd1')).toBe(false)
    expect(notif).toHaveBeenCalled()
  })

  it('sends a dust payout to review instead of paying more gas than it is worth', async () => {
    gas.address = '0xhot'; row.amountUsd = 0
    await sendWithdrawalOnChain({ ...wd, amount: '0.001', fee: '0' })
    expect(broadcast).not.toHaveBeenCalled()
    expect(dbMock.withdrawal.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { status: 'pending' } }))
    expect(notif).toHaveBeenCalledTimes(1)
  })

  it('does not send dust while the gas price is unknown', async () => {
    gas.address = '0xhot'; gas.usd = 0; row.amountUsd = 0
    await sendWithdrawalOnChain({ ...wd, amount: '0.001', fee: '0' })
    expect(broadcast).not.toHaveBeenCalled()
  })

  it('still auto-sends a normal payout, and a small one whose fee covers the gas', async () => {
    gas.address = '0xhot'; row.amountUsd = 10
    await sendWithdrawalOnChain({ ...wd, fee: '0' })
    row.amountUsd = 0
    await sendWithdrawalOnChain({ ...wd, id: 'wd2', amount: '0.001', fee: '0.06' })
    expect(broadcast).toHaveBeenCalledTimes(2)
  })

  it('alerts an admin when the row moved on after the transfer was broadcast', async () => {
    finalize.mockResolvedValueOnce(false)
    await sendWithdrawalOnChain(wd)
    expect(notif).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining('already changed') }))
  })
})

describe('automatic sending switched off', () => {
  it.each(['BEP20', 'APTOS'])('never broadcasts on %s and hands the row back to an admin', async (network) => {
    vi.clearAllMocks()
    tierConfig.mockResolvedValueOnce({ autoApproveEnabled: false })
    await sendWithdrawalOnChain({ ...wd, id: `off-${network}`, network })
    expect(broadcast).not.toHaveBeenCalled()
    expect(aptosSend).not.toHaveBeenCalled()
    expect(dbMock.withdrawal.updateMany).toHaveBeenCalledWith({ where: { id: `off-${network}`, status: 'auto_approved', txHash: null }, data: { status: 'pending' } })
    expect(notif).toHaveBeenCalledTimes(1)
  })

  it('moves the row to review when the pattern check fails or the address is blocked', async () => {
    vi.clearAllMocks()
    patternOk.mockResolvedValueOnce(false)
    await sendWithdrawalOnChain({ ...wd, id: 'pattern' })
    blocked.add(wd.toAddress)
    await sendWithdrawalOnChain({ ...wd, id: 'blocked' })
    blocked.clear()
    expect(broadcast).not.toHaveBeenCalled()
    expect(dbMock.withdrawal.updateMany).toHaveBeenCalledTimes(2)
    expect(blockedUsed).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the switch cannot be read', async () => {
    vi.clearAllMocks()
    tierConfig.mockRejectedValueOnce(new Error('db down'))
    await expect(sendWithdrawalOnChain({ ...wd, id: 'off-err' })).rejects.toThrow('db down')
    expect(broadcast).not.toHaveBeenCalled()
  })
})
