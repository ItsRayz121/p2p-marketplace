import type { Metadata, Viewport } from 'next'
import Script from 'next/script'
import { IBM_Plex_Sans } from 'next/font/google'
import './globals.css'
import Providers from '@/components/providers/Providers'
import Toaster from '@/components/providers/Toaster'
import SupportChatWidget from '@/components/support/SupportChatWidget'
import TelegramPolish from '@/components/providers/TelegramPolish'
import ReferralCapture from '@/components/providers/ReferralCapture'
import { DeferredAnalytics } from '@/components/providers/DeferredAnalytics'
import { STORAGE_GUARD_SCRIPT } from '@/lib/storageGuard'
import { THEME_SCRIPT } from '@/lib/theme'
import { SITE_DESCRIPTION, SITE_DESCRIPTION_SHORT } from '@/lib/claims'
import { TELEGRAM_DETECT_SCRIPT } from '@/lib/telegram'

const GA_ID = 'G-8RBC5X1N38'

// IBM Plex Sans: an exact, plainspoken face with clear tabular figures for
// rates and amounts. next/font downloads it at build time and serves it from
// our own origin, so visitors make no request to Google. `display: swap` keeps
// text visible on slow links while the font arrives.
const plexSans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  display: 'swap',
  variable: '--font-sans',
})

const BASE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rupchain.com'

// Origin of the API the browser talks to. Every page opens a fresh TLS
// connection to it, and on the mobile links our users are on that handshake
// was measured at 0.3–11s — all of it otherwise spent AFTER the html has been
// parsed. Preconnecting starts it in parallel with the document instead.
const API_ORIGIN = (() => {
  try { return new URL(process.env.NEXT_PUBLIC_API_URL ?? '').origin } catch { return '' }
})()

export const metadata: Metadata = {
  metadataBase: new URL(BASE_URL),
  title: {
    default: 'RupChain — Community Tokens, Gas Fees & USDT',
    template: '%s | RupChain',
  },
  description: SITE_DESCRIPTION,
  keywords: [
    'community tokens', 'buy RUBI', 'sell SIDRA', 'crypto gas fees', 'gas top up',
    'buy USDT', 'sell USDT', 'P2P crypto marketplace', 'rupchain',
  ],
  authors: [{ name: 'RupChain' }],
  creator: 'RupChain',
  publisher: 'RupChain',
  manifest: '/manifest.json',
  icons: {
    // Chain-badge PNGs only — the old simplified-R favicon.svg is retired so the
    // unified RupChain mark shows in the browser tab too.
    icon: [
      // /favicon.ico (new chain-badge mark) is what default favicon crawlers
      // and password managers fetch from the site root — kept in sync with the
      // PNGs so no stale "R" art can surface anywhere.
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/favicon-48x48.png', sizes: '48x48', type: 'image/png' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: BASE_URL,
    siteName: 'RupChain',
    title: 'RupChain — Community Tokens, Gas Fees & USDT',
    description: SITE_DESCRIPTION_SHORT,
    images: [
      {
        url: '/opengraph-image',
        width: 1200,
        height: 630,
        alt: 'RupChain — Community Tokens, Gas Fees & USDT',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RupChain — Community Tokens, Gas Fees & USDT',
    description: SITE_DESCRIPTION_SHORT,
    images: ['/opengraph-image'],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large' },
  },
  verification: {
    // Trustpilot domain-ownership check — looks for this meta tag on the
    // home page <head>. One-time; safe to leave in place after verifying.
    other: {
      'trustpilot-one-time-domain-verification-id': '6b1285b6-2bf0-417d-b704-0e4944be86ad',
    },
  },
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  minimumScale: 1,
  // viewport-fit=cover lets content extend under the notch/home indicator so
  // safe-area-inset-* env() values are non-zero in the Telegram WebView.
  viewportFit: 'cover',
  // Android Chrome shrinks the page for the keyboard instead of covering inputs.
  interactiveWidget: 'resizes-content',
  themeColor: '#0D1B2A',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the anti-FOUC script adds/removes .dark on
    // <html> before React hydrates, which would otherwise cause a mismatch.
    <html lang="en" className={plexSans.variable} suppressHydrationWarning>
      {/* overflow-x-clip on <body> is the app-wide horizontal-overflow backstop:
          it covers EVERY route — including standalone ones outside the platform
          shell (/gas, /leaderboard, /admin, auth) — so no page can ever scroll
          sideways on a phone. `clip` (not `hidden`) is deliberate: it doesn't
          create a scroll container, so sticky navbars/headers keep working, and
          it's ignored gracefully on older WebViews (no regression). */}
      <body className="min-h-screen bg-canvas antialiased overflow-x-clip">
        {/* Warm the API connection while the document is still parsing. Must
            come before the blocking scripts below so the handshake overlaps
            them rather than queueing behind them. */}
        {API_ORIGIN && (
          <>
            <link rel="preconnect" href={API_ORIGIN} crossOrigin="use-credentials" />
            <link rel="dns-prefetch" href={API_ORIGIN} />
          </>
        )}
        {/* Before every other script: they all read browser storage. */}
        <script dangerouslySetInnerHTML={{ __html: STORAGE_GUARD_SCRIPT }} />
        {/* Anti-FOUC theme script — must come right after the storage guard
            so it runs synchronously before any paint or React hydration.
            Not wrapped in <head> because Next.js App Router owns <head>
            via the metadata export; using a manual <head> causes a build error. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        {/* Telegram detection — must run synchronously BEFORE any other script
            so window.__IS_TELEGRAM__ / __TG_INIT_DATA__ are set from the launch
            hash before React hydrates or any guard runs. Auth never depends on
            the async telegram-web-app.js SDK loading. */}
        <script dangerouslySetInnerHTML={{ __html: TELEGRAM_DETECT_SCRIPT }} />
        <Providers>
          {children}
          <Toaster />
          <SupportChatWidget />
          <TelegramPolish />
          <ReferralCapture />
        </Providers>
        {/* Trustpilot's bootstrap is loaded by <TrustBox> itself, only when the widget
            nears the viewport. gtag() below only queues onto window.dataLayer; the
            gtag.js library is fetched after load by <DeferredAnalytics>. */}
        <DeferredAnalytics gaId={GA_ID} />
        <Script id="gtag-init" strategy="afterInteractive">{`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          gtag('js', new Date());
          gtag('config', '${GA_ID}');
        `}</Script>
      </body>
    </html>
  )
}
