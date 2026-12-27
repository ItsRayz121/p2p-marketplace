/**
 * SUI transfer encoding: turns "send X of coin T to A" into the exact bytes that get signed. No I/O.
 *
 * The bytes are encoded here because the installed @mysten/sui (1.x) resolves transactions over JSON-RPC,
 * which SUI switched off in 2026, and cannot express two newer features we need. The versions that can are
 * ESM-only and need Node 22. Layouts match @mysten/sui 3.x `bcs`; suiTx.unit.test.ts pins them.
 *
 *  - Address balance: SUI can sit in the address itself instead of in Coin objects. It is spent with a
 *    FundsWithdrawal input, and gas is paid from it by leaving the gas payment empty.
 *  - ValidDuring: the network refuses the transaction after a set epoch (SUI's 24-hour day), so a payout not
 *    seen by then can never land later. gas.attemptRules relies on that before it allows a second attempt.
 *    The timestamp fields would be tighter, but the network rejects them as not supported yet (Dec 2026).
 */
import { bcs } from '@mysten/sui/bcs'
import { TransactionDataBuilder } from '@mysten/sui/transactions'

export const SUI_COIN_TYPE = '0x2::sui::SUI'
/** Reserved for the network fee. Only what is used gets charged; a transfer costs about 0.002 SUI. */
export const SUI_GAS_BUDGET_MIST = 10_000_000n
/** Coin objects merged in one transaction. The network's own gas-payment limit is 256. */
export const SUI_MAX_COINS = 50

export interface SuiCoinRef { objectId: string; version: string; digest: string; balance: bigint }
export interface SuiFunds { coins: SuiCoinRef[]; addressBalance: bigint }

/** Where the network fee and the amount sent come from. */
export interface SuiSpendPlan {
  /** Coin objects that pay the fee. Empty = paid from the address balance. */
  gasCoins: SuiCoinRef[]
  source:
    | { kind: 'gasCoin' }
    | { kind: 'coins'; coins: SuiCoinRef[] }
    | { kind: 'addressBalance' }
}

const FundsWithdrawal = bcs.struct('FundsWithdrawal', {
  reservation: bcs.enum('Reservation', { MaxAmountU64: bcs.u64() }),
  typeArg: bcs.enum('WithdrawalType', { Balance: bcs.TypeTag }),
  withdrawFrom: bcs.enum('WithdrawFrom', { Sender: null, Sponsor: null }),
})
const CallArg = bcs.enum('CallArg', {
  Pure: bcs.struct('Pure', { bytes: bcs.vector(bcs.u8()) }),
  Object: bcs.ObjectArg,
  FundsWithdrawal,
})
const TransactionExpiration = bcs.enum('TransactionExpiration', {
  None: null,
  Epoch: bcs.u64(),
  ValidDuring: bcs.struct('ValidDuring', {
    minEpoch: bcs.option(bcs.u64()),
    maxEpoch: bcs.option(bcs.u64()),
    minTimestamp: bcs.option(bcs.u64()),
    maxTimestamp: bcs.option(bcs.u64()),
    chain: bcs.ObjectDigest,
    nonce: bcs.u32(),
  }),
})
const TransactionData = bcs.enum('TransactionData', {
  V1: bcs.struct('TransactionDataV1', {
    kind: bcs.enum('TransactionKind', {
      ProgrammableTransaction: bcs.struct('ProgrammableTransaction', {
        inputs: bcs.vector(CallArg),
        commands: bcs.vector(bcs.Command),
      }),
    }),
    sender: bcs.Address,
    gasData: bcs.GasData,
    expiration: TransactionExpiration,
  }),
})

const total = (coins: SuiCoinRef[]) => coins.reduce((sum, c) => sum + c.balance, 0n)

/** Fewest coins (largest first) that cover `need`, or null when they cannot. */
function pickCoins(coins: SuiCoinRef[], need: bigint): SuiCoinRef[] | null {
  const sorted = [...coins].filter((c) => c.balance > 0n).sort((a, b) => (b.balance > a.balance ? 1 : b.balance < a.balance ? -1 : 0))
  const picked: SuiCoinRef[] = []
  let covered = 0n
  for (const c of sorted.slice(0, SUI_MAX_COINS)) {
    picked.push(c)
    covered += c.balance
    if (covered >= need) return picked
  }
  return null
}

/** Decide which funds pay for a transfer. Throws when neither coins nor the address balance cover it. */
export function planSuiSpend(input: { amount: bigint; native: boolean; sui: SuiFunds; token?: SuiFunds }): SuiSpendPlan {
  const { amount, native, sui, token } = input
  if (amount <= 0n) throw new Error('SUI transfer amount must be positive')

  if (native) {
    const gasCoins = pickCoins(sui.coins, amount + SUI_GAS_BUDGET_MIST)
    if (gasCoins) return { gasCoins, source: { kind: 'gasCoin' } }
    if (sui.addressBalance >= amount + SUI_GAS_BUDGET_MIST) return { gasCoins: [], source: { kind: 'addressBalance' } }
    throw new Error(`Insufficient SUI balance: holds ${total(sui.coins)} MIST in coins and ${sui.addressBalance} in the address balance, one of them must cover ${amount + SUI_GAS_BUDGET_MIST}`)
  }

  const gasCoins = pickCoins(sui.coins, SUI_GAS_BUDGET_MIST) ?? (sui.addressBalance >= SUI_GAS_BUDGET_MIST ? [] : null)
  if (!gasCoins) throw new Error('Insufficient SUI balance to pay the network fee')
  const held = token ?? { coins: [], addressBalance: 0n }
  const coins = pickCoins(held.coins, amount)
  if (coins) return { gasCoins, source: { kind: 'coins', coins } }
  if (held.addressBalance >= amount) return { gasCoins, source: { kind: 'addressBalance' } }
  throw new Error(`Insufficient token balance: holds ${total(held.coins)} base units in coins and ${held.addressBalance} in the address balance, one of them must cover ${amount}`)
}

export interface SuiValidity { minEpoch: number; maxEpoch: number; chain: string; nonce: number }

/** The exact bytes to sign for one transfer. */
export function encodeSuiTransfer(input: {
  sender: string
  to: string
  coinType: string
  amount: bigint
  plan: SuiSpendPlan
  gasPrice: bigint
  validity: SuiValidity
}): Uint8Array {
  const { sender, to, coinType, amount, plan, gasPrice, validity } = input
  const ref = (c: SuiCoinRef) => ({ objectId: c.objectId, version: c.version, digest: c.digest })
  const pure = (bytes: Uint8Array) => ({ Pure: { bytes: [...bytes] } })

  const inputs: Array<Parameters<typeof CallArg.serialize>[0]> = [pure(bcs.Address.serialize(to).toBytes())]
  const commands: Array<Parameters<typeof bcs.Command.serialize>[0]> = []
  const input_ = (arg: (typeof inputs)[number]) => ({ Input: inputs.push(arg) - 1 })
  const recipient = { Input: 0 }

  if (plan.source.kind === 'addressBalance') {
    // Withdraw exactly the amount as a Coin and hand it over.
    const withdrawal = input_({
      FundsWithdrawal: {
        reservation: { MaxAmountU64: amount },
        typeArg: { Balance: coinType },
        withdrawFrom: { Sender: true },
      },
    })
    commands.push({
      MoveCall: { package: '0x2', module: 'coin', function: 'redeem_funds', typeArguments: [coinType], arguments: [withdrawal] },
    })
    commands.push({ TransferObjects: { objects: [{ Result: 0 }], address: recipient } })
  } else {
    let from: { GasCoin: true } | { Input: number } = { GasCoin: true }
    if (plan.source.kind === 'coins') {
      const [first, ...rest] = plan.source.coins.map((c) => input_({ Object: { ImmOrOwnedObject: ref(c) } }))
      from = first!
      if (rest.length) commands.push({ MergeCoins: { destination: from, sources: rest } })
    }
    const split = commands.push({ SplitCoins: { coin: from, amounts: [input_(pure(bcs.u64().serialize(amount).toBytes()))] } }) - 1
    commands.push({ TransferObjects: { objects: [{ NestedResult: [split, 0] }], address: recipient } })
  }

  return TransactionData.serialize({
    V1: {
      kind: { ProgrammableTransaction: { inputs, commands } },
      sender,
      gasData: { payment: plan.gasCoins.map(ref), owner: sender, price: gasPrice, budget: SUI_GAS_BUDGET_MIST },
      expiration: {
        ValidDuring: {
          minEpoch: validity.minEpoch,
          maxEpoch: validity.maxEpoch,
          minTimestamp: null,
          maxTimestamp: null,
          chain: validity.chain,
          nonce: validity.nonce,
        },
      },
    },
  }, { maxSize: 128 * 1024 }).toBytes()
}

export function suiDigest(bytes: Uint8Array): string {
  return TransactionDataBuilder.getDigestFromBytes(bytes)
}
