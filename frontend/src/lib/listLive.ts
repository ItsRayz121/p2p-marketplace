/**
 * Pure helpers for "live" list discipline (marketplace listings).
 *
 * The listings API has no snapshot timestamp, so freshness here means "when this
 * page last got a successful response", which is labelled "checked", never "updated".
 * Nothing is ever called live just because it loaded.
 */

/** Three missed 30s polls. After this the list is flagged as possibly out of date. */
export const LIST_STALE_AFTER_MS = 90_000

export type ListLiveState = 'ok' | 'stale' | 'failed' | 'offline'

export interface ListLive {
  state: ListLiveState
  /** "just now", "2 min ago"... or null when there has been no successful check yet. */
  ago: string | null
}

function agoLabel(ms: number): string {
  const mins = Math.floor(Math.max(0, ms) / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const h = Math.floor(mins / 60)
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`
}

/** offline beats failed beats stale. A list that never loaded successfully is never "ok". */
export function listLive(input: { lastOkAt: number | null; now: number; failed: boolean; offline: boolean }): ListLive {
  const { lastOkAt, now, failed, offline } = input
  const ago = lastOkAt === null ? null : agoLabel(now - lastOkAt)
  if (offline) return { state: 'offline', ago }
  if (failed) return { state: 'failed', ago }
  if (lastOkAt === null) return { state: 'stale', ago: null }
  return { state: now - lastOkAt >= LIST_STALE_AFTER_MS ? 'stale' : 'ok', ago }
}

interface AdLike { id: string; price: string; availableAmount: string }

const sameNumber = (a: string, b: string) => {
  const x = Number(a), y = Number(b)
  return Number.isFinite(x) && Number.isFinite(y) ? x === y : a === b
}

/**
 * Ids of rows that were already on screen and whose price or available amount really
 * changed. Brand-new rows are not flagged, so a refresh does not flash the whole list.
 */
export function changedAdIds(prev: readonly AdLike[], next: readonly AdLike[]): Set<string> {
  const before = new Map(prev.map((a) => [a.id, a]))
  const out = new Set<string>()
  for (const a of next) {
    const p = before.get(a.id)
    if (p && (!sameNumber(p.price, a.price) || !sameNumber(p.availableAmount, a.availableAmount))) out.add(a.id)
  }
  return out
}

/**
 * A poll only refetches page 1. If the user has loaded more pages, keep those extra
 * rows (minus any now present in the fresh page) instead of collapsing the list.
 */
export function mergePolledPage<T extends { id: string }>(prev: readonly T[], fresh: readonly T[], pageSize: number): T[] {
  if (prev.length <= pageSize) return [...fresh]
  const seen = new Set(fresh.map((a) => a.id))
  return [...fresh, ...prev.slice(pageSize).filter((a) => !seen.has(a.id))]
}
