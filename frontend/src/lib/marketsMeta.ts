// Pure helpers for the /markets list: filtering, sorting and the compact
// provenance / activity labels. No I/O and no clock reads (callers pass `now`),
// so every rule is unit-testable. Nothing here changes a price or volume; it only
// decides what existing fields to show, and omits (never invents) missing ones.
import type { MarketRow } from './api'

export type KindFilter = 'all' | 'tokens' | 'gas'
export type SortKey = 'default' | 'volume' | 'price' | 'change'
export type SortDir = 'desc' | 'asc'

/**
 * Which filter group a row belongs to, from the API's explicit `kind` field (no
 * symbol or name heuristics). USDT is a tradable token on the platform, so it is
 * grouped with Community Tokens; Gas rows are the Gas Fee native tokens.
 */
export function filterGroupOf(row: Pick<MarketRow, 'kind'>): 'tokens' | 'gas' {
  return row.kind === 'gas' ? 'gas' : 'tokens'
}

export function filterRows(rows: MarketRow[], filter: KindFilter, query: string): MarketRow[] {
  const q = query.trim().toLowerCase()
  return rows.filter((r) => {
    if (filter !== 'all' && filterGroupOf(r) !== filter) return false
    if (!q) return true
    return r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q)
  })
}

function finite(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

/** The comparable number a sort key reads from a row, or null when missing or invalid. */
export function sortValue(row: MarketRow, key: Exclude<SortKey, 'default'>): number | null {
  if (key === 'price') return finite(row.lastPricePkr)
  // Only RupChain's own 24h change is comparable; the global-reference fallback shown in some
  // cells uses a different method and is deliberately not sorted on.
  if (key === 'change') return finite(row.changePercent24h)
  // totalVolumePkr is a cumulative decimal string; never negative, null for USDT and gas rows.
  if (row.totalVolumePkr === null || row.totalVolumePkr === undefined || row.totalVolumePkr.trim() === '') return null
  const v = finite(Number(row.totalVolumePkr))
  return v !== null && v >= 0 ? v : null
}

/**
 * Stable sort. 'default' returns the server order untouched. Rows with a missing or
 * invalid value always go last, in either direction, and ties keep their server order.
 */
export function sortRows(rows: MarketRow[], key: SortKey, dir: SortDir): MarketRow[] {
  if (key === 'default') return rows
  const sign = dir === 'desc' ? -1 : 1
  return rows
    .map((row, i) => ({ row, i, v: sortValue(row, key) }))
    .sort((a, b) => {
      if (a.v === null && b.v === null) return a.i - b.i
      if (a.v === null) return 1
      if (b.v === null) return -1
      return a.v === b.v ? a.i - b.i : sign * (a.v - b.v)
    })
    .map((x) => x.row)
}

/** "just now", "5 min ago", "3 h ago", "2 d ago"; null for a missing or unparseable time. Future clamps to "just now". */
export function timeAgo(iso: string | null | undefined, now: number): string | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  const mins = Math.floor(Math.max(0, now - t) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} h ago`
  return `${Math.floor(hours / 24)} d ago`
}

/** Compact PKR amount ("1.2M", "340K", "950"); null when the value is missing or not a finite non-negative number. */
export function fmtCompactPkr(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) return null
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: n >= 1000 ? 1 : 0 }).format(n)
}

/** Where a row's PRICE comes from. Distinct from the trend sparkline's own label. */
export function sourceLabel(src: MarketRow['dataSource']): string {
  switch (src) {
    case 'completed_trades': return 'RupChain trades'
    case 'active_listings': return 'RupChain listings'
    case 'live_market': return 'External market price'
    default: return 'No data yet'
  }
}

/**
 * The one compact activity line. Every part is omitted when its field is missing or invalid,
 * so nothing is fabricated. For Gas rows `lastTradedAt` is the price's update time (there are no
 * trades), so it is worded as a price update, never as a trade.
 * Volume and trade counts are cumulative all-time totals, labelled "Total".
 */
export function activityParts(row: MarketRow, now: number): string[] {
  const ago = timeAgo(row.lastTradedAt, now)
  if (row.kind === 'gas') return ago ? [`Price updated ${ago}`] : []
  const parts: string[] = []
  const vol = fmtCompactPkr(row.totalVolumePkr)
  const trades = typeof row.totalTrades === 'number' && Number.isInteger(row.totalTrades) && row.totalTrades >= 0 ? row.totalTrades : null
  if (trades === 0) return ['No completed trades yet']
  if (vol !== null) parts.push(`Total vol PKR ${vol}`)
  if (trades !== null) parts.push(`${trades.toLocaleString('en-US')} ${trades === 1 ? 'trade' : 'trades'}`)
  if (ago) parts.push(`Last trade ${ago}`)
  return parts
}
