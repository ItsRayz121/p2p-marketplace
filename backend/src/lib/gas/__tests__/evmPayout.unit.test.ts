import { describe, it, expect, vi, beforeEach } from 'vitest'

const getTransactionReceipt = vi.fn()
vi.mock('../../env', () => ({ env: {} }))
vi.mock('../../logger', () => ({ logger: { warn: vi.fn(), info: vi.fn() } }))
vi.mock('../../hotWalletLock', () => ({ withHotWalletLock: vi.fn() }))
vi.mock('../../prisma', () => ({ db: {} }))
vi.mock('../gasWalletService', () => ({ decryptGasSeed: vi.fn(), deriveEvmPrivateKeyHex: vi.fn(), HOT_WALLET_INDEX: 0 }))
vi.mock('../rpcFallback', () => ({ getWorkingRpcUrlOrPrimary: vi.fn() }))
vi.mock('../../evmRpc', () => ({
  getTransactionCount: vi.fn(),
  getTransactionReceipt: (...a: unknown[]) => getTransactionReceipt(...a),
}))

import { capUnits, toBaseUnits, waitForReceipt } from '../evmPayout'

describe('payout units', () => {
  it('never asks for more than the wallet holds after float rounding', () => {
    const real = 3235211990999999861n // a real BSC USDT balance; as a float it rounds up
    const requested = toBaseUnits(3.235211990999999861, 18)
    expect(requested).toBeGreaterThan(real)
    expect(capUnits(requested, real)).toBe(real)
  })

  it('handles amounts JavaScript prints as 1e-7', () => {
    expect(toBaseUnits(1e-7, 18)).toBe(100_000_000_000n)
  })
})

describe('waitForReceipt', () => {
  beforeEach(() => getTransactionReceipt.mockReset())

  it('keeps asking through RPC errors and missing receipts', async () => {
    getTransactionReceipt.mockRejectedValueOnce(new Error('403')).mockResolvedValueOnce(null).mockResolvedValueOnce({ status: '0x1' })
    await expect(waitForReceipt('u', 'BSC', '0x1', 1000, 1)).resolves.toBe(true)
  })

  it('reports a revert', async () => {
    getTransactionReceipt.mockResolvedValue({ status: '0x0' })
    await expect(waitForReceipt('u', 'BSC', '0x1', 1000, 1)).resolves.toBe(false)
  })

  it('rejects when no receipt ever arrives', async () => {
    getTransactionReceipt.mockResolvedValue(null)
    await expect(waitForReceipt('u', 'BSC', '0x1', 20, 1)).rejects.toThrow('No receipt')
  })
})
