import { NextRequest, NextResponse } from 'next/server'

// Routes that require authentication
const AUTH_REQUIRED = [
  '/dashboard',
  '/trade',
  '/wallet',
  '/profile',
  '/settings',
  '/setup-username',
  '/kyc',
  '/orders',
  '/payment-methods',
  '/my-ads',
  '/create-ad',
  '/notifications',
  '/referral',
  '/points',
  '/ctm',
  '/maker',
  '/gas/orders',
]

// Community-token pages anyone can browse, like the USDT marketplace: the market,
// listings, buy requests and token pages. Everything that acts or is personal
// (create, bids, trades, my-*, merchant setup, dashboard) stays behind the gate.
// These read public endpoints only; actions inside them still require sign-in.
const CTM_PUBLIC = [/^\/ctm\/?$/, /^\/ctm\/listings\/?$/, /^\/ctm\/listings\/(?!create(?:\/|$))[^/]+\/?$/, /^\/ctm\/requests\/?$/, /^\/ctm\/tokens(?:\/[^/]+)?\/?$/]

// Routes that require admin role — handled server-side too, this is UX-only
const ADMIN_REQUIRED = ['/admin']

// Routes accessible only when NOT logged in (redirect to dashboard if authed)
const GUEST_ONLY = ['/login', '/register', '/forgot-password', '/verify-email']

// Social link-preview crawlers (Telegram, WhatsApp, X, Facebook, Slack,
// Discord, LinkedIn, etc.). They don't run JS — they only read the server HTML
// <head>. We let them past the auth gate on otherwise-gated routes (e.g. /ctm
// listings) so a shared trade link unfurls into its rich Open Graph card.
// Search engines are NOT in this bypass: letting Googlebot past a gate that sends
// people to /login means indexing pages visitors can't see (treated as cloaking).
const SEARCH_ENGINE_UA = /(googlebot|google-inspectiontool|bingbot|yandex|duckduckbot|baiduspider|applebot|petalbot|seznambot)/i
const CRAWLER_UA =
  /(bot|crawl|spider|facebookexternalhit|telegrambot|whatsapp|twitterbot|slackbot|discordbot|linkedinbot|embedly|quora link preview|pinterest|redditbot|skypeuripreview|vkshare|W3C_Validator|preview)/i

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl

  // File-based metadata image routes must always be reachable (even on gated
  // segments) so crawlers can fetch the generated card. They expose no private
  // data — the underlying listing endpoints are public.
  if (pathname.includes('/opengraph-image') || pathname.includes('/twitter-image')) {
    return NextResponse.next()
  }

  const ua = request.headers.get('user-agent') ?? ''
  const isCrawler = CRAWLER_UA.test(ua) && !SEARCH_ENGINE_UA.test(ua)

  // Auth presence is read from the frontend-domain hint cookie set after a
  // successful login. The real refresh_token is HttpOnly and set by the
  // backend on its own (Railway) origin, so the Vercel-side middleware can't
  // see it. Each protected backend route still validates the JWT — the hint
  // cookie only controls client-side route gating.
  // The hint cookie value carries a coarse role: "admin" for staff, "1" for
  // regular users. Routing UX only — the real role is enforced server-side.
  const authHint = request.cookies.get('rupchain_auth')?.value
  const hasAuthHint = !!authHint
  const isAdminHint = authHint === 'admin'

  const requiresAuth = AUTH_REQUIRED.some((p) => pathname.startsWith(p)) && !CTM_PUBLIC.some((re) => re.test(pathname))
  const requiresAdmin = ADMIN_REQUIRED.some((p) => pathname.startsWith(p))
  const isGuestOnly = GUEST_ONLY.some((p) => pathname.startsWith(p))

  // Staff opening the bare homepage drop straight into the admin panel — no
  // "logged in as a user" detour. Only "/" is redirected, so admins can still
  // reach the user side by navigating to /dashboard, /marketplace, etc.
  if (pathname === '/' && isAdminHint) {
    return NextResponse.redirect(new URL('/admin', request.url))
  }

  if (requiresAdmin && !hasAuthHint) {
    return NextResponse.redirect(new URL('/login', request.url))
  }

  if (requiresAuth && !hasAuthHint && !isCrawler) {
    const loginUrl = new URL('/login', request.url)
    loginUrl.searchParams.set('redirect', pathname + request.nextUrl.search)
    // Preserve a shared trade link's referral code across the auth gate (e.g. a
    // brand-new visitor opening /ctm/listings/<id>?ref=<code>) so signup still
    // attributes them to the sharer.
    const ref = request.nextUrl.searchParams.get('ref')
    if (ref) loginUrl.searchParams.set('ref', ref)
    return NextResponse.redirect(loginUrl)
  }

  if (isGuestOnly && hasAuthHint) {
    return NextResponse.redirect(new URL(isAdminHint ? '/admin' : '/dashboard', request.url))
  }

  return NextResponse.next()
}

// Each middleware run costs CPU on the frontend host's small monthly allowance, so it runs only where the
// function above can change the outcome: gated pages for visitors without the sign-in cookie, guest-only pages
// for visitors with it, and "/" for staff. Public pages, feeds and crawlers never start it.
// Next.js reads these at build time, so they must stay literals. A new gated section has to be added both here
// and to AUTH_REQUIRED; tests/ui/middleware.test.ts checks that the two agree.
export const config = {
  matcher: [
    { source: '/', has: [{ type: 'cookie', key: 'rupchain_auth', value: 'admin' }] },
    {
      source: '/:section(dashboard|trade|wallet|profile|settings|setup-username|kyc|orders|payment-methods|my-ads|create-ad|notifications|referral|points|maker|admin)/:path*',
      missing: [{ type: 'cookie', key: 'rupchain_auth' }],
    },
    { source: '/gas/orders/:path*', missing: [{ type: 'cookie', key: 'rupchain_auth' }] },
    // Everything under /ctm except the pages in CTM_PUBLIC.
    {
      source: '/ctm/((?!tokens(?:/|$)|listings/?$|listings/(?!create)|requests/?$).+)',
      missing: [{ type: 'cookie', key: 'rupchain_auth' }],
    },
    { source: '/:page(login|register|forgot-password|verify-email)/:path*', has: [{ type: 'cookie', key: 'rupchain_auth' }] },
  ],
}
