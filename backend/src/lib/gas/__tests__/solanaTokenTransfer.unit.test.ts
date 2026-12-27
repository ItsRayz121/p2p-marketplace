import { expect, it } from 'vitest'
import { PublicKey, SystemProgram } from '@solana/web3.js'
import { buildTokenTransfer } from '../solanaTokenTransfer'

const pk = (n: number) => new PublicKey(Buffer.alloc(32, n))
const args = { source: pk(4), payer: pk(1), recipient: pk(2), mint: pk(3), amount: 1234567n, decimals: 6 }
// Fixture addresses, data and account flags from @solana/spl-token 0.4.15.
it.each([
  ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'BKbxqhBJfLZNgac5dEUesF1V5xRZSzxDkcpQBAy4c8sw'],
  ['TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', 'DB2rSUqWCtYs8BwzuLqJZK1DfqQ22eeudg4LBS1X6Urh'],
])('matches the SPL instruction layout for %s', (id, dest) => {
  const programId = new PublicKey(id)
  const [create, transfer] = buildTokenTransfer({ ...args, programId })
  expect(create.programId.toBase58()).toBe('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
  expect(create.data.toString('hex')).toBe('01')
  expect(create.keys.map(k => k.pubkey)).toEqual([args.payer, new PublicKey(dest), args.recipient, args.mint, SystemProgram.programId, programId])
  expect(create.keys.map(k => [k.isSigner, k.isWritable])).toEqual([[true,true],[false,true],[false,false],[false,false],[false,false],[false,false]])
  expect(transfer.programId).toEqual(programId)
  expect(transfer.data.toString('hex')).toBe('0c87d612000000000006')
  expect(transfer.keys.map(k => k.pubkey)).toEqual([args.source, args.mint, new PublicKey(dest), args.payer])
  expect(transfer.keys.map(k => [k.isSigner, k.isWritable])).toEqual([[false,true],[false,false],[false,true],[true,false]])
})

it('refuses unknown programs and out-of-range amounts', () => {
  expect(() => buildTokenTransfer({ ...args, programId: pk(5) })).toThrow(/owner/)
  const programId = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
  for (const amount of [0n, -1n, 2n ** 64n]) expect(() => buildTokenTransfer({ ...args, programId, amount })).toThrow(/amount/)
})
