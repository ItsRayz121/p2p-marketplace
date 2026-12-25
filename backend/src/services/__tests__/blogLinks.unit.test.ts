import { expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ body: '', findMany: vi.fn(async () => [{ slug: 'live-post' }]) }))
vi.mock('../../lib/prisma', () => ({
  db: { blogPost: { findUnique: async () => ({ status: 'published', bodyHtml: h.body }), findMany: h.findMany } },
}))

import { getPublicBySlug } from '../blog.service'

it('drops only links to articles that are not published, and keeps the words', async () => {
  const live = '<a href="https://rupchain.com/blog/live-post" rel="noopener">live</a>'
  const other = '<a href="https://rupchain.com/gas">gas</a> <a href="https://example.com/blog/draft-post">theirs</a>'
  h.body = `<p>${live} and <a href="https://rupchain.com/blog/draft-post" rel="noopener"><strong>draft</strong></a> and <a href="/blog/draft-post#faq">two</a> ${other}</p>`
  expect((await getPublicBySlug('x')).bodyHtml).toBe(`<p>${live} and <strong>draft</strong> and two ${other}</p>`)
  h.body = '<p>No links.</p>'
  h.findMany.mockClear()
  expect((await getPublicBySlug('x')).bodyHtml).toBe('<p>No links.</p>')
  expect(h.findMany).not.toHaveBeenCalled()
})
