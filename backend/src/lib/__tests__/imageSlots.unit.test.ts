import { describe, expect, it } from 'vitest'
import { ARTICLE_IMAGES, imagePrompt } from '../../content/articleImages'
import { GUIDES } from '../../content/guides'
import { TOKEN_ARTICLES } from '../../content/tokenArticles'
import { sanitizeHtml, estimateReadingMinutes } from '../../services/blog.service'
import { stripImageSlots, withImageSlots } from '../imageSlots'

const articles = [...GUIDES, ...TOKEN_ARTICLES]
const count = (html: string) => (html.match(/class="blog-image-slot/g) ?? []).length

describe('article image placeholders', () => {
  it.each(articles.map((a) => [a.slug, a] as const))('%s: every image finds its place and readers see none', (slug, a) => {
    const images = ARTICLE_IMAGES[slug]!
    expect(images.filter((i) => i.at === 'cover')).toHaveLength(1)
    const html = sanitizeHtml(withImageSlots(a.bodyHtml, slug))
    expect(count(html)).toBe(images.length)
    expect(stripImageSlots(html)).toBe(sanitizeHtml(a.bodyHtml))
    expect(estimateReadingMinutes(html)).toBe(estimateReadingMinutes(a.bodyHtml))
    for (const i of images) {
      expect(i.alt.length).toBeLessThanOrEqual(125)
      expect(imagePrompt(i) + i.alt + i.caption).not.toMatch(/[\u2013\u2014]/)
    }
  })
  it('has no prompts for articles that do not exist', () => {
    expect(Object.keys(ARTICLE_IMAGES).sort()).toEqual(articles.map((a) => a.slug).sort())
  })
  it('leaves an article alone once it has a placeholder or an image, and keeps an existing cover', () => {
    const a = articles[0]!
    const once = withImageSlots(a.bodyHtml, a.slug)
    expect(withImageSlots(once, a.slug)).toBe(once)
    const withImg = `${a.bodyHtml}<img src="https://x.example/a.png">`
    expect(withImageSlots(withImg, a.slug)).toBe(withImg)
    expect(withImageSlots(a.bodyHtml, a.slug, true)).not.toContain('slot-cover')
  })
})
