// Server-side Markets fetches — used by app/markets/**/page.tsx (SSR + SEO
// metadata) and the sitemap. Plain fetch against the backend, no client-only
// imports (same reasoning as blogFetch.ts: this runs on the server, and
// api.ts pulls in a zustand auth store that must never touch SSR).
import { isBuilding, isMissing, publicRevalidate } from './publicCache'
import type { CtmPriceHistory, DisplayRates, MarketsOverview, MarketActivity, ReferenceItem } from './api'

function normaliseOrigin(raw: string): string {
  let v = raw.trim().replace(/\/$/, '')
  if (v && !/^https?:\/\//i.test(v)) v = `https://${v}`
  return v
}

// See blogFetch.ts: BACKEND_ORIGIN_URL lets SSR bypass Cloudflare bot
// protection in front of the public API host by hitting the raw origin.
const API = normaliseOrigin(process.env.BACKEND_ORIGIN_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001')

async function unwrap<T>(res: Response): Promise<T | null> {
  if (!res.ok) return null
  try {
    const body = (await res.json()) as { data?: T } | T
    if (body && typeof body === 'object' && 'data' in body && (body as { data?: T }).data !== undefined) {
      return (body as { data: T }).data
    }
    return body as T
  } catch {
    return null
  }
}

/** First paint and SEO only: the /markets list re-reads live prices from the browser every 45s. */
export async function fetchMarketsOverview(revalidate = publicRevalidate()): Promise<MarketsOverview | null> {
  const url = `${API}/api/v1/markets/overview`
  try {
    const res = await fetch(url, { next: { revalidate }, signal: AbortSignal.timeout(8_000) })
    if (!res.ok) console.error(`[marketsFetch] overview ${res.status} from ${url}`)
    return await unwrap<MarketsOverview>(res)
  } catch (err) {
    console.error(`[marketsFetch] overview threw for ${url}:`, err)
    return null
  }
}

export interface CtmTokenDetail {
  id: string
  slug: string
  name: string
  symbol: string
  logoUrl?: string | null
  bannerUrl?: string | null
  description: string
  riskTier: string
  riskNotes?: string | null
  riskLabels: string[]
  settlementType: string
  network?: string | null
  officialWebsite?: string | null
  officialTwitter?: string | null
  officialTelegram?: string | null
  totalTrades: number
  totalVolumePkr: string
  lastTradedAt?: string | null
  _count?: { listings: number; requests: number }
}

/**
 * null only when the backend says the token does not exist. Any other failure throws, so the cached page
 * keeps its last good copy instead of turning into a cached "not found".
 */
export async function fetchCtmTokenBySlug(slug: string): Promise<CtmTokenDetail | null> {
  const url = `${API}/api/v1/ctm/tokens/${encodeURIComponent(slug)}`
  const res = await fetch(url, { next: { revalidate: publicRevalidate() }, signal: AbortSignal.timeout(8_000) })
  if (isMissing(res.status)) return null
  if (!res.ok) throw new Error(`[marketsFetch] token ${res.status} from ${url}`)
  return await unwrap<CtmTokenDetail>(res)
}

/** Order-book snapshot + 24h high/low/volume + recent trades for one token's detail page. */
export async function fetchMarketActivity(slug: string): Promise<MarketActivity | null> {
  const url = `${API}/api/v1/markets/${encodeURIComponent(slug)}/activity`
  try {
    const res = await fetch(url, { next: { revalidate: publicRevalidate() }, signal: AbortSignal.timeout(8_000) })
    if (!res.ok) return null
    return await unwrap<MarketActivity>(res)
  } catch (err) {
    console.error(`[marketsFetch] activity threw for ${url}:`, err)
    return null
  }
}

/** Token slugs for the /markets/[slug] sitemap entries. Hourly, and throws on failure for the same reasons as fetchPublishedForSitemap. */
export async function fetchMarketSlugsForSitemap(): Promise<{ slug: string; lastModified: Date }[]> {
  const overview = await fetchMarketsOverview(isBuilding() ? 300 : 3600)
  if (!overview) {
    if (isBuilding()) return []
    throw new Error('markets overview unavailable')
  }
  const now = new Date()
  return overview.rows.map((r) => ({
    slug: r.slug,
    lastModified: r.lastTradedAt ? new Date(r.lastTradedAt) : now,
  }))
}

/** Global reference prices (7d). Never throws: a provider problem just means the card says "unavailable". */
export async function fetchReferencePrices(slugs: string[]): Promise<Record<string, ReferenceItem>> {
  if (slugs.length === 0) return {}
  try {
    const res = await fetch(`${API}/api/v1/markets/reference?slugs=${encodeURIComponent(slugs.join(','))}`, { next: { revalidate: 300 } })
    const data = await unwrap<{ items: ReferenceItem[] }>(res)
    return Object.fromEntries((data?.items ?? []).map((i) => [i.slug.toLowerCase(), i]))
  } catch {
    return {}
  }
}

// Reads for blog articles. Cached for 5 minutes and capped at 8s: an article must stay a
// cached page and must still render when the market data is slow or down.
async function articleRead<T>(path: string, revalidate = 300): Promise<T | null> {
  try {
    return await unwrap<T>(await fetch(`${API}/api/v1${path}`, { next: { revalidate }, signal: AbortSignal.timeout(8_000) }))
  } catch (err) {
    console.error(`[marketsFetch] ${path} threw:`, err)
    return null
  }
}

export const fetchOverviewForArticle = () => articleRead<MarketsOverview>('/markets/overview')
export const fetchTokenForArticle = (slug: string) => articleRead<CtmTokenDetail>(`/ctm/tokens/${encodeURIComponent(slug)}`)
export const fetchAllTimeHistory = (tokenId: string) => articleRead<CtmPriceHistory>(`/ctm/tokens/${encodeURIComponent(tokenId)}/price-history?range=all`)

/** USD → local currency rates for estimates. null = hide them. */
export async function fetchDisplayRates(): Promise<DisplayRates | null> {
  const data = await articleRead<DisplayRates>('/markets/fx', 3600)
  return data?.rates ? data : null
}
