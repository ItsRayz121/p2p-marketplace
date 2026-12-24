// Read-only Google Search Console numbers for rupchain.com: the searches that really showed
// or opened our pages. Free API. Needs a Google service account whose email has been added
// as a user of the property; without GSC_SERVICE_ACCOUNT this reports "not connected".

import { createSign } from 'node:crypto'
import { env } from './env'

export interface SiteQuery { query: string; clicks: number; impressions: number; position: number }
export type SiteSearches =
  | { status: 'not_connected' }
  | { status: 'error'; message: string }
  | { status: 'ok'; queries: SiteQuery[] }

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const PROPERTY = 'sc-domain:rupchain.com'
const DAY = 86_400_000
const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url')

async function accessToken(account: { client_email: string; private_key: string }): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const unsigned = `${b64(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64(JSON.stringify({
    iss: account.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud: TOKEN_URL, iat: now, exp: now + 600,
  }))}`
  const assertion = `${unsigned}.${b64(createSign('RSA-SHA256').update(unsigned).sign(account.private_key))}`
  const res = await fetch(TOKEN_URL, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  })
  if (!res.ok) throw new Error(`Google refused the service account (${res.status})`)
  return (await res.json() as { access_token: string }).access_token
}

export async function getSiteSearches(now = Date.now()): Promise<SiteSearches> {
  if (!env.GSC_SERVICE_ACCOUNT) return { status: 'not_connected' }
  try {
    const account = JSON.parse(env.GSC_SERVICE_ACCOUNT) as { client_email: string; private_key: string }
    const token = await accessToken(account)
    const day = (t: number) => new Date(t).toISOString().slice(0, 10)
    const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(PROPERTY)}/searchAnalytics/query`, {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ startDate: day(now - 28 * DAY), endDate: day(now), dimensions: ['query'], rowLimit: 100 }),
    })
    if (res.status === 403) return { status: 'error', message: `Search Console refused access. Add ${account.client_email} as a user of rupchain.com and turn on the Search Console API.` }
    if (!res.ok) throw new Error(`Search Console answered ${res.status}`)
    const rows = (await res.json() as { rows?: { keys: string[]; clicks: number; impressions: number; position: number }[] }).rows ?? []
    return { status: 'ok', queries: rows.map((r) => ({ query: r.keys[0] ?? '', clicks: r.clicks, impressions: r.impressions, position: Math.round(r.position * 10) / 10 })) }
  } catch (err) {
    // JSON.parse errors can quote the key, so never pass their text on.
    return { status: 'error', message: err instanceof SyntaxError ? 'GSC_SERVICE_ACCOUNT is not valid JSON.' : err instanceof Error && /^(Google|Search Console)/.test(err.message) ? err.message : 'Search Console could not be read.' }
  }
}
