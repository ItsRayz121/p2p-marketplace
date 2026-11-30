/**
 * Returns `raw` only if it is a path on the frontend, else undefined. Used for the
 * Google OAuth `next` destination. `startsWith('/') && !startsWith('//')` let
 * `/\evil.com` and `/<tab>/evil.com` through, which browsers resolve to evil.com.
 * Mirrors frontend/src/lib/safeRedirect.ts.
 */
export function safeNextPath(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return undefined
  if (!/^\/(?!\/)/.test(raw)) return undefined
  try {
    const base = 'https://rupchain.invalid'
    const u = new URL(raw, base)
    if (u.origin !== base) return undefined
    return u.pathname + u.search + u.hash
  } catch {
    return undefined
  }
}
