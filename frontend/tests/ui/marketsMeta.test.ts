import { describe, it, expect } from 'vitest'
import type { MarketRow } from '@/lib/api'
import { activityParts, filterGroupOf, filterRows, fmtCompactPkr, sortRows, sortValue, sourceLabel, timeAgo } from '@/lib/marketsMeta'

const NOW = new Date('2026-11-20T10:00:00Z').getTime()
const ago = (ms: number) => new Date(NOW - ms).toISOString()

function row(over: Partial<MarketRow> & { slug: string }): MarketRow {
  return {
    kind: 'ctm', symbol: over.slug.toUpperCase(), name: `${over.slug} token`, logoUrl: null,
    lastPricePkr: 100, lastPriceUsdt: 0.35, buyPricePkr: 99, sellPricePkr: 101, changePercent24h: 1,
    sparkline: [], totalVolumePkr: '1000', totalTrades: 4, lastTradedAt: ago(3_600_000),
    dataSource: 'completed_trades', lowData: false, ...over,
  }
}

describe('filterRows / filterGroupOf', () => {
  const rows = [row({ slug: 'usdt', kind: 'usdt', name: 'Tether USD' }), row({ slug: 'aaa', name: 'Alpha' }), row({ slug: 'trx', kind: 'gas', name: 'Tron' })]
  it('groups by the explicit kind field only: usdt+ctm are tokens, gas is gas', () => {
    expect(rows.map(filterGroupOf)).toEqual(['tokens', 'tokens', 'gas'])
    expect(filterRows(rows, 'tokens', '').map((r) => r.slug)).toEqual(['usdt', 'aaa'])
    expect(filterRows(rows, 'gas', '').map((r) => r.slug)).toEqual(['trx'])
    expect(filterRows(rows, 'all', '')).toHaveLength(3)
  })
  it('does not classify by name: a gas row called "Token" stays gas', () => {
    expect(filterGroupOf(row({ slug: 'x', kind: 'gas', name: 'Community Token' }))).toBe('gas')
  })
  it('searches name and symbol case-insensitively and combines with the filter', () => {
    expect(filterRows(rows, 'all', 'ALP').map((r) => r.slug)).toEqual(['aaa'])
    expect(filterRows(rows, 'all', 'trx').map((r) => r.slug)).toEqual(['trx'])
    expect(filterRows(rows, 'gas', 'alpha')).toEqual([])
    expect(filterRows(rows, 'all', '   ')).toHaveLength(3)
  })
})

describe('sortRows', () => {
  const rows = [
    row({ slug: 'a', totalVolumePkr: '500', lastPricePkr: 10, changePercent24h: -2 }),
    row({ slug: 'b', totalVolumePkr: null, lastPricePkr: null, changePercent24h: null }),
    row({ slug: 'c', totalVolumePkr: '9000', lastPricePkr: 30, changePercent24h: 5 }),
    row({ slug: 'd', totalVolumePkr: 'abc', lastPricePkr: Number.NaN, changePercent24h: Infinity }),
    row({ slug: 'e', totalVolumePkr: '500', lastPricePkr: 10, changePercent24h: -2 }),
  ]
  const order = (k: Parameters<typeof sortRows>[1], d: Parameters<typeof sortRows>[2]) => sortRows(rows, k, d).map((r) => r.slug).join('')

  it('default returns the server order untouched (same array)', () => {
    expect(sortRows(rows, 'default', 'desc')).toBe(rows)
  })
  it('sorts each key in both directions, missing and invalid values always last', () => {
    expect(order('volume', 'desc')).toBe('caebd')
    expect(order('volume', 'asc')).toBe('aecbd')
    expect(order('price', 'desc')).toBe('caebd')
    expect(order('price', 'asc')).toBe('aecbd')
    expect(order('change', 'desc')).toBe('caebd')
    expect(order('change', 'asc')).toBe('aecbd')
  })
  it('is stable: equal values (a, e) keep their server order in both directions', () => {
    expect(order('volume', 'desc').indexOf('a')).toBeLessThan(order('volume', 'desc').indexOf('e'))
    expect(order('volume', 'asc').indexOf('a')).toBeLessThan(order('volume', 'asc').indexOf('e'))
  })
  it('does not mutate its input', () => {
    const copy = [...rows]
    sortRows(rows, 'price', 'asc')
    expect(rows).toEqual(copy)
  })
  it('rejects negative or non-numeric volume strings and non-finite numbers', () => {
    expect(sortValue(row({ slug: 'n', totalVolumePkr: '-5' }), 'volume')).toBeNull()
    expect(sortValue(row({ slug: 'n', totalVolumePkr: '' }), 'volume')).toBeNull()
    expect(sortValue(row({ slug: 'n', lastPricePkr: Infinity }), 'price')).toBeNull()
  })
})

describe('timeAgo', () => {
  it('formats and clamps', () => {
    expect(timeAgo(ago(10_000), NOW)).toBe('just now')
    expect(timeAgo(ago(5 * 60_000), NOW)).toBe('5 min ago')
    expect(timeAgo(ago(3 * 3_600_000), NOW)).toBe('3 h ago')
    expect(timeAgo(ago(2 * 86_400_000), NOW)).toBe('2 d ago')
    expect(timeAgo(new Date(NOW + 9e6).toISOString(), NOW)).toBe('just now')
  })
  it('returns null for missing or invalid times instead of inventing one', () => {
    expect(timeAgo(null, NOW)).toBeNull()
    expect(timeAgo(undefined, NOW)).toBeNull()
    expect(timeAgo('garbage', NOW)).toBeNull()
  })
})

describe('fmtCompactPkr', () => {
  it('compacts large values and keeps small ones exact', () => {
    expect(fmtCompactPkr('1234567')).toBe('1.2M')
    expect(fmtCompactPkr('340000')).toBe('340K')
    expect(fmtCompactPkr('950')).toBe('950')
    expect(fmtCompactPkr(0)).toBe('0')
  })
  it('returns null for missing, empty, negative or non-numeric values', () => {
    for (const bad of [null, undefined, '', '  ', '-1', 'abc', Number.NaN, Infinity]) expect(fmtCompactPkr(bad as never)).toBeNull()
  })
})

describe('sourceLabel', () => {
  it('names each provenance distinctly', () => {
    expect(sourceLabel('completed_trades')).toBe('RupChain trades')
    expect(sourceLabel('active_listings')).toBe('RupChain listings')
    expect(sourceLabel('live_market')).toBe('External market price')
    expect(sourceLabel('none')).toBe('No data yet')
  })
})

describe('activityParts', () => {
  it('shows total volume, trade count and last trade for a token', () => {
    expect(activityParts(row({ slug: 'a', totalVolumePkr: '1234567', totalTrades: 38 }), NOW)).toEqual(['Total vol PKR 1.2M', '38 trades', 'Last trade 1 h ago'])
    expect(activityParts(row({ slug: 'a', totalTrades: 1 }), NOW)).toContain('1 trade')
  })
  it('omits every missing field rather than fabricating it (USDT has no volume or count)', () => {
    expect(activityParts(row({ slug: 'usdt', kind: 'usdt', totalVolumePkr: null, totalTrades: null }), NOW)).toEqual(['Last trade 1 h ago'])
    expect(activityParts(row({ slug: 'a', totalVolumePkr: null, totalTrades: null, lastTradedAt: null }), NOW)).toEqual([])
    expect(activityParts(row({ slug: 'a', lastTradedAt: 'garbage' }), NOW).join()).not.toMatch(/Last trade/)
  })
  it('says so when a token has zero completed trades', () => {
    expect(activityParts(row({ slug: 'a', totalTrades: 0, totalVolumePkr: '0', lastTradedAt: null }), NOW)).toEqual(['No completed trades yet'])
  })
  it('words a gas row as a price update, never as a trade', () => {
    const parts = activityParts(row({ slug: 'trx', kind: 'gas', totalVolumePkr: null, totalTrades: null, lastTradedAt: ago(120_000), dataSource: 'live_market' }), NOW)
    expect(parts).toEqual(['Price updated 2 min ago'])
    expect(activityParts(row({ slug: 'trx', kind: 'gas', lastTradedAt: null }), NOW)).toEqual([])
  })
})
