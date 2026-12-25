// Server-side blog fetches for the public /blog pages + sitemap. Plain fetch
// against the backend (no client-only imports).
import type { BlogPost, BlogPostSummary } from './api'

// Server-side origin selection lives in one place — see lib/serverApiOrigin.
// The homepage SSR reads the same constant, so the two can never drift.
import { isBuilding, isMissing, publicRevalidate } from './publicCache'
import { SERVER_API_ORIGIN, USING_ORIGIN_OVERRIDE } from './serverApiOrigin'

const API = SERVER_API_ORIGIN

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

export interface BlogList {
  posts: BlogPostSummary[]
  total: number
  page: number
  pageSize: number
}

// Both reads below are cached on the same clock as their pages and capped by an 8s deadline: ISR regeneration
// runs in the background while visitors still get the previous page, so a slow or waking backend must never be
// able to hold that regeneration open. A post that is opened before it is published can stay "not found" for
// those few minutes.
// A function, not a constant: a timeout signal starts counting when it is created, so a shared
// one aborts every read made more than 8s after the server started (published posts became 404s).
const readOpts = () => ({ next: { revalidate: publicRevalidate() }, signal: AbortSignal.timeout(8_000) })

export async function fetchBlogList(params: { page?: number; category?: string; tag?: string; q?: string } = {}): Promise<BlogList> {
  const qs = new URLSearchParams()
  if (params.page) qs.set('page', String(params.page))
  if (params.category) qs.set('category', params.category)
  if (params.tag) qs.set('tag', params.tag)
  if (params.q) qs.set('q', params.q)
  const url = `${API}/api/v1/blog?${qs.toString()}`
  try {
    const res = await fetch(url, readOpts())
    if (!res.ok) console.error(`[blogFetch] list ${res.status} from ${url} (originOverride=${USING_ORIGIN_OVERRIDE})`)
    return (await unwrap<BlogList>(res)) ?? { posts: [], total: 0, page: 1, pageSize: 12 }
  } catch (err) {
    console.error(`[blogFetch] list threw for ${url} (originOverride=${USING_ORIGIN_OVERRIDE}):`, err)
    return { posts: [], total: 0, page: 1, pageSize: 12 }
  }
}

/** null only when the post does not exist. Other failures throw, so a cached article stays up through a backend outage. */
export async function fetchBlogPost(slug: string): Promise<BlogPost | null> {
  const url = `${API}/api/v1/blog/post/${encodeURIComponent(slug)}`
  const res = await fetch(url, readOpts())
  if (isMissing(res.status)) return null
  if (!res.ok) throw new Error(`[blogFetch] post ${res.status} from ${url} (originOverride=${USING_ORIGIN_OVERRIDE})`)
  return await unwrap<BlogPost>(res)
}

/**
 * Recent published posts for the sitemap, llms.txt and the RSS feed. Hourly: crawlers read these all day.
 *
 * Throws when the backend fails, so Next.js keeps serving the last good copy instead of caching a list
 * without articles. A build has no last copy, so it starts empty and looks again after 5 minutes.
 */
export async function fetchPublishedForSitemap(): Promise<BlogPostSummary[]> {
  const building = isBuilding()
  try {
    const res = await fetch(`${API}/api/v1/blog?pageSize=50`, { next: { revalidate: building ? 300 : 3600 }, signal: AbortSignal.timeout(8_000) })
    const data = await unwrap<BlogList>(res)
    if (!data) throw new Error(`blog list ${res.status}`)
    return data.posts
  } catch (err) {
    if (building) return []
    throw err
  }
}
