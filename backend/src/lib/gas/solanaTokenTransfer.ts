import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'

// Only the two fixed SPL instructions used for single-owner USDT/USDC delivery.
// https://solana.com/docs/tokens/basics/transfer-tokens
const ASSOCIATED = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
const PROGRAMS = new Set([
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
])

type Transfer = {
  programId: PublicKey
  source: PublicKey
  recipient: PublicKey
  mint: PublicKey
  payer: PublicKey
  amount: bigint
  decimals: number
}

export function buildTokenTransfer({ programId, source, recipient, mint, payer, amount, decimals }: Transfer) {
  if (!PROGRAMS.has(programId.toBase58())) throw new Error('Unsupported SPL mint owner')
  if (amount <= 0n || amount > 0xffffffffffffffffn) throw new RangeError('Invalid SPL amount')
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) throw new RangeError('Invalid SPL decimals')

  const [destination] = PublicKey.findProgramAddressSync(
    [recipient.toBuffer(), programId.toBuffer(), mint.toBuffer()], ASSOCIATED,
  )
  const key = (pubkey: PublicKey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner })
  const create = new TransactionInstruction({
    programId: ASSOCIATED,
    keys: [key(payer, true, true), key(destination, true), key(recipient), key(mint), key(SystemProgram.programId), key(programId)],
    data: Buffer.from([1]), // CreateIdempotent
  })
  const data = Buffer.alloc(10)
  data[0] = 12 // TransferChecked
  data.writeBigUInt64LE(amount, 1)
  data[9] = decimals
  const transfer = new TransactionInstruction({
    programId,
    keys: [key(source, true), key(mint), key(destination, true), key(payer, false, true)],
    data,
  })
  return [create, transfer] as const
}
