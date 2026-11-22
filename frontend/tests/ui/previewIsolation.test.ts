import { describe, it, expect } from 'vitest'
import { applyPreviewIsolation, PREVIEW_API_PLACEHOLDER } from '../../scripts/preview-isolation.mjs'

const live = () => ({
  NEXT_PUBLIC_API_URL: 'https://api.rupchain.com',
  BACKEND_ORIGIN_URL: 'https://raw-backend.up.railway.app',
  NEXT_PUBLIC_POSTHOG_KEY: 'phc_live',
})

describe('Vercel Preview isolation', () => {
  it('replaces every live backend origin on a Preview build so nothing can reach production', () => {
    const env: Record<string, string | undefined> = { ...live(), VERCEL_ENV: 'preview' }
    expect(applyPreviewIsolation(env)).toBe(true)
    expect(env.NEXT_PUBLIC_API_URL).toBe(PREVIEW_API_PLACEHOLDER)
    expect(env.BACKEND_ORIGIN_URL).toBe(PREVIEW_API_PLACEHOLDER)
    expect(env.NEXT_PUBLIC_POSTHOG_KEY).toBe('')
    expect(new URL(PREVIEW_API_PLACEHOLDER).hostname.endsWith('.invalid')).toBe(true) // reserved TLD, never resolves
    expect(JSON.stringify(env)).not.toMatch(/rupchain\.com|railway\.app/)
  })

  it('leaves Production builds untouched', () => {
    const env: Record<string, string | undefined> = { ...live(), VERCEL_ENV: 'production' }
    expect(applyPreviewIsolation(env)).toBe(false)
    expect(env).toMatchObject(live())
  })

  it('leaves local and CI builds (no VERCEL_ENV) untouched', () => {
    const env: Record<string, string | undefined> = { ...live() }
    expect(applyPreviewIsolation(env)).toBe(false)
    expect(env).toMatchObject(live())
  })

  it('honours an explicit owner opt-out only when it is exactly 1', () => {
    const optOut: Record<string, string | undefined> = { ...live(), VERCEL_ENV: 'preview', ALLOW_PREVIEW_LIVE_API: '1' }
    expect(applyPreviewIsolation(optOut)).toBe(false)
    expect(optOut.NEXT_PUBLIC_API_URL).toBe('https://api.rupchain.com')
    const notQuite: Record<string, string | undefined> = { ...live(), VERCEL_ENV: 'preview', ALLOW_PREVIEW_LIVE_API: 'true' }
    expect(applyPreviewIsolation(notQuite)).toBe(true)
  })

  it('isolates even when the preview had no API variables at all', () => {
    const env: Record<string, string | undefined> = { VERCEL_ENV: 'preview' }
    expect(applyPreviewIsolation(env)).toBe(true)
    expect(env.NEXT_PUBLIC_API_URL).toBe(PREVIEW_API_PLACEHOLDER)
  })
})
