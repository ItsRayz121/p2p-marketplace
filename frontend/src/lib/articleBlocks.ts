// Live blocks inside blog articles. An article holds a plain paragraph such as
// [[price:sidra-chain]] or [[chart:sidra-chain]]; the public page swaps it for the live
// component. Plain text on purpose: it survives the rich-text editor and the server sanitiser.

import type { BlogPost, MarketRow } from './api'
import { CATEGORY } from './blogTaxonomy'

export type ArticleSegment =
  | { type: 'html'; html: string }
  | { type: 'price' | 'chart'; slug: string }

const BLOCK = /<p\b[^>]*>\s*\[\[(price|chart):([a-z0-9-]+)\]\]\s*<\/p>/gi

export function splitArticle(html: string): ArticleSegment[] {
  const out: ArticleSegment[] = []
  let last = 0
  const push = (chunk: string) => { if (chunk.trim()) out.push({ type: 'html', html: chunk }) }
  for (const m of html.matchAll(BLOCK)) {
    push(html.slice(last, m.index))
    out.push({ type: m[1]!.toLowerCase() as 'price' | 'chart', slug: m[2]!.toLowerCase() })
    last = m.index + m[0].length
  }
  push(html.slice(last))
  return out
}

export const hasLiveBlocks = (html: string) => html.search(BLOCK) !== -1

/** The community token an article is about, from the subcategory the editor saved ("Name (SYM)"). */
export function tokenRowFor(post: Pick<BlogPost, 'category' | 'subcategory'>, rows: MarketRow[]): MarketRow | null {
  if (post.category !== CATEGORY.CTM || !post.subcategory) return null
  return rows.find((r) => r.kind === 'ctm' && `${r.name} (${r.symbol})` === post.subcategory) ?? null
}

/** Older token articles have no blocks: put the live price and chart right after the intro. */
export function withDefaultBlocks(html: string, slug: string): string {
  const at = html.search(/<h2\b/i)
  const blocks = `<p>[[price:${slug}]]</p><p>[[chart:${slug}]]</p>`
  return at === -1 ? html + blocks : html.slice(0, at) + blocks + html.slice(at)
}

const text = (h: string) => h.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

/** Question/answer pairs under a "Frequently asked questions" or "FAQ" h2, for structured data. */
export function extractFaq(html: string): { q: string; a: string }[] {
  const start = html.search(/<h2\b[^>]*>(?:(?!<\/h2>)[\s\S])*?(frequently asked|\bfaqs?\b)[\s\S]*?<\/h2>/i)
  if (start === -1) return []
  const rest = html.slice(start).replace(/^<h2\b[\s\S]*?<\/h2>/i, '')
  const end = rest.search(/<h2\b/i)
  const section = end === -1 ? rest : rest.slice(0, end)
  return [...section.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>([\s\S]*?)(?=<h3\b|$)/gi)]
    .map((m) => ({ q: text(m[1]!), a: text(m[2]!) }))
    .filter((x) => x.q && x.a)
}
