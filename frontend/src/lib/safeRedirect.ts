/**
 * Returns `raw` only if it is a path on this site, else null. Used for every
 * post-sign-in destination (?next=, ?redirect=, the 2FA hand-off, Google OAuth).
 *
 * `startsWith('/') && !startsWith('//')` was not enough: browsers drop tab and
 * newline characters and treat `\` as `/` while parsing a URL, so `/\evil.com`,
 * `/<tab>/evil.com` and `/<newline>/evil.com` all resolve to https://evil.com.
 * A phishing link could send someone through a real sign-in and on to a fake
 * page. Mirrors backend/src/lib/safeRedirect.ts.
 */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw) return null
  // Backslashes and control characters (tab, newline, ...) have no place in our paths.
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return null
  if (!/^\/(?!\/)/.test(raw)) return null
  try {
    const base = 'https://rupchain.invalid'
    const u = new URL(raw, base)
    if (u.origin !== base) return null
    return u.pathname + u.search + u.hash
  } catch {
    return null
  }
}
