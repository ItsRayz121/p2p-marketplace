import { describe, it, expect, vi, beforeEach } from 'vitest'

const h = vi.hoisted(() => ({ findMany: vi.fn(), findFirst: vi.fn(), tokens: vi.fn(), create: vi.fn(), update: vi.fn(), notif: vi.fn() }))
vi.mock('../../lib/prisma', () => ({
  db: { blogPost: { findMany: h.findMany, findFirst: h.findFirst, findUnique: vi.fn(async (a: { where: { id?: string } }) => (a.where.id ? { id: a.where.id, title: 't', publishedAt: null } : null)), create: h.create, update: h.update }, ctmToken: { findMany: h.tokens } },
}))
vi.mock('../../lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }))
vi.mock('../adminNotification.service', () => ({ createAdminNotif: h.notif }))

import { TOKEN_ARTICLES } from '../../content/tokenArticles'
import { GUIDES } from '../../content/guides'
import { sanitizeHtml } from '../blog.service'
import { buildStarterArticle, draftArticleForNewToken, syncTokenArticles, tokenLabel } from '../tokenArticles.service'

const token = (over: Record<string, unknown> = {}) => ({
  slug: 'new-coin', symbol: 'NEW', name: 'New Coin', description: 'A <b>coin</b>', network: 'BSC', contractAddress: null, riskTier: 'high', riskNotes: null,
  officialWebsite: 'https://new.example', officialTwitter: 'javascript:alert(1)', officialTelegram: null, whitePaperUrl: null, bannerUrl: null, ...over,
}) as unknown as Parameters<typeof buildStarterArticle>[0]

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset()
  h.findMany.mockResolvedValue([]); h.findFirst.mockResolvedValue(null)
  h.create.mockImplementation(async (a: { data: object }) => ({ id: 'p1', ...a.data })); h.update.mockResolvedValue({})
})

describe('written articles', () => {
  it.each(TOKEN_ARTICLES.map((a) => [a.tokenSlug, a] as const))('%s fits the blog limits and keeps its live blocks', (slug, a) => {
    expect(a.title.length).toBeLessThanOrEqual(65)
    expect(a.metaTitle.length).toBeLessThanOrEqual(60)
    expect(a.metaDescription.length).toBeLessThanOrEqual(160)
    expect(a.excerpt.length).toBeLessThanOrEqual(500)
    expect(a.focusKeyword.length).toBeLessThanOrEqual(80)
    const clean = sanitizeHtml(a.bodyHtml)
    expect(clean).toContain(`<p>[[price:${slug}]]</p>`)
    expect(clean).toContain(`<p>[[chart:${slug}]]</p>`)
    expect(a.bodyHtml).not.toMatch(/[\u2013\u2014]/)
  })
  it('has one article per token and unique slugs', () => {
    expect(new Set(TOKEN_ARTICLES.map((a) => a.tokenSlug)).size).toBe(TOKEN_ARTICLES.length)
    expect(new Set(TOKEN_ARTICLES.map((a) => a.slug)).size).toBe(TOKEN_ARTICLES.length)
  })
})

describe('guides', () => {
  it.each(GUIDES.map((g) => [g.slug, g] as const))('%s fits the blog limits and survives the sanitiser', (_slug, g) => {
    expect(g.title.length).toBeLessThanOrEqual(65)
    expect(g.metaTitle.length).toBeLessThanOrEqual(60)
    expect(g.metaDescription.length).toBeLessThanOrEqual(160)
    expect(g.bodyHtml).not.toMatch(/[\u2013\u2014]/)
    expect(g.bodyHtml).toMatch(/<h2>Frequently asked questions<\/h2>\s*<h3>/)
    // Every tag we wrote is still there after cleaning (links only gain a rel).
    expect(sanitizeHtml(g.bodyHtml).replace(/ rel="[^"]*"/g, '')).toBe(g.bodyHtml)
  })
  it('only links to articles that exist', () => {
    const slugs = new Set([...GUIDES, ...TOKEN_ARTICLES].map((g) => g.slug))
    expect(slugs.size).toBe(GUIDES.length + TOKEN_ARTICLES.length)
    for (const g of GUIDES) for (const m of g.bodyHtml.matchAll(/rupchain\.com\/blog\/([a-z0-9-]+)/g)) expect(slugs).toContain(m[1])
  })
})

describe('starter article', () => {
  it('escapes token fields and drops unsafe links', () => {
    const html = buildStarterArticle(token()).bodyHtml
    expect(html).toContain('A &lt;b&gt;coin&lt;/b&gt;')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('https://new.example')
  })
})

describe('drafting', () => {
  it('creates a draft, never a published post, and tells admins', async () => {
    await draftArticleForNewToken(token())
    expect(h.create.mock.calls[0]![0].data).toMatchObject({ status: 'draft', publishedAt: null, subcategory: 'New Coin (NEW)' })
    expect(h.notif).toHaveBeenCalledOnce()
  })
  it('does nothing when the token already has a post', async () => {
    h.findFirst.mockResolvedValue({ id: 'x' })
    await draftArticleForNewToken(token())
    expect(h.create).not.toHaveBeenCalled()
  })
  it('never throws into token creation', async () => {
    h.findFirst.mockRejectedValue(new Error('db down'))
    await expect(draftArticleForNewToken(token())).resolves.toBeUndefined()
  })
})

describe('syncTokenArticles', () => {
  const sda = token({ slug: 'sidra-chain', symbol: 'SDA', name: 'Sidra Chain' })
  const starter = () => sanitizeHtml(buildStarterArticle(sda).bodyHtml)
  it('uses the written article for a token without a post', async () => {
    h.tokens.mockResolvedValue([sda])
    expect(await syncTokenArticles('a')).toEqual({ created: ['SDA', ...GUIDES.map((g) => g.title)], upgraded: [], unchanged: [], images: [] })
    expect(h.create.mock.calls[0]![0].data).toMatchObject({ slug: 'sidra-chain-sda-price-buy-sell', status: 'draft' })
  })
  it('replaces only an untouched starter draft', async () => {
    h.tokens.mockResolvedValue([sda])
    h.findMany.mockResolvedValue([{ ...buildStarterArticle(sda), id: 'p', status: 'draft', bodyHtml: starter() }])
    expect((await syncTokenArticles()).upgraded).toEqual(['SDA'])
    expect(h.update.mock.calls[0]![0].data.status).toBeUndefined()
  })
  it('keeps a starter draft whose title an admin rewrote', async () => {
    h.tokens.mockResolvedValue([sda])
    h.findMany.mockResolvedValue([{ ...buildStarterArticle(sda), id: 'p', status: 'draft', bodyHtml: starter(), title: 'My title' }])
    expect((await syncTokenArticles()).unchanged).toEqual(['SDA'])
    expect(h.update).not.toHaveBeenCalled()
  })
  it.each([['published', () => starter()], ['draft', () => '<p>my edits</p>']])('leaves a %s post alone', async (status, body) => {
    h.tokens.mockResolvedValue([sda])
    h.findMany.mockResolvedValue([{ id: 'p', status, bodyHtml: body() }])
    expect((await syncTokenArticles()).unchanged).toEqual(['SDA'])
    expect(h.update).not.toHaveBeenCalled()
    expect(h.create.mock.calls.map((c) => c[0].data.slug)).toEqual(GUIDES.map((g) => g.slug)) // guides only
  })
  it('loads guides as drafts and skips one already in the blog, even with a new slug', async () => {
    h.tokens.mockResolvedValue([])
    h.findMany.mockResolvedValue([{ id: 'g0', slug: 'renamed', title: GUIDES[0]!.title, bodyHtml: GUIDES[0]!.bodyHtml }, { id: 'g1', slug: GUIDES[1]!.slug, title: 'New title', bodyHtml: '<img src="https://x.example/a.png">' }])
    const r = await syncTokenArticles()
    expect(r.created).toEqual(GUIDES.slice(2).map((g) => g.title))
    // Image prompts go to a renamed post too, but not to one that already has images. Only the body changes.
    expect(r.images).toEqual([GUIDES[0]!.title])
    expect(Object.keys(h.update.mock.calls[0]![0].data).sort()).toEqual(['bodyHtml', 'publishedAt', 'readingMinutes'].filter((k) => k in h.update.mock.calls[0]![0].data))
    expect(h.create.mock.calls.every((c) => c[0].data.status === 'draft')).toBe(true)
  })
})

it('labels a token the way the blog editor does', () => expect(tokenLabel({ name: 'A', symbol: 'B' })).toBe('A (B)'))
