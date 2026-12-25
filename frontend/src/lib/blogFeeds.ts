import type { BlogPostSummary } from './api'

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rupchain.com'

type FeedPost = Pick<BlogPostSummary, 'slug' | 'title' | 'excerpt' | 'publishedAt' | 'category'>

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()
const xml = (s: string) =>
  oneLine(s).replace(/[\u0000-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The "Articles" part of llms.txt. Empty when nothing is published or the API is down. */
export function llmsArticles(posts: FeedPost[]): string {
  if (posts.length === 0) return ''
  const lines = posts.map((p) => `- [${oneLine(p.title).replace(/[[\]]/g, '')}](${BASE_URL}/blog/${p.slug})${p.excerpt ? `: ${oneLine(p.excerpt)}` : ''}`)
  return `## Articles\n\n${lines.join('\n')}\n\n`
}

export function rssFeed(posts: FeedPost[]): string {
  const items = posts.map((p) => {
    const url = `${BASE_URL}/blog/${p.slug}`
    return `<item><title>${xml(p.title)}</title><link>${url}</link><guid>${url}</guid>`
      + (p.excerpt ? `<description>${xml(p.excerpt)}</description>` : '')
      + (p.category ? `<category>${xml(p.category)}</category>` : '')
      + (p.publishedAt ? `<pubDate>${new Date(p.publishedAt).toUTCString()}</pubDate>` : '')
      + '</item>'
  })
  return '<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>'
    + `<title>RupChain blog</title><link>${BASE_URL}/blog</link>`
    + '<description>Guides on buying and selling USDT, community tokens, gas fees and staying safe in P2P trading.</description><language>en</language>'
    + `<atom:link href="${BASE_URL}/feed.xml" rel="self" type="application/rss+xml"/>`
    + `${items.join('')}</channel></rss>\n`
}
