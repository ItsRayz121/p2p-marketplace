/**
 * Trade age for the recent-activity tickers (CTM, USDT, Gas, Home): exact under 24 hours,
 * "Recently" up to 30 days, then '' so an old trade is never called recent.
 */
export function tradeTimeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000)
  if (Number.isNaN(mins)) return ''
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return hrs < 30 * 24 ? 'Recently' : ''
}
