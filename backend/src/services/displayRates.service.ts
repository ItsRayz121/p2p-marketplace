// USD → local currency rates for "about how much is this in my money" estimates on the
// public token pages and articles. DISPLAY ONLY: trades, gas and wallets never read these
// (they use services/platformRate.service.ts, which also replaces PKR on /markets/fx).
//
// Source: the same provider's keyless daily endpoint as usdPkrRate.ts. It must be credited
// wherever the numbers show ("Rates By Exchange Rate API", see LocalPriceTable.tsx).

import { redis } from '../lib/redis'
import { logger } from '../lib/logger'

export const DISPLAY_CURRENCIES = ['PKR', 'INR', 'BDT', 'NGN', 'IDR'] as const
export type DisplayCurrency = (typeof DISPLAY_CURRENCIES)[number]

export interface DisplayRates {
  /** Units of local currency per 1 USD. A currency with no usable value is left out. */
  rates: Partial<Record<DisplayCurrency, number>>
  updatedAt: string
}

const KEY = 'display:fx'
const RETRY_KEY = 'display:fx:retry'
const FRESH_MS = 12 * 3600_000        // the source updates once a day
const MAX_AGE_SECONDS = 7 * 24 * 3600 // older than a week: show nothing rather than a wrong price
const RETRY_SECONDS = 900

// Wide bounds that only catch a broken response.
const SANE: Record<DisplayCurrency, [number, number]> = {
  PKR: [100, 1000], INR: [40, 300], BDT: [60, 500], NGN: [300, 10_000], IDR: [8_000, 60_000],
}

export function pickRates(raw: Record<string, unknown> | undefined): DisplayRates['rates'] {
  const out: DisplayRates['rates'] = {}
  for (const c of DISPLAY_CURRENCIES) {
    const v = raw?.[c]
    const [min, max] = SANE[c]
    if (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max) out[c] = v
  }
  return out
}

/** Never throws. null = no recent rates, so callers hide the estimates. */
export async function getDisplayRates(): Promise<DisplayRates | null> {
  let cached: DisplayRates | null = null
  try {
    const raw = await redis.get(KEY)
    if (raw) cached = JSON.parse(raw) as DisplayRates
    if (cached && Date.now() - new Date(cached.updatedAt).getTime() < FRESH_MS) return cached
    // One caller at a time refreshes; after a failure, wait before trying again.
    if (!(await redis.set(RETRY_KEY, '1', 'EX', RETRY_SECONDS, 'NX'))) return cached

    const res = await fetch('https://open.er-api.com/v6/latest/USD', { signal: AbortSignal.timeout(5000) })
    const body = (await res.json()) as { result?: string; rates?: Record<string, unknown> }
    const rates = pickRates(body.rates)
    if (!res.ok || body.result !== 'success' || Object.keys(rates).length === 0) throw new Error(`HTTP ${res.status}`)
    const fresh: DisplayRates = { rates, updatedAt: new Date().toISOString() }
    await redis.set(KEY, JSON.stringify(fresh), 'EX', MAX_AGE_SECONDS)
    return fresh
  } catch (err) {
    logger.warn({ reason: err instanceof Error ? err.message : String(err) }, 'Display FX rates unavailable')
    return cached
  }
}
