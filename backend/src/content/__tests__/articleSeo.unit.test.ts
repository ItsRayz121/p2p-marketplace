import { describe, expect, it, vi } from 'vitest'

vi.mock('../../lib/prisma', () => ({ db: {} }))
vi.mock('../../lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('../../services/adminNotification.service', () => ({ createAdminNotif: vi.fn() }))

import { ARTICLE_EDITS } from '../articleEdits'
import { GUIDES } from '../guides'
import { TOKEN_ARTICLES } from '../tokenArticles'
import { sanitizeHtml } from '../../services/blog.service'
import { withTextEdits } from '../../services/tokenArticles.service'

const all = [...GUIDES, ...TOKEN_ARTICLES]
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').toLowerCase()

describe.each(all.map((a) => [a.slug, a] as const))('%s', (_slug, a) => {
  it('answers the search in the first paragraph, in the words people type', () => {
    const first = text(/<p>([\s\S]*?)<\/p>/.exec(a.bodyHtml)![1]!)
    for (const word of a.focusKeyword.toLowerCase().split(' ')) expect(first).toContain(word)
    expect(first.split(' ').length).toBeLessThanOrEqual(75)
  })
  it('has a title, description, FAQ and links that search engines can use', () => {
    expect(a.metaTitle.length).toBeLessThanOrEqual(60)
    expect(a.metaDescription.length).toBeGreaterThanOrEqual(110)
    expect(a.metaDescription.length).toBeLessThanOrEqual(160)
    expect(a.bodyHtml.split('Frequently asked questions')[1]!.match(/<h3>/g)!.length).toBeGreaterThanOrEqual(3)
    const links = [...a.bodyHtml.matchAll(/rupchain\.com\/blog\/([a-z0-9-]+)/g)].map((m) => m[1]!)
    expect(links.length).toBeGreaterThan(0)
    for (const l of links) expect(all.map((x) => x.slug)).toContain(l)
    expect(links).not.toContain(a.slug)
    expect(JSON.stringify(a)).not.toMatch(/[\u2013\u2014]/)
  })
})

describe('text edits for drafts', () => {
  it('turn an old draft into the current article, once', () => {
    for (const slug of new Set(ARTICLE_EDITS.map((e) => e.slug))) {
      const now = sanitizeHtml(all.find((a) => a.slug === slug)!.bodyHtml)
      const old = ARTICLE_EDITS.filter((e) => e.slug === slug).reduce((h, e) => h.replace(sanitizeHtml(e.to), () => sanitizeHtml(e.from)), now)
      expect(old).not.toBe(now)
      expect(withTextEdits(old, slug)).toBe(now)
      expect(withTextEdits(now, slug)).toBe(now)
    }
  })
  it('never add "Read next" to a draft saved in the editor, which drops line breaks between blocks', () => {
    const a = TOKEN_ARTICLES.find((t) => t.slug === 'rubi-price-rbl-rbp-buy-sell')!
    const saved = sanitizeHtml(a.bodyHtml).replace(/>\n+</g, '><')
    expect(withTextEdits(saved, a.slug)).toBe(saved)
    const removed = saved.replace(/<p>Read next:[\s\S]*?<\/p>/, '')
    expect(removed).not.toBe(saved)
    expect(withTextEdits(removed, a.slug)).toBe(removed)
  })
  it('leave a paragraph an admin rewrote', () => {
    expect(withTextEdits('<p>My own words.</p>', ARTICLE_EDITS[0]!.slug)).toBe('<p>My own words.</p>')
  })
})
