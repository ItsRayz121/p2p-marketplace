/** A market-rate snapshot older than this is shown as possibly out of date. */
export const RATE_STALE_AFTER_MS = 5 * 60_000

export interface RateFreshness {
  /** Short human label, e.g. "just now", "3 min ago". */
  ago: string
  /** True once the snapshot is old enough that the user should refresh before relying on it. */
  stale: boolean
}

/**
 * Describes how old a server-generated rate snapshot is. Returns null when the
 * timestamp is missing or unparseable, so callers never invent a "fresh" claim.
 * Future timestamps (clock skew) clamp to "just now" rather than going negative.
 */
export function rateFreshness(updatedAt: string | null | undefined, now: number = Date.now()): RateFreshness | null {
  if (!updatedAt) return null
  const t = Date.parse(updatedAt)
  if (Number.isNaN(t)) return null
  const ageMs = Math.max(0, now - t)
  const mins = Math.floor(ageMs / 60_000)
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ago`
  return { ago, stale: ageMs >= RATE_STALE_AFTER_MS }
}
