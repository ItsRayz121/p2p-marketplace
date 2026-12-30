/**
 * Pure helpers for "live" list discipline (marketplace listings).
 *
 * The listings API has no snapshot timestamp, so freshness here means "when this
 * page last got a successful response", which is labelled "checked", never "updated".
 * Nothing is ever called live just because it loaded.
 */

/** Failed refreshes in a row before the viewer is told. One dropped request is normal on mobile data. */
export const FAILURES_BEFORE_NOTICE = 3
/** Failures closer together than this count once: a phone waking up fires several refreshes at the same moment. */
const SAME_FAILURE_MS = 20_000

export interface RefreshFailures { count: number; at: number }
export const NO_FAILURES: RefreshFailures = { count: 0, at: 0 }

export function addFailure(prev: RefreshFailures, now: number): RefreshFailures {
  return prev.count > 0 && now - prev.at < SAME_FAILURE_MS ? prev : { count: prev.count + 1, at: now }
}

export type ListLiveState = 'ok' | 'failed' | 'offline'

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

/** Only a real problem is worth a notice: the list's age alone, or a first refresh still running, is not. */
export function listLive(input: { lastOkAt: number | null; now: number; failures: number; offline: boolean }): ListLive {
  const { lastOkAt, now, failures, offline } = input
  const ago = lastOkAt === null ? null : agoLabel(now - lastOkAt)
  if (offline) return { state: 'offline', ago }
  return { state: failures >= FAILURES_BEFORE_NOTICE ? 'failed' : 'ok', ago }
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
