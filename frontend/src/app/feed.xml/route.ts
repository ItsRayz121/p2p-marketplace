import { fetchPublishedForSitemap } from '@/lib/blogFetch'
import { rssFeed } from '@/lib/blogFeeds'

export const revalidate = 3600

export async function GET() {
  return new Response(rssFeed(await fetchPublishedForSitemap()), { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } })
}
