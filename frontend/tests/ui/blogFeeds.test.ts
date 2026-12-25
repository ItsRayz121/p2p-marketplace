import { describe, expect, it } from 'vitest'
import { llmsArticles, rssFeed } from '@/lib/blogFeeds'

const post = { slug: 'fake-usdt', title: 'Fake & "flash" <USDT> [guide]', excerpt: 'Line one\nline two', publishedAt: '2026-12-01T00:00:00.000Z', category: null }

describe('blog feeds', () => {
  it('writes valid RSS from titles with special characters', () => {
    const doc = new DOMParser().parseFromString(rssFeed([post]), 'application/xml')
    expect(doc.querySelector('parsererror')).toBeNull()
    expect(doc.querySelector('item > title')!.textContent).toBe(post.title)
    expect(doc.querySelector('item > link')!.textContent).toMatch(/\/blog\/fake-usdt$/)
    expect(new DOMParser().parseFromString(rssFeed([]), 'application/xml').querySelector('parsererror')).toBeNull()
  })
  it('lists articles for AI assistants on one line each, and nothing when there are none', () => {
    expect(llmsArticles([post])).toMatch(/^## Articles\n\n- \[Fake & "flash" <USDT> guide\]\(\S+\/blog\/fake-usdt\): Line one line two\n\n$/)
    expect(llmsArticles([])).toBe('')
  })
})
