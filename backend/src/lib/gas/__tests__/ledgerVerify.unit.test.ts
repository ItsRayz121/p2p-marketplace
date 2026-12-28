import { describe, expect, it, vi } from 'vitest'

vi.mock('../../prisma', () => ({ db: {} }))
vi.mock('../gas.confirmation', () => ({ evmEndpoints: vi.fn(), getTxStatus: vi.fn() }))
vi.mock('../../../services/adminNotification.service', () => ({ createAdminNotif: vi.fn() }))

import { judgeEvm } from '../ledgerVerify'
import { deliveryHashProblem } from '../gas.paymentGuards'

const TO = '0x467da810050d0e426875d350c6ae10e4508f4ed1'
const OTHER = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const USDT = '0x55d398326f99059ff775485246999027b3197955'
const entry = (o: object = {}) => ({ id: 'e', chain: 'BSC', entryType: 'gas_delivery', txHash: '0x1', fromAddress: null, toAddress: TO, nativeAmount: -0.01, nativeSymbol: 'BNB', tokenSymbol: null, tokenAmount: null, sourceKey: null, createdAt: new Date(), chainAttempts: 0, ...o }) as never
const tx = (o: object = {}) => ({ hash: '0x1', from: OTHER, to: TO, value: 10n ** 16n, blockNumber: 1n, blockHash: '0x2', input: '0x', ...o }) as never
const receipt = (o: object = {}) => ({ status: '0x1', blockNumber: 1n, from: OTHER, to: TO, transactionHash: '0x1', logs: [], ...o }) as never
const pad = (a: string) => `0x${a.slice(2).padStart(64, '0')}`
const transfer = (to: string, wei: bigint, contract = USDT) => ({
  address: contract, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', pad(OTHER), pad(to)],
  data: `0x${wei.toString(16).padStart(64, '0')}`, transactionHash: '0x1', logIndex: '0x0',
})

describe('wallet activity on-chain check', () => {
  it('confirms a matching transfer', () => {
    expect(judgeEvm(entry(), tx(), receipt(), 'BSC').status).toBe('verified')
  })
  it('spots a wrong receiver, a wrong amount and a failed transaction', () => {
    expect(judgeEvm(entry(), tx({ to: OTHER }), receipt(), 'BSC').status).toBe('mismatch_receiver')
    expect(judgeEvm(entry(), tx({ value: 10n ** 15n }), receipt(), 'BSC').status).toBe('mismatch_amount')
    expect(judgeEvm(entry(), tx(), receipt({ status: '0x0' }), 'BSC').status).toBe('reverted')
  })
  it('does not raise an alarm for an exchange payout through a contract', () => {
    expect(judgeEvm(entry(), tx({ to: OTHER, input: '0xabcdef' }), receipt(), 'BSC').status).toBe('contract')
  })
  it('reads USDT from the real contract only', () => {
    const e = entry({ tokenSymbol: 'USDT', tokenAmount: 5, nativeAmount: 0 })
    expect(judgeEvm(e, tx({ value: 0n }), receipt({ logs: [transfer(TO, 5n * 10n ** 18n)] }), 'BSC').status).toBe('verified')
    expect(judgeEvm(e, tx({ value: 0n }), receipt({ logs: [transfer(TO, 4n * 10n ** 18n)] }), 'BSC').status).toBe('mismatch_amount')
    expect(judgeEvm(e, tx({ value: 0n }), receipt({ logs: [transfer(TO, 5n * 10n ** 18n, OTHER)] }), 'BSC').status).toBe('mismatch_receiver')
  })
})

describe('delivery hash guard', () => {
  const wallet = `0x${'ad6bf95a0be5edd6'.repeat(4)}`
  const hash = `0x${'1f2e3d4c5b6a7980'.repeat(4)}`
  const own = new Set([wallet])
  const order = { chain: 'APT', isEvm: false, addresses: [`0x${'77aa55cc33ee1100'.repeat(4)}`] }
  it('refuses our wallet and the buyer address as a hash', () => {
    expect(deliveryHashProblem(wallet, order, own)).toMatch(/our own wallet/)
    expect(deliveryHashProblem(order.addresses[0]!, order, own)).toMatch(/wallet address/)
  })
  it('refuses a cut-off hash and accepts a real one', () => {
    expect(deliveryHashProblem(hash.slice(0, 40), order, own)).toMatch(/full transaction hash/)
    expect(deliveryHashProblem(hash, order, own)).toBeNull()
    expect(deliveryHashProblem(hash.slice(2), { ...order, chain: 'TRON' }, own)).toBeNull()
  })
})
