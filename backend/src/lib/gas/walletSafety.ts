import { redis } from '../redis'
import { db } from '../prisma'

// The monitor runs every five minutes. Only a successful observation can renew
// this short-lived proof. A paused flag expiring must never reopen a funded rail.
const FRESH_SECONDS = 360
const sampleKey = (chain: string) => `gas_wallet_sample:${chain}`

export async function recordWalletSample(chain: string, address: string, usd: number | null) {
  if (usd === null || !Number.isFinite(usd) || usd < 0) {
    await redis.del(sampleKey(chain))
    return
  }
  await redis.set(sampleKey(chain), JSON.stringify({ address, usd }), 'EX', FRESH_SECONDS)
}

export async function walletBlocked(chain: string, address: string | undefined, threshold: number | null) {
  if (!address) return true
  if (threshold == null) return Boolean(await redis.get(`gas_wallet_paused:${chain}`))
  const [paused, sample] = await redis.mget(`gas_wallet_paused:${chain}`, sampleKey(chain))
  if (paused || !sample || !Number.isFinite(threshold)) return true
  try {
    const reading = JSON.parse(sample)
    return reading.address !== address || !Number.isFinite(reading.usd) || reading.usd <= threshold
  } catch {
    return true
  }
}

// Older and merchant orders do not carry the token's chain configuration.
export async function legacyWalletBlocked(chain: string, address?: string) {
  const cfg = await db.gasChainConfig.findFirst({
    where: { backendChainId: chain },
    select: { pauseThresholdUsd: true, isActive: true, isArchived: true },
  })
  if (cfg && (!cfg.isActive || cfg.isArchived)) return true
  return walletBlocked(chain, address, cfg?.pauseThresholdUsd ?? null)
}
