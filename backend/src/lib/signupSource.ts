/**
 * Where a new user first came from. The browser names the source (frontend/src/lib/signupSource.ts);
 * here we only check its shape, because anyone can send anything.
 */
export const DIRECT_SOURCE = 'direct'

/** A safe source name, or "direct" when there is none. Never throws: a bad value must not block a signup. */
export function cleanSignupSource(raw: unknown): string {
  if (typeof raw !== 'string') return DIRECT_SOURCE
  const s = raw.trim().toLowerCase()
  return /^[a-z0-9][a-z0-9._-]{0,59}$/.test(s) ? s : DIRECT_SOURCE
}

export interface SourceGroup { source: string | null; count: number }
export interface SourceSummary {
  total: number
  /** Signups whose source is known. Shares are worked out from this. */
  known: number
  sources: Array<{ source: string; count: number }>
  /** Signups in sources past the list limit. */
  rest: number
  direct: number
  /** Accounts from before sources were recorded. */
  notRecorded: number
}

/**
 * `all` counts every signup by source; `invited` counts only those a friend invited. An invited user whose app is
 * unknown counts as "friend" instead of direct / not recorded.
 */
export function summarizeSources(all: SourceGroup[], invited: SourceGroup[], limit = 50): SourceSummary {
  const sum = (rows: SourceGroup[], source: string | null) => rows.filter((r) => r.source === source).reduce((n, r) => n + r.count, 0)
  const invitedDirect = sum(invited, DIRECT_SOURCE)
  const invitedUnrecorded = sum(invited, null)

  const counts = new Map<string, number>()
  for (const { source, count } of all) {
    if (source && source !== DIRECT_SOURCE) counts.set(source, (counts.get(source) ?? 0) + count)
  }
  const friend = invitedDirect + invitedUnrecorded
  if (friend > 0) counts.set('friend', (counts.get('friend') ?? 0) + friend)

  const sorted = [...counts].map(([source, count]) => ({ source, count })).sort((a, b) => b.count - a.count || a.source.localeCompare(b.source))
  return {
    total: all.reduce((n, r) => n + r.count, 0),
    known: sorted.reduce((n, r) => n + r.count, 0),
    sources: sorted.slice(0, limit),
    rest: sorted.slice(limit).reduce((n, r) => n + r.count, 0),
    direct: sum(all, DIRECT_SOURCE) - invitedDirect,
    notRecorded: sum(all, null) - invitedUnrecorded,
  }
}
