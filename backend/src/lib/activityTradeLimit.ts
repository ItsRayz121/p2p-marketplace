/** Most trades one listing's activity feed will ever return. */
export const MAX_ACTIVITY_TRADES = 100
// Clients that don't ask for a page size (older tabs still open) keep the size they always got.
const DEFAULT_ACTIVITY_TRADES = 30

/** Parse `?tradeLimit=` for the listing activity endpoints. */
export function parseTradeLimit(raw: unknown): number {
  const n = typeof raw === 'string' ? parseInt(raw, 10) : NaN
  if (!Number.isFinite(n) || n < 1) return DEFAULT_ACTIVITY_TRADES
  return Math.min(n, MAX_ACTIVITY_TRADES)
}

/** Rows were fetched with `take: limit + 1`; the extra row only says that more exist. */
export function pageTrades<T>(rows: T[], limit: number): { rows: T[]; hasMore: boolean } {
  return { rows: rows.slice(0, limit), hasMore: rows.length > limit && limit < MAX_ACTIVITY_TRADES }
}
