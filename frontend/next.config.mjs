import { applyPreviewIsolation } from './scripts/preview-isolation.mjs'

// Must run before anything below reads the API environment (see scripts/preview-isolation.mjs).
if (applyPreviewIsolation()) console.warn('[RupChain] Vercel Preview build: API origins replaced with a non-resolving host (set ALLOW_PREVIEW_LIVE_API=1 to opt out).')

/** @type {import('next').NextConfig} */
const nextConfig = {
  // This repo shipped with no committed ESLint config, so `next build` never
  // ran lint at all (Next.js silently skips it when no config is found) — the
  // ~70 pre-existing violations across the codebase were never surfaced or
  // blocking. Adding .eslintrc.json for `npm run lint` to actually work would
  // otherwise turn those into a new build failure unrelated to any real change.
  // `npm run lint` still runs the real checks; this only keeps the build
  // decoupled from that pre-existing debt, matching the build's prior behavior.
  eslint: {
    ignoreDuringBuilds: true,
  },

  // The production build type-checks app code only. Test files (tests/, e2e/, vitest.config.ts) depend on
  // dev-only tooling; a type error there once failed four Vercel deploys in a row while CI stayed green.
  // `npm run typecheck` (tsconfig.json) and CI still type-check the tests.
  typescript: {
    tsconfigPath: 'tsconfig.build.json',
  },

  // API proxy — in development, proxies /api/* to backend to avoid CORS on localhost.
  // In production, NEXT_PUBLIC_API_URL is the full Railway backend URL; frontend calls it directly.
  async rewrites() {
    if (process.env.NODE_ENV !== 'development') return []
    const backendUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
    ]
  },

  // Security headers
  async headers() {
    // Deliberately permissive where third parties are involved (
    // PostHog, Telegram, token-logo CDNs) — tighten directives one at a time
    // after launch with monitoring. Still blocks the big wins: foreign
    // <script src>, <object>, base hijacking, and plugin content.
    const csp = [
      "default-src 'self'",
      // 'unsafe-inline': Next.js inline runtime + theme/telegram boot scripts + JSON-LD.
      // No 'unsafe-eval': it was only there for the wallet-connect stack, which is removed.
      // Dev mode (React Refresh) still needs eval, so it is added back only there.
      `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === 'development' ? " 'unsafe-eval'" : ''} https://challenges.cloudflare.com https://telegram.org https://*.telegram.org https://us-assets.i.posthog.com https://www.googletagmanager.com https://www.google-analytics.com https://widget.trustpilot.com https://static.cloudflareinsights.com`,
      "style-src 'self' 'unsafe-inline'",
      // Token/chain logos come from many CDNs (see images.remotePatterns) — allow https broadly for img only.
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      // Backend API (Railway), PostHog, live-update sockets (wss).
      "connect-src 'self' https: wss:",
      "media-src 'self' blob: https://res.cloudinary.com",
      "worker-src 'self' blob:",
      // Blog video embeds must mirror ALLOWED_IFRAME_HOSTNAMES in
      // backend/src/services/blog.service.ts — the sanitiser strips any iframe
      // off that list, and this CSP blocks any host missing from this one. Both
      // lists have to allow a host for an embed to render. Keep them in sync.
      "frame-src https://challenges.cloudflare.com https://www.youtube.com https://youtube.com https://www.youtube-nocookie.com https://youtube-nocookie.com https://player.vimeo.com https://drive.google.com https://t.me https://widget.trustpilot.com",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')

    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Content-Security-Policy', value: csp },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
          // camera/microphone: self — KYC selfie + video capture use getUserMedia
          { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(), payment=()' },
        ],
      },
      // The service worker and its fallback page must never be served stale by an edge or
      // browser cache: production showed sw.js leaving Cloudflare with max-age=14400, so a new
      // worker could take hours to reach phones. Browsers already skip their HTTP cache for
      // the worker script itself; these headers stop the CDN layers from holding it.
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'CDN-Cache-Control', value: 'no-store' },
          { key: 'Cloudflare-CDN-Cache-Control', value: 'no-store' },
        ],
      },
      {
        source: '/offline.html',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, must-revalidate' },
          { key: 'CDN-Cache-Control', value: 'no-store' },
          { key: 'Cloudflare-CDN-Cache-Control', value: 'no-store' },
        ],
      },
    ]
  },

  images: {
    // Logos do not change under the same address, and each re-optimisation counts against the free monthly allowance.
    minimumCacheTTL: 2678400, // 31 days
    remotePatterns: [
      { protocol: 'https', hostname: '*.amazonaws.com' },
      { protocol: 'https', hostname: 'assets.coingecko.com' },
      { protocol: 'https', hostname: 'coin-images.coingecko.com' },
      { protocol: 'https', hostname: 'raw.githubusercontent.com' },
      { protocol: 'https', hostname: 'cryptologos.cc' },
      { protocol: 'https', hostname: '*.cloudfront.net' },
      // TrustWallet CDN — chain/token logo fallbacks
      { protocol: 'https', hostname: 'assets.trustwallet.com' },
      // Payment method logos
      { protocol: 'https', hostname: 'icon.horse' },
      { protocol: 'https', hostname: 't2.gstatic.com' },
      { protocol: 'https', hostname: 'cdn.worldvectorlogo.com' },
    ],
  },
}

export default nextConfig
