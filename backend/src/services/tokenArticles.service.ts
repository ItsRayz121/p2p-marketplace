// Token articles: every listed token gets a blog article DRAFT, which an admin reviews and
// publishes. Two sources:
//  - content/tokenArticles: articles written for a specific token.
//  - buildStarterArticle: built from the token's own record when no written one exists yet,
//    so a token added today has a draft at once. It only states what the record says.
// The same sync loads content/guides: articles that answer common searches.

import type { BlogPost, CtmToken } from '@prisma/client'
import { db } from '../lib/prisma'
import { logger } from '../lib/logger'
import { withImageSlots } from '../lib/imageSlots'
import { TOKEN_ARTICLES, type TokenArticle } from '../content/tokenArticles'
import { GUIDES } from '../content/guides'
import { ARTICLE_EDITS } from '../content/articleEdits'
import { createPost, sanitizeHtml, updatePost } from './blog.service'
import { createAdminNotif } from './adminNotification.service'

const CATEGORY = 'CTM Token' // CATEGORY.CTM in frontend/src/lib/blogTaxonomy.ts

type TokenFacts = Pick<CtmToken,
  'slug' | 'symbol' | 'name' | 'description' | 'network' | 'contractAddress' | 'riskTier' | 'riskNotes'
  | 'officialWebsite' | 'officialTwitter' | 'officialTelegram' | 'whitePaperUrl' | 'bannerUrl'>

/** The label the blog editor's subcategory dropdown uses for this token. */
export function tokenLabel(t: { name: string; symbol: string }): string {
  return `${t.name} (${t.symbol})`
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function buildStarterArticle(t: TokenFacts): TokenArticle {
  const [name, sym] = [esc(t.name), esc(t.symbol)]
  const links = ([['Website', t.officialWebsite], ['X (Twitter)', t.officialTwitter], ['Telegram', t.officialTelegram], ['Whitepaper', t.whitePaperUrl]] as const)
    .filter((l): l is readonly [typeof l[0], string] => !!l[1] && /^https?:\/\//i.test(l[1]))
    .map(([label, url]) => `<li><a href="${esc(url)}">${label}</a></li>`).join('')
  const facts = [
    t.network ? `<li>Network: ${esc(t.network.trim())}</li>` : '',
    t.contractAddress ? `<li>Contract address: ${esc(t.contractAddress)}</li>` : '',
    `<li>Risk level on RupChain: ${t.riskTier}</li>`,
  ].join('')
  const bodyHtml = `
<p>${esc(t.description)}</p>
<h2>What is the ${sym} price today?</h2>
<p>[[price:${t.slug}]]</p>
<h2>How has the ${sym} price moved over time?</h2>
<p>[[chart:${t.slug}]]</p>
<h2>${name}: the basic facts</h2>
<ul>${facts}</ul>
${t.riskNotes ? `<p>${esc(t.riskNotes)}</p>` : ''}
${links ? `<h2>Official ${name} links</h2><p>Fake sites and groups copy real projects. Start from these links.</p><ul>${links}</ul>` : ''}
<h2>How to buy or sell ${sym} on RupChain</h2>
<ol>
<li>Open the <a href="https://rupchain.com/ctm/tokens/${t.slug}">${sym} page</a> and compare the open offers with the recent trades.</li>
<li>Check the trader's completed trades, rating and when they were last online.</li>
<li>Open a trade and pick a payment method the offer accepts. USDT works from any country; some offers also take PKR.</li>
<li>Pay or send the tokens exactly as the trade room shows, and keep the chat inside RupChain.</li>
<li>Check your own wallet or account before you confirm. A screenshot is not a payment.</li>
</ol>`.trim()
  return {
    tokenSlug: t.slug,
    slug: `${t.slug}-price-how-to-buy-sell`,
    title: `${t.name} (${t.symbol}): Price, and How to Buy or Sell It`,
    excerpt: `The ${t.symbol} price in USDT and local currencies, its price history, and how to trade it safely.`,
    metaTitle: `${t.symbol} Price Today and How to Buy or Sell ${t.name}`.slice(0, 200),
    metaDescription: `${t.name} (${t.symbol}) price in USDT, PKR, INR, BDT, NGN and IDR, the all-time chart, and how to buy or sell it safely.`.slice(0, 320),
    focusKeyword: `${t.symbol} price`,
    tags: [t.symbol, 'Community Tokens'],
    bodyHtml,
  }
}

async function createDraft(t: TokenFacts & { name: string }, a: TokenArticle, authorId?: string) {
  return createPost({
    title: a.title, slug: a.slug, excerpt: a.excerpt, bodyHtml: a.bodyHtml, status: 'draft',
    category: CATEGORY, subcategory: tokenLabel(t).slice(0, 60), tags: a.tags,
    metaTitle: a.metaTitle, metaDescription: a.metaDescription, focusKeyword: a.focusKeyword,
    coverImageUrl: t.bannerUrl ?? null, coverImageAlt: t.bannerUrl ? `${t.name} (${t.symbol})` : null,
  }, authorId)
}

const writtenFor = (slug: string) => TOKEN_ARTICLES.find((a) => a.tokenSlug === slug)

/** Existing posts about a token: matched by its editor subcategory or a prepared slug. */
function postsFor(t: TokenFacts) {
  const slugs = [`${t.slug}-price-how-to-buy-sell`]
  const written = writtenFor(t.slug)
  if (written) slugs.push(written.slug)
  return { OR: [{ subcategory: tokenLabel(t).slice(0, 60) }, { slug: { in: slugs } }] }
}

/** Fire-and-forget from token creation: a failure is logged, never surfaced. */
export async function draftArticleForNewToken(t: TokenFacts): Promise<void> {
  try {
    if (await db.blogPost.findFirst({ where: postsFor(t), select: { id: true } })) return
    const written = writtenFor(t.slug)
    const post = await createDraft(t, written ?? buildStarterArticle(t))
    await createAdminNotif({
      category: 'SYSTEM',
      title: `Article draft ready: ${t.symbol}`,
      body: written
        ? `The ${t.name} article is ready to review and publish.`
        : `A starter article for ${t.name} was created from the token's details. Add the full write-up, then publish.`,
      href: `/admin/blog/${post.id}`,
    })
  } catch (err) {
    logger.warn({ err, token: t.slug }, 'Could not create the article draft for a new token')
  }
}

type StoredText = Pick<BlogPost, 'bodyHtml' | 'title' | 'slug' | 'excerpt' | 'metaTitle' | 'metaDescription' | 'focusKeyword' | 'tags'>

/** Any edited field counts: replacing the draft would throw that work away. */
function isUntouchedStarter(post: StoredText, s: TokenArticle): boolean {
  return post.bodyHtml === sanitizeHtml(s.bodyHtml)
    && (['title', 'slug', 'excerpt', 'metaTitle', 'metaDescription', 'focusKeyword'] as const).every((k) => post[k] === s[k])
    && post.tags.join('|') === s.tags.join('|')
}

export interface TokenArticleSync { created: string[]; upgraded: string[]; unchanged: string[]; images: string[] }

/** Bring drafts made from an older version of our text up to date. See content/articleEdits.ts. */
export function withTextEdits(html: string, slug: string): string {
  return ARTICLE_EDITS.filter((e) => e.slug === slug).reduce((out, e) => {
    const [from, to] = [sanitizeHtml(e.from), sanitizeHtml(e.to)] // the stored article went through the same cleaning
    return out.includes(to) || !out.includes(from) ? out : out.replace(from, () => to)
  }, html)
}

/**
 * Add image placeholders to our articles that have no image yet, and text updates to drafts.
 * Readers never see a placeholder, so published posts get those too.
 */
async function refreshArticles(): Promise<string[]> {
  const articles = [...GUIDES, ...TOKEN_ARTICLES]
  const posts = await db.blogPost.findMany({
    where: { OR: [{ slug: { in: articles.map((a) => a.slug) } }, { title: { in: articles.map((a) => a.title) } }] },
    select: { id: true, slug: true, title: true, status: true, bodyHtml: true, coverImageUrl: true },
  })
  const done: string[] = []
  for (const p of posts) {
    const article = articles.find((a) => a.slug === p.slug || a.title === p.title)
    if (!article) continue
    const text = p.status === 'draft' ? withTextEdits(p.bodyHtml, article.slug) : p.bodyHtml
    const bodyHtml = withImageSlots(text, article.slug, !!p.coverImageUrl)
    if (bodyHtml === p.bodyHtml) continue
    await updatePost(p.id, { bodyHtml })
    done.push(p.title)
  }
  return done
}

/** Drafts for guides that are not in the blog yet. Matched by title too, in case an admin changed the slug. */
async function syncGuides(adminId?: string): Promise<string[]> {
  const existing = await db.blogPost.findMany({
    where: { OR: [{ slug: { in: GUIDES.map((g) => g.slug) } }, { title: { in: GUIDES.map((g) => g.title) } }] },
    select: { slug: true, title: true },
  })
  const missing = GUIDES.filter((g) => !existing.some((p) => p.slug === g.slug || p.title === g.title))
  for (const g of missing) await createPost({ ...g, status: 'draft' }, adminId)
  return missing.map((g) => g.title)
}

/**
 * Give every approved token an article draft, and load any new guide. A starter draft nobody has edited is replaced
 * once a written article exists; anything edited or published is left alone.
 */
export async function syncTokenArticles(adminId?: string): Promise<TokenArticleSync> {
  const tokens = await db.ctmToken.findMany({ where: { status: 'approved', isListingEnabled: true }, orderBy: { createdAt: 'asc' } })
  const out: TokenArticleSync = { created: [], upgraded: [], unchanged: [], images: [] }
  for (const t of tokens) {
    const existing = await db.blogPost.findMany({ where: postsFor(t) })
    const written = writtenFor(t.slug)
    if (existing.length === 0) {
      await createDraft(t, written ?? buildStarterArticle(t), adminId)
      out.created.push(t.symbol)
      continue
    }
    const only = existing.length === 1 ? existing[0]! : null
    const untouchedStarter = only?.status === 'draft' && isUntouchedStarter(only, buildStarterArticle(t))
    if (written && only && untouchedStarter) {
      const { tokenSlug: _omit, ...fields } = written
      await updatePost(only.id, fields)
      out.upgraded.push(t.symbol)
    } else {
      out.unchanged.push(t.symbol)
    }
  }
  out.created.push(...await syncGuides(adminId))
  out.images = await refreshArticles()
  return out
}
