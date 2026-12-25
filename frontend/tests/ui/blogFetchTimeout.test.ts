import { afterEach, expect, it, vi } from 'vitest'
import { fetchBlogList, fetchBlogPost, fetchPublishedForSitemap } from '@/lib/blogFetch'

afterEach(() => vi.unstubAllGlobals())

// One shared timeout signal expires 8s after the server starts and turns every later post into a 404.
it('gives every blog read its own timeout', async () => {
  const signals: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    signals.push(init.signal)
    return new Response(JSON.stringify({ data: { slug: 'a', posts: [] } }))
  }))
  await fetchBlogPost('a'); await fetchBlogPost('b'); await fetchBlogList()
  expect(signals.every(Boolean)).toBe(true)
  expect(new Set(signals).size).toBe(3)
})

it('fails loudly for the sitemap and feeds, so the last good copy stays up, except during a build', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 })))
  await expect(fetchPublishedForSitemap()).rejects.toThrow('502')
  vi.stubEnv('NEXT_PHASE', 'phase-production-build')
  await expect(fetchPublishedForSitemap()).resolves.toEqual([])
  vi.unstubAllEnvs()
})
