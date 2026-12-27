import { expect, it } from 'vitest'
import { Address } from '@ton/core'
import { TonClient, TonClient4 } from '@ton/ton'

// Exercise the SDK's own response parsers against whichever zod it is installed with.
it('parses TON block metadata and rejects malformed responses offline', async () => {
  const init = { fileHash: 'demo', rootHash: 'root' }
  const payload = { init, last: { ...init, seqno: 123, shard: 'test', workchain: -1 }, stateRootHash: 'state', now: 100 }
  const client = new TonClient4({
    endpoint: 'https://example.invalid',
    httpAdapter: async config => ({ data: payload, status: 200, statusText: 'OK', headers: {}, config }),
  })
  expect((await client.getLastBlock()).last.seqno).toBe(123)
  payload.last.seqno = NaN
  await expect(client.getLastBlock()).rejects.toThrow()
})

// gas.confirmation.ts confirms TON payouts with getTransactions. @ton/ton needs its own
// zod 3 here: under zod 4 one transaction without in_msg makes the whole call fail.
it('accepts a transaction that has no incoming message', async () => {
  const tx = {
    data: 'x', utime: 1, transaction_id: { lt: '1', hash: 'h' },
    fee: '0', storage_fee: '0', other_fee: '0', out_msgs: [],
  }
  const client = new TonClient({
    endpoint: 'https://example.invalid',
    httpAdapter: async config => ({ data: { ok: true, result: [tx] }, status: 200, statusText: 'OK', headers: {}, config }),
  })
  const api = (client as unknown as { api: { getTransactions(a: Address, o: { limit: number }): Promise<unknown[]> } }).api
  expect(await api.getTransactions(Address.parse(`0:${'0'.repeat(64)}`), { limit: 1 })).toHaveLength(1)
})
