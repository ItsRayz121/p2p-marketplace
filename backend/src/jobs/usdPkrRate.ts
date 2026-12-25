// Bank USD → PKR rate for the rate updater. It is NOT what users are charged: prices use the
// platform's own USDT rate (services/platformRate.service.ts). This one is that rate's sanity
// check and last fallback, and is stored under its own key so the two never mix.
//
// Source: exchangerate-api.com. With EXCHANGERATE_API_KEY set it uses the keyed v6 API;
// without one it uses the same provider's free keyless endpoint (open.er-api.com), which
// updates once a day. Either way we fetch at most once an hour (the rate updater runs every
// 5 min), so neither the keyed quota nor the keyless rate limit is ever approached.
//
// Every failure is treated as a failure: an HTTP error, a non-"success" body or a missing /
// out-of-range PKR value all fall back to the last real cached rate (and alert if that is
// older than 6 h), or to the hardcoded value with an alert. The hardcoded value is never
// returned as if it were real, so it is never cached as real either.
//
// Switching source needs no code change: setting EXCHANGERATE_API_KEY on Railway moves to the
// keyed API; removing it goes back to the keyless endpoint.

import { redis } from '../lib/redis'
import { logger } from '../lib/logger'
import { env } from '../lib/env'
import { createAdminNotif } from '../services/adminNotification.service'
import { FX_USD_PKR_KEY } from '../services/platformRate.service'

export const HARDCODED_USD_PKR = 278.5

const CACHE_KEY = FX_USD_PKR_KEY            // plain number
const FRESH_KEY = 'fx:USD_PKR:fresh'        // present = no need to fetch again yet
const LAST_OK_KEY = 'fx:USD_PKR:lastOk'     // ISO time of the last successful fetch
const ALERT_KEY = 'fx:USD_PKR:alerted'      // de-dupes admin alerts

const FRESH_SECONDS = 3600                  // fetch at most hourly when healthy
const BACKOFF_SECONDS = 900                 // after a failure with a usable cache, retry in 15 min
const STALE_ALERT_MS = 6 * 3600_000         // alert when the cached real rate is older than this
const ALERT_EVERY_SECONDS = 6 * 3600        // at most one alert per 6 h

// PKR per USD has been ~150–300 for years; anything outside this is a broken response.
const MIN_SANE = 100
const MAX_SANE = 1000

export type UsdPkrResult = {
  usdPkr: number
  /** true only when the hardcoded fallback is in use; it is never cached. */
  usingHardcodedPkr: boolean
  source: 'cache' | 'exchangerate-api' | 'open.er-api' | 'stale-cache' | 'hardcoded'
}

async function fetchUsdPkr(): Promise<{ value: number; source: 'exchangerate-api' | 'open.er-api' }> {
  const key = env.EXCHANGERATE_API_KEY
  const source = key ? 'exchangerate-api' : 'open.er-api'
  const url = key
    ? `https://v6.exchangerate-api.com/v6/${key}/latest/USD`
    : 'https://open.er-api.com/v6/latest/USD'
  // Never put `url` in an error or log: it can contain the API key.
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
  const body = (await res.json().catch(() => null)) as
    | { result?: string; 'error-type'?: string; conversion_rates?: Record<string, number>; rates?: Record<string, number> }
    | null
  if (!res.ok || !body || body.result !== 'success') {
    throw new Error(`${source} HTTP ${res.status}${body?.['error-type'] ? ` (${body['error-type']})` : ''}`)
  }
  const pkr = (body.conversion_rates ?? body.rates)?.PKR
  if (typeof pkr !== 'number' || !Number.isFinite(pkr) || pkr < MIN_SANE || pkr > MAX_SANE) {
    throw new Error(`${source} returned an unusable PKR rate: ${String(pkr)}`)
  }
  return { value: pkr, source }
}

async function alertOnce(title: string, body: string): Promise<void> {
  const first = await redis.set(ALERT_KEY, '1', 'EX', ALERT_EVERY_SECONDS, 'NX').catch(() => 'OK')
  if (!first) return
  void createAdminNotif({ category: 'SYSTEM', title, repeatKey: `usd-pkr:${title.replace(/\d+/g, '#')}`, body, href: '/admin', telegram: true })
}

export async function resolveUsdPkr(): Promise<UsdPkrResult> {
  const cachedRaw = await redis.get(CACHE_KEY)
  const cached = cachedRaw !== null ? parseFloat(cachedRaw) : NaN
  const hasCache = Number.isFinite(cached) && cached >= MIN_SANE && cached <= MAX_SANE

  if (hasCache && (await redis.get(FRESH_KEY))) {
    return { usdPkr: cached, usingHardcodedPkr: false, source: 'cache' }
  }

  try {
    const { value, source } = await fetchUsdPkr()
    await redis.set(CACHE_KEY, String(value))
    await redis.set(FRESH_KEY, '1', 'EX', FRESH_SECONDS)
    await redis.set(LAST_OK_KEY, new Date().toISOString())
    logger.info({ usdPkr: value, source }, 'USD/PKR rate fetched')
    return { usdPkr: value, usingHardcodedPkr: false, source }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    logger.warn({ reason }, 'USD/PKR fetch failed')

    if (hasCache) {
      await redis.set(FRESH_KEY, '1', 'EX', BACKOFF_SECONDS)
      const lastOk = await redis.get(LAST_OK_KEY)
      const ageMs = lastOk ? Date.now() - new Date(lastOk).getTime() : Infinity
      if (!(ageMs < STALE_ALERT_MS)) {
        logger.error({ usdPkr: cached, lastOk, reason }, 'USD/PKR fetch failing and cached rate is old or unverified')
        await alertOnce(
          'USD/PKR Rate: Fetch Failing',
          `The USD/PKR rate could not be fetched (${reason}). Prices use the USDT listings, so they are only affected while there are none; the backup is the last cached rate ` +
            `${cached} PKR/USD, last confirmed ${lastOk ?? 'never'}. Check the exchange-rate source.`,
        )
      }
      return { usdPkr: cached, usingHardcodedPkr: false, source: 'stale-cache' }
    }

    logger.error({ usdPkr: HARDCODED_USD_PKR, reason }, 'USD/PKR fetch failed AND no cached rate — using hardcoded fallback')
    await alertOnce(
      'USD/PKR Rate: Using Hardcoded Fallback',
      `The USD/PKR rate could not be fetched (${reason}) and no cached rate exists.\n\n` +
        `Prices use the USDT listings. If there are none, gas and trade prices fall back to ` +
        `${HARDCODED_USD_PKR} PKR/USD, which is wrong if the real rate has moved.`,
    )
    return { usdPkr: HARDCODED_USD_PKR, usingHardcodedPkr: true, source: 'hardcoded' }
  }
}
