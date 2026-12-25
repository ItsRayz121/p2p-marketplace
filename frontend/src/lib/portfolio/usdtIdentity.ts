import type { PortfolioAsset } from './types'

/**
 * USDT is shown as "USDT" with its own logo, never as "Tether" beside it. Only the token's own names count:
 * a user's look-alike ("Tether Gold", "USDT Classic") keeps the name it was given.
 */
export function withUsdtIdentity<T extends PortfolioAsset>(a: T): T {
  const name = a.name.trim().toUpperCase()
  const symbol = (a.symbol ?? '').trim().toUpperCase()
  const isUsdt = (symbol === 'USDT' || symbol === '') && ['TETHER', 'TETHER USD', 'TETHER USDT', 'USDT'].includes(name)
  return isUsdt ? { ...a, name: 'USDT', symbol: null, logoUrl: '/logos/token/usdt.svg' } : a
}
