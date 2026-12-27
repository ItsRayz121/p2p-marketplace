import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../env', () => ({ env: { SUI_GRAPHQL_URL: 'https://sui.test/graphql' } }))
vi.mock('../../logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))

import { bcs } from '@mysten/sui/bcs'
import { encodeSuiTransfer, planSuiSpend, suiDigest, SUI_COIN_TYPE, SUI_GAS_BUDGET_MIST, type SuiCoinRef } from '../suiTx'
import { sendSuiTransfer, getSuiTxState } from '../suiNetwork'

const DIGEST = '4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S'
const SENDER = `0x${'11'.repeat(32)}`
const TO = `0x${'22'.repeat(32)}`
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'
const coin = (n: number, balance: bigint): SuiCoinRef => ({ objectId: `0x${String(n).padStart(64, '0')}`, version: '5', digest: DIGEST, balance })
const validity = { minEpoch: 10, maxEpoch: 10, chain: DIGEST, nonce: 7 }

describe('planSuiSpend', () => {
  it('uses the fewest coins, and the amount plus the fee must be covered', () => {
    const coins = [coin(1, 5n), coin(2, SUI_GAS_BUDGET_MIST + 100n), coin(3, 50n)]
    expect(planSuiSpend({ amount: 100n, native: true, sui: { coins, addressBalance: 0n } })).toEqual({ gasCoins: [coins[1]], source: { kind: 'gasCoin' } })
    expect(() => planSuiSpend({ amount: 1000n, native: true, sui: { coins, addressBalance: 0n } })).toThrow(/Insufficient SUI balance/)
  })
  it('falls back to the address balance for the amount and the fee', () => {
    expect(planSuiSpend({ amount: 100n, native: true, sui: { coins: [], addressBalance: SUI_GAS_BUDGET_MIST + 100n } })).toEqual({ gasCoins: [], source: { kind: 'addressBalance' } })
  })
  it('a token payout needs SUI for the fee and enough of the token', () => {
    const sui = { coins: [coin(1, SUI_GAS_BUDGET_MIST)], addressBalance: 0n }
    expect(planSuiSpend({ amount: 9n, native: false, sui, token: { coins: [coin(2, 5n), coin(3, 6n)], addressBalance: 0n } }).source).toEqual({ kind: 'coins', coins: [coin(3, 6n), coin(2, 5n)] })
    expect(() => planSuiSpend({ amount: 9n, native: false, sui, token: { coins: [], addressBalance: 8n } })).toThrow(/Insufficient token balance/)
    expect(() => planSuiSpend({ amount: 9n, native: false, sui: { coins: [], addressBalance: 0n }, token: { coins: [coin(2, 9n)], addressBalance: 0n } })).toThrow(/network fee/)
  })
  it('refuses a zero amount', () => {
    expect(() => planSuiSpend({ amount: 0n, native: true, sui: { coins: [], addressBalance: 10n ** 12n } })).toThrow(/positive/)
  })
})

describe('encodeSuiTransfer', () => {
  const encode = (coinType: string, plan: Parameters<typeof encodeSuiTransfer>[0]['plan']) =>
    encodeSuiTransfer({ sender: SENDER, to: TO, coinType, amount: 1_000n, plan, gasPrice: 100n, validity })

  // These layouts were accepted by mainnet's simulateTransaction on 2026-12-27. A changed digest means changed bytes.
  it('keeps the byte layout the network accepted', () => {
    expect([
      encode(SUI_COIN_TYPE, { gasCoins: [coin(1, 10n ** 9n)], source: { kind: 'gasCoin' } }),
      encode(SUI_COIN_TYPE, { gasCoins: [], source: { kind: 'addressBalance' } }),
      encode(USDC, { gasCoins: [coin(1, 10n ** 9n)], source: { kind: 'coins', coins: [coin(2, 600n), coin(3, 500n)] } }),
      encode(USDC, { gasCoins: [], source: { kind: 'addressBalance' } }),
    ].map(suiDigest)).toMatchInlineSnapshot(`
      [
        "EpYjDcpPw4mW3kBXvBnhYSf5VaADd5KEjvQ4uMV7dWvg",
        "7hsRr5HGoqngqs668FY3rpk7BEhTTXSoAuqdmauthZPi",
        "C8tr9zzUHzyV1FDiK8hdfXSdfCjcVxzYiA1WTQGzQKHq",
        "79NdoDe7E4tiKBVwLGBxsQRPDinoUcfFEACc312JJkkR",
      ]
    `)
  })
  it('expires with the epoch', () => {
    const bytes = encode(SUI_COIN_TYPE, { gasCoins: [], source: { kind: 'addressBalance' } })
    // ValidDuring(2), minEpoch Some(10), maxEpoch Some(10), no timestamps, chain digest, nonce
    const tail = [2, 1, 10, 0, 0, 0, 0, 0, 0, 0, 1, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...bcs.ObjectDigest.serialize(DIGEST).toBytes(), 7, 0, 0, 0]
    expect([...bytes.slice(-tail.length)]).toEqual(tail)
  })
})

describe('sendSuiTransfer', () => {
  const calls: string[] = []
  let simulate: 'SUCCESS' | 'FAILURE' = 'SUCCESS'
  let execute: () => Response = () => new Response()
  const json = (data: unknown) => new Response(JSON.stringify({ data }))
  const request = { sender: SENDER, to: TO, coinType: SUI_COIN_TYPE, amount: 1_000n }
  const sign = async () => { calls.push('sign'); return { signature: 'sig' } }
  const journal = async () => { calls.push('journal') }

  beforeEach(() => {
    calls.length = 0
    simulate = 'SUCCESS'
    execute = () => json({ executeTransaction: { effects: { status: 'SUCCESS' } } })
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: { body: string }) => {
      const { query, variables } = JSON.parse(init.body) as { query: string; variables: { t: { bcs: { value: string } } } }
      if (query.includes('chainIdentifier')) return json({ chainIdentifier: DIGEST, epoch: { epochId: 10, startTimestamp: new Date().toISOString(), referenceGasPrice: '100' } })
      if (query.includes('objects(')) return json({ address: { balance: { addressBalance: '1000000000' }, objects: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] } } })
      if (query.includes('simulateTransaction')) {
        calls.push('simulate')
        return json({ simulateTransaction: { effects: { digest: suiDigest(Buffer.from(variables.t.bcs.value, 'base64')), status: simulate, executionError: null } } })
      }
      if (query.includes('executeTransaction')) { calls.push('execute'); return execute() }
      return json({ transaction: { effects: { status: 'SUCCESS' } } })
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('checks, signs and journals before it broadcasts', async () => {
    await sendSuiTransfer(request, sign, journal)
    expect(calls).toEqual(['simulate', 'sign', 'journal', 'execute'])
  })
  it('never signs a payout the network says would fail', async () => {
    simulate = 'FAILURE'
    await expect(sendSuiTransfer(request, sign, journal)).rejects.toThrow(/would fail/)
    expect(calls).toEqual(['simulate'])
  })
  it('does not broadcast when the digest could not be stored', async () => {
    await expect(sendSuiTransfer(request, sign, async () => { throw new Error('db down') })).rejects.toThrow('db down')
    expect(calls).not.toContain('execute')
  })
  it('an error after the journal is an unknown outcome, not a failure to retry', async () => {
    execute = () => new Response(JSON.stringify({ errors: [{ message: 'boom' }] }))
    await expect(sendSuiTransfer(request, sign, journal)).resolves.toMatch(/^[1-9A-HJ-NP-Za-km-z]{40,}$/)
  })
  it('sends one at a time, and a failed payout does not block the next', async () => {
    const failed = sendSuiTransfer(request, async () => { throw new Error('no key') }, journal)
    const next = sendSuiTransfer(request, sign, journal)
    await expect(failed).rejects.toThrow('no key')
    await next
    expect(calls).toEqual(['simulate', 'simulate', 'sign', 'journal', 'execute'])
  })
  it('reads a transaction as success, reverted or not found', async () => {
    const states = [{ transaction: { effects: { status: 'SUCCESS' } } }, { transaction: { effects: { status: 'FAILURE' } } }, { transaction: null }]
    vi.stubGlobal('fetch', vi.fn(async () => json(states.shift())))
    expect([await getSuiTxState('a'), await getSuiTxState('b'), await getSuiTxState('c')]).toEqual(['success', 'reverted', 'not_found'])
  })
})
