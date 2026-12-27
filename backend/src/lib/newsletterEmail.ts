/** Domains reserved for documentation and testing (RFC 2606 / 6761). Nobody receives mail there. */
const RESERVED = /(^|\.)(example\.(com|org|net)|test|example|invalid|localhost|local)$/
const SHAPE = /^[a-z0-9_][a-z0-9._%+'-]*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/

/**
 * True for an address a person could really own. Security scanners fill the public signup box with
 * SQL snippets ("a'or'1'='1@a.com") and test domains; those must not end up in the mailing list.
 */
export function isPlausibleEmail(raw: string): boolean {
  const email = raw.trim().toLowerCase()
  if (email.length > 200 || !SHAPE.test(email)) return false
  const [local = '', domain = ''] = email.split('@')
  if (local.length > 64 || local.includes('..') || local.endsWith('.')) return false
  if ((local.match(/'/g) ?? []).length > 1) return false // o'brien is a name, 'or'1' is not
  if (/(^|[^a-z])(sqli|xss)([^a-z]|$)/.test(local)) return false
  return !RESERVED.test(domain)
}
