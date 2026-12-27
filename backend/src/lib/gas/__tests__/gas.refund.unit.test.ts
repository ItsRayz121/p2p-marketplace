/** An EVM refund is marked as sent before it leaves, and only when it could really be sent. */
import { beforeEach, expect, it, vi } from 'vitest'
import { keccak256 } from 'viem'

const log = vi.hoisted(() => ({ steps: [] as string[], estimateFails: false }))
vi.mock('viem', async (orig) => ({
  ...(await orig<typeof import('viem')>()),
  createWalletClient: () => ({
    prepareTransactionRequest: async (tx: { nonce: number; to: string }) => { if (log.estimateFails) throw new Error('execution reverted'); log.steps.push(`prepare ${tx.nonce} ${tx.to}`); return tx },
    signTransaction: async () => '0x1234',
  }),
  createPublicClient: () => ({ sendRawTransaction: async () => { log.steps.push('send') } }),
}))
vi.mock('../../env', () => ({ env: new Proxy({}, { get: () => 'http://127.0.0.1:1' }) }))
vi.mock('../../evmRpc', () => ({ getTransactionCount: async () => 7 }))
vi.mock('../../hotWalletLock', () => ({ withHotWalletLock: async (c: string, fn: () => unknown) => { log.steps.push(`lock ${c}`); return fn() } }))
vi.mock('../rpcFallback', () => ({ getWorkingRpcUrl: async () => 'http://127.0.0.1:1', getRpcUrlsInOrder: () => [] }))
vi.mock('../gasWalletService', () => ({ HOT_WALLET_INDEX: 0, decryptGasSeed: () => Buffer.alloc(64), deriveEvmPrivateKeyHex: () => '0x' + '11'.repeat(32), deriveTronPrivateKeyHex: () => '' }))

import { sendUsdtRefund } from '../gas.refund'

const refund = () => sendUsdtRefund('BSC', '0x3333333333333333333333333333333333333333', 2 as never, async (h) => { log.steps.push(`mark ${h}`) })
beforeEach(() => { log.steps.length = 0; log.estimateFails = false })

it('locks the wallet, marks the refund with its hash, then sends', async () => {
  const hash = keccak256('0x1234')
  expect(await refund()).toBe(hash)
  expect(log.steps).toEqual(['lock BSC', 'prepare 7 0x55d398326f99059fF775485246999027B3197955', `mark ${hash}`, 'send'])
}, 60_000)

it('a refund that cannot succeed is not marked, so it may be tried again', async () => {
  log.estimateFails = true
  await expect(refund()).rejects.toThrow('reverted')
  expect(log.steps).toEqual(['lock BSC'])
}, 60_000)
