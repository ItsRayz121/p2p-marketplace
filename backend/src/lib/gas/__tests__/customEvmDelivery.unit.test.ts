/**
 * End-to-end check of gas delivery on an EVM chain added in the admin panel, through the
 * real delivery / confirmation / balance code — real signing, real broadcast, real chain.
 *
 * Needs a local EVM node, so it is skipped unless CUSTOM_EVM_E2E_RPC is set:
 *   npx ganache --wallet.deterministic --chain.chainId 688688 --server.port 8546
 *   CUSTOM_EVM_E2E_RPC=http://127.0.0.1:8546 npx vitest run --config vitest.unit.config.ts customEvmDelivery
 *
 * Only the DB, Redis, the nonce lock and key storage are mocked; the hot-wallet key is
 * Ganache's deterministic account 0.
 */
import { describe, it, expect, vi, beforeAll } from 'vitest'

const RPC = process.env.CUSTOM_EVM_E2E_RPC
const CHAIN_ID = 688688
// Ganache --wallet.deterministic account 0 (public test key, never holds real funds).
const HOT_KEY = '0x4f3edf983ac636a65a842ce7c78d9aa706d3b113bce9c46f30d7d21715b23b1d'
const HOT_ADDR = '0x90F8bf6A479f320ead074411a4B0e7944Ea8c9C1'

vi.mock('../../env', () => ({ env: new Proxy({}, { get: () => undefined }) }))
vi.mock('../../logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() } }))
vi.mock('../../redis', () => ({
  redis: {
    get: vi.fn(async (k: string) => (k === 'rate:PHRS' ? JSON.stringify({ usdPrice: 0.5 }) : null)),
    set: vi.fn(), del: vi.fn(),
  },
}))
vi.mock('../../hotWalletLock', () => ({
  withHotWalletLock: async <T,>(_k: string, fn: () => Promise<T>) => fn(),
  normalizeEvmChainKey: (s: string) => s.toLowerCase(),
}))
vi.mock('../gasWalletService', () => ({
  HOT_WALLET_INDEX: 0,
  decryptGasSeed: () => Buffer.alloc(64),
  deriveEvmPrivateKeyHex: () => HOT_KEY,
  deriveTronPrivateKeyHex: vi.fn(),
  getEvmHotWalletAddress: () => HOT_ADDR,
  getTronHotWalletAddress: () => null,
  gasWalletIsConfigured: () => true,
}))
vi.mock('../solanaWalletService', () => ({ getSolanaHotWalletAddress: () => null, deriveSolanaPrivateKeyForDelivery: vi.fn(), getSolanaBalance: vi.fn(), checkSolanaRpc: vi.fn() }))
vi.mock('../tonWalletService', () => ({ getTonHotWalletAddress: () => null, deriveTonKeypairForDelivery: vi.fn(), getTonEndpoints: vi.fn(), getTonBalance: vi.fn(), checkTonRpc: vi.fn() }))
vi.mock('../suiWalletService', () => ({ getSuiHotWalletAddress: () => null, deriveSuiPrivateKeyForDelivery: vi.fn(), getSuiRpcEndpoints: vi.fn(), getSuiBalance: vi.fn(), checkSuiRpc: vi.fn() }))
vi.mock('../aptosWalletService', () => ({ getAptosHotWalletAddress: () => null }))
vi.mock('../../prisma', () => ({
  db: {
    gasChainConfig: {
      findMany: vi.fn(async () => [{
        id: 'cfg_pharos', name: 'Pharos', slug: 'PHAROS', symbol: 'PHRS', chainType: 'EVM',
        backendChainId: 'PHAROS', evmChainId: CHAIN_ID, nativeDecimals: 18,
        rpcUrl: RPC, rpcUrlFallback: null, explorerBase: 'https://explorer.pharos.example',
        tokens: [{ tokenType: 'native', priceSymbol: 'PHRS' }],
      }]),
    },
    gasTokenConfig: { findUnique: vi.fn(async () => null) },
    gasHotWallet: { findFirst: vi.fn(async () => ({ address: HOT_ADDR, hdIndex: 0 })) },
  },
}))

describe.skipIf(!RPC)('admin-added EVM chain: real delivery on a local chain', () => {
  let createPublicClient: typeof import('viem').createPublicClient
  let http: typeof import('viem').http

  beforeAll(async () => {
    ;({ createPublicClient, http } = await import('viem'))
    const { ensureCustomEvmChainsLoaded } = await import('../customEvmChains')
    await ensureCustomEvmChainsLoaded(true)
  })

  it('never falls back to a native payout for a missing token configuration', async () => {
    const { deliverGas } = await import('../gas.delivery')
    const order = { chain: 'PHAROS', gasTokenConfigId: 'missing' } as import('@prisma/client').GasFeeOrder
    await expect(deliverGas(order)).rejects.toThrow(/token configuration unavailable/)
  })

  it('resolves the chain from its admin config', async () => {
    const { getCustomEvmChain } = await import('../customEvmChains')
    const c = await getCustomEvmChain('PHAROS')
    expect(c?.evmChainId).toBe(CHAIN_ID)
    const { isEvmGasChain } = await import('../gas.confirmation')
    expect(isEvmGasChain('PHAROS')).toBe(true)
  })

  it('reads the hot wallet native balance on the new chain', async () => {
    const { getHotWalletBalance } = await import('../gas.balance')
    expect(await getHotWalletBalance('PHAROS' as never, HOT_ADDR)).toBeGreaterThan(0)
  })

  it('delivers native gas, journals the hash first, and the tx confirms on-chain', async () => {
    const { deliverGas } = await import('../gas.delivery')
    const { getTxStatus } = await import('../gas.confirmation')

    const to = `0x${'7'.repeat(40)}` as `0x${string}`
    const client = createPublicClient({ transport: http(RPC) })
    const before = await client.getBalance({ address: to })

    const journaled: string[] = []
    const order = {
      id: 'ord_e2e', chain: 'PHAROS', toAddress: to, gasAmountNative: { toString: () => '0.0123' },
      retryCount: 0, gasTokenConfigId: null,
    } as unknown as import('@prisma/client').GasFeeOrder

    const hash = await deliverGas(order, 0, async (a) => { journaled.push(a.txHash) })

    expect(hash).toMatch(/^0x[0-9a-f]{64}$/)
    expect(journaled).toEqual([hash]) // hash recorded BEFORE broadcast — the double-pay guard

    const receipt = await client.waitForTransactionReceipt({ hash: hash as `0x${string}` })
    expect(receipt.status).toBe('success')
    const tx = await client.getTransaction({ hash: hash as `0x${string}` })
    expect(tx.chainId).toBe(CHAIN_ID) // signed for the configured network (replay-safe)

    const after = await client.getBalance({ address: to })
    expect(after - before).toBe(12_300_000_000_000_000n)

    const status = await getTxStatus('PHAROS', hash)
    expect(status.state).toBe('success')
    expect(status.required).toBe(5)
  })

  it('refuses a chain key nobody configured', async () => {
    const { deliverGas } = await import('../gas.delivery')
    const order = { id: 'x', chain: 'NOPE', toAddress: HOT_ADDR, gasAmountNative: { toString: () => '0.01' }, retryCount: 0, gasTokenConfigId: null } as unknown as import('@prisma/client').GasFeeOrder
    await expect(deliverGas(order)).rejects.toThrow(/unsupported chain NOPE/)
  })

  const CHECK_ROW = {
    id: 'cfg_pharos', name: 'Pharos', slug: 'PHAROS', symbol: 'PHRS', chainType: 'EVM',
    backendChainId: 'PHAROS', evmChainId: CHAIN_ID, nativeDecimals: 18,
    rpcUrl: RPC ?? null, rpcUrlFallback: null, explorerBase: 'https://explorer.pharos.example',
    tokens: [{ tokenType: 'native', priceSymbol: 'PHRS', symbol: 'PHRS', contractAddress: null, isActive: true, deliveryLive: false }],
  }

  it('readiness check passes on a correctly configured, funded chain', async () => {
    const { checkCustomEvmChain } = await import('../customEvmCheck')
    const r = await checkCustomEvmChain(CHECK_ROW)
    expect(r.items.filter((i) => i.blocking && !i.ok)).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.hotWalletAddress).toBe(HOT_ADDR)
    expect(r.nativeBalance).toBeGreaterThan(0)
  })

  it('readiness check BLOCKS when the RPC is for a different network', async () => {
    const { checkCustomEvmChain } = await import('../customEvmCheck')
    const r = await checkCustomEvmChain({ ...CHECK_ROW, evmChainId: 12345 })
    expect(r.ok).toBe(false)
    expect(r.items.find((i) => i.key === 'rpc')?.ok).toBe(false)
  })

  it('readiness check refuses a built-in chain id', async () => {
    const { checkCustomEvmChain } = await import('../customEvmCheck')
    const r = await checkCustomEvmChain({ ...CHECK_ROW, evmChainId: 56 })
    expect(r.ok).toBe(false)
    expect(r.items[0]?.detail).toMatch(/already built in/)
  })
})
