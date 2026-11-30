import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
import { middleware } from '@/middleware'

const BROWSER = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'
const TELEGRAM = 'TelegramBot (like TwitterBot)'

function visit(path: string, ua = BROWSER, signedIn = false) {
  const req = new NextRequest(new URL(path, 'https://rupchain.com'), {
    headers: { 'user-agent': ua, ...(signedIn ? { cookie: 'rupchain_auth=1' } : {}) },
  })
  const res = middleware(req)
  return { status: res.status, location: res.headers.get('location') }
}

describe('middleware auth gate', () => {
  it.each(['/ctm', '/ctm/listings', '/ctm/listings/abc123', '/ctm/requests', '/ctm/tokens', '/ctm/tokens/bkr'])(
    'lets a guest browse %s',
    (path) => { expect(visit(path).status).toBe(200) },
  )

  it.each(['/ctm/listings/create', '/ctm/requests/create', '/ctm/my-bids', '/ctm/trade/X1', '/ctm/dashboard', '/orders'])(
    'sends a guest at %s to sign in, keeping the destination',
    (path) => {
      const r = visit(path)
      expect(r.status).toBe(307)
      expect(new URL(r.location!).searchParams.get('redirect')).toBe(path)
    },
  )

  it('keeps the query string in the sign-in destination', () => {
    const r = visit('/ctm/listings/create?tokenId=t1')
    expect(new URL(r.location!).searchParams.get('redirect')).toBe('/ctm/listings/create?tokenId=t1')
  })

  it('does not let search engines past the gate (indexing pages people cannot see)', () => {
    expect(visit('/ctm/my-bids', GOOGLEBOT).status).toBe(307)
    expect(visit('/ctm', GOOGLEBOT).status).toBe(200)
  })

  it('still lets link-preview bots through so shared links unfurl', () => {
    expect(visit('/ctm/trade/X1', TELEGRAM).status).toBe(200)
  })

  it('lets a signed-in user into gated pages', () => {
    expect(visit('/ctm/my-bids', BROWSER, true).status).toBe(200)
  })
})
