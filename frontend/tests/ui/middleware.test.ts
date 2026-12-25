import { describe, it, expect } from 'vitest'
import { NextRequest } from 'next/server'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { config, middleware } from '@/middleware'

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

// The matcher decides where middleware runs at all. It may only skip requests the function would let through.
describe('middleware matcher', () => {
  const runs = (path: string, cookie?: string) =>
    unstable_doesMiddlewareMatch({ config, url: path, ...(cookie ? { cookies: { rupchain_auth: cookie } } : {}) })
  const changes = (path: string, cookie?: string) => {
    const req = new NextRequest(new URL(path, 'https://rupchain.com'), {
      headers: { 'user-agent': BROWSER, ...(cookie ? { cookie: `rupchain_auth=${cookie}` } : {}) },
    })
    return middleware(req).status !== 200
  }

  const PATHS = [
    '/', '/blog', '/blog/a', '/markets', '/markets/usdt', '/marketplace', '/marketplace/listings/a', '/gas', '/gas/bsc', '/gas/bsc/usdt',
    '/gas/orders', '/gas/orders/G1', '/sitemap.xml', '/robots.txt', '/llms.txt', '/feed.xml', '/m/a', '/merchant/a', '/messages', '/messages/a',
    '/login', '/register', '/forgot-password', '/verify-email', '/dashboard', '/trade/a', '/wallet', '/wallet/withdraw', '/profile', '/profile/a',
    '/settings', '/settings/security', '/setup-username', '/kyc', '/orders', '/payment-methods', '/my-ads', '/create-ad', '/notifications',
    '/referral', '/points', '/maker', '/admin', '/admin/users', '/admin/users/a',
    '/ctm', '/ctm/listings', '/ctm/listings/a', '/ctm/listings/a/opengraph-image', '/ctm/listings/create', '/ctm/requests', '/ctm/requests/create',
    '/ctm/tokens', '/ctm/tokens/bkr', '/ctm/my-bids', '/ctm/my-listings', '/ctm/my-requests', '/ctm/my-trades', '/ctm/incoming-bids',
    '/ctm/trade/a', '/ctm/dashboard', '/ctm/merchant-setup',
  ]

  it.each([['guest', undefined], ['user', '1'], ['admin', 'admin']] as const)('runs exactly where it matters for a %s', (_who, cookie) => {
    for (const path of PATHS) expect(`${path} ${runs(path, cookie)}`).toBe(`${path} ${changes(path, cookie)}`)
  })
})
