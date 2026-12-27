import { expect, it } from 'vitest'
import { TonClient4 } from '@ton/ton'

// Exercise the actual SDK codecs against the patched shared Zod dependency.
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
