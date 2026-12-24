import { afterEach, expect, it, vi } from 'vitest'
import { fetchBlogList, fetchBlogPost } from '@/lib/blogFetch'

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
