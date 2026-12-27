/**
 * SUI delivery check: NON-DESTRUCTIVE.
 *
 *   npm run gas:probe-sui
 *
 * Shows the SUI hot wallet's balance and has the network run a tiny payout (0.000001 SUI to the wallet
 * itself) without committing it. Nothing is signed or sent. Run it where the gas seed env vars exist.
 */
import 'dotenv/config'
import { env } from '../lib/env'
import { getSuiHotWalletAddress } from '../lib/gas/suiWalletService'
import { getSuiCoinBalance, prepareSuiTransfer } from '../lib/gas/suiNetwork'
import { SUI_COIN_TYPE } from '../lib/gas/suiTx'

async function main() {
  const address = getSuiHotWalletAddress()
  if (!address) throw new Error('Gas wallet not configured (GAS_MASTER_KEY / GAS_SEED_CIPHERTEXT missing)')
  console.log('Network   ', env.SUI_GRAPHQL_URL)
  console.log('Hot wallet', address)
  console.log('Balance   ', Number(await getSuiCoinBalance(address)) / 1e9, 'SUI')
  await prepareSuiTransfer({ sender: address, to: address, coinType: SUI_COIN_TYPE, amount: 1_000n })
  console.log('Result     OK: a real payout would succeed')
}

main().then(() => process.exit(0)).catch((err) => {
  console.error('Result     FAILED:', err instanceof Error ? err.message : err)
  process.exit(1)
})
