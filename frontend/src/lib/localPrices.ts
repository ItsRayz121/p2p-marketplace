import type { DisplayRates, MarketRow } from './api'

export interface LocalPrice { code: string; country: string; value: number }

const COUNTRIES = [
  ['PKR', 'Pakistan'], ['INR', 'India'], ['BDT', 'Bangladesh'], ['NGN', 'Nigeria'], ['IDR', 'Indonesia'],
] as const

/**
 * What one token is worth in each local currency. PKR is the real RupChain price; the others
 * are the USDT price at the day's USD rate, so they are estimates. Missing rates are left out.
 */
export function localPrices(row: Pick<MarketRow, 'lastPricePkr' | 'lastPriceUsdt'>, fx: DisplayRates | null): LocalPrice[] {
  return COUNTRIES.flatMap(([code, country]) => {
    const rate = fx?.rates[code]
    const value = code === 'PKR' && row.lastPricePkr !== null ? row.lastPricePkr
      : row.lastPriceUsdt !== null && rate ? row.lastPriceUsdt * rate
      : null
    return value === null ? [] : [{ code, country, value }]
  })
}

/** Readable at any size: 29,647 · 149.44 · 0.2014 · 0.001748 */
export function fmtLocal(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (n >= 1) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return n.toLocaleString('en-US', { maximumSignificantDigits: 4 })
}
