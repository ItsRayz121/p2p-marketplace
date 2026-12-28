import { expect, it } from 'vitest'
import { tonHistoryAdapter } from '../tonHistory'
import { Address, beginCell, Cell, Dictionary, storeTransaction } from '@ton/core'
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

it('accepts a transaction that has no incoming message', async () => {
  const data = beginCell().store(storeTransaction({
    address: 0n, lt: 1n, prevTransactionHash: 0n, prevTransactionLt: 0n, now: 1,
    outMessagesCount: 0, oldStatus: 'active', endStatus: 'active',
    outMessages: Dictionary.empty(), totalFees: { coins: 0n },
    stateUpdate: { oldHash: Buffer.alloc(32), newHash: Buffer.alloc(32) },
    description: {
      type: 'generic', creditFirst: false, computePhase: { type: 'skipped', reason: 'no-gas' },
      aborted: true, destroyed: false,
    },
    raw: Cell.EMPTY, hash: () => Cell.EMPTY.hash(),
  })).endCell().toBoc().toString('base64')
  const tx = {
    data, utime: 1, transaction_id: { lt: '1', hash: 'h' },
    fee: '0', storage_fee: '0', other_fee: '0', out_msgs: [],
  }
  const result: unknown[] = [tx]
  const client = new TonClient({
    endpoint: 'https://example.invalid',
    httpAdapter: tonHistoryAdapter(async config => ({
      data: JSON.stringify({ ok: true, result }), status: 200, statusText: 'OK', headers: {}, config,
    })),
  })
  const read = () => client.getTransactions(Address.parse(`0:${'0'.repeat(64)}`), { limit: 60, archival: true })
  const decoded = await read()
  expect(decoded).toHaveLength(1)
  expect(decoded[0]?.lt).toBe(1n)
  expect(decoded[0]?.inMessage).toBeFalsy()
  for (const malformed of [{ in_msg: null }, { in_msg: {} }, { out_msgs: 'invalid' }]) {
    result[1] = { ...tx, ...malformed }
    await expect(read()).rejects.toThrow('Malformed response')
  }
})
