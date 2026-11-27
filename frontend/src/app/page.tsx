// ISR, not force-dynamic.
//
// This page used to render on every single request with all five backend reads
// set to `no-store`. Every visitor — and the Cloudflare edge — paid the full
// Karachi → Vercel → Railway → Neon round trip before the first byte of HTML,
// measured at 0.7–2.2s TTFB. On a lossy mobile link that time-on-the-wire is
// what turns a dropped packet into ERR_CONNECTION_RESET: the longer the socket
// is held open waiting on the origin, the more chances the carrier NAT has to
// reap it. Cached HTML is therefore not only a speed fix, it is the main
// defence against the blank "site can't be reached" page.
//
// 60s of staleness on homepage marketing numbers is acceptable — nothing a user
// acts on (trade rooms, orders, balances, chat) is rendered here.
//
// Still safe at build time: getHomeData uses Promise.allSettled and yields
// nulls when the backend is unreachable, so a prerender during the Vercel build
// degrades to an empty-state homepage rather than failing — which was the
// original reason this page was pinned to force-dynamic.
export const revalidate = 60

import Link from 'next/link'
import { SERVER_API_ORIGIN } from '@/lib/serverApiOrigin'
import type { LucideIcon } from 'lucide-react'
import { ArrowLeftRight, Fuel, FileText, Coins, ShieldCheck, Lock, Headphones, BadgeCheck, Check, X, ChevronRight } from 'lucide-react'
import { RateCalculator } from './_components/home/RateCalculator'
import { TopAdsSection } from './_components/home/TopAdsSection'
import { HomeActivityFeed } from './_components/home/HomeActivityFeed'
import { FaqAccordion } from './_components/home/FaqAccordion'
import { MarketingHeader } from '@/components/layout/MarketingHeader'
import Footer from '@/components/layout/Footer'
import type { MarketplaceAd } from '@/lib/api'

// ─── Types ────────────────────────────────────────────────────────────────────

interface MarketStats {
  totalUsers: number
  totalTrades: number
  totalVolume: string
  verifiedTraders: number
  todayTrades: number
}

interface TopAds {
  buys: MarketplaceAd[]
  sells: MarketplaceAd[]
  usdt?: MarketplaceAd[]
  mode?: 'top' | 'latest' | 'pinned'
}

interface FaqItem {
  question: string
  answer: string
}

interface CtmTopListing {
  id: string
  token: { id: string; name: string; symbol: string; logoUrl?: string }
  side: 'buy' | 'sell'
  pricePerUnit: string
  availableAmount: string
  minOrderPkr?: string
  maxOrderPkr?: string
  paymentMethods: string[]
  merchantProfile: { user: { username: string; avatarUrl?: string } }
}

interface GasChainSummary {
  id: string
  slug: string
  name: string
  symbol: string
  logoUrl?: string | null
  platformFeeUsdt?: string | null
  isAvailable?: boolean
  isActive?: boolean
  orderable?: boolean
}

interface HomeData {
  stats: MarketStats | null
  topAds: TopAds | null
  topCtm: CtmTopListing[] | null
  topGas: GasChainSummary[] | null
  faqs: FaqItem[]
}

// ─── Server-side data fetch ───────────────────────────────────────────────────

async function getHomeData(): Promise<HomeData> {
  // SSR talks to the backend origin directly (see lib/serverApiOrigin) instead
  // of looping back out through Cloudflare — one less CDN hop on the render
  // path, and immune to Cloudflare bot rules blocking Vercel datacenter IPs.
  const api = SERVER_API_ORIGIN

  // Each read is revalidated on the same 60s clock as the page, and capped by
  // an 8s deadline. The cap matters: ISR regeneration happens in the
  // background while visitors are still served the previous HTML, so a slow or
  // waking Railway/Neon must never be able to hold a render open indefinitely.
  // A timed-out read resolves to null and the section falls back to its empty
  // state — exactly as it already does when the backend returns an error.
  const opts = { next: { revalidate: 60 }, signal: AbortSignal.timeout(8_000) }

  const [statsRes, topAdsRes, configRes, topCtmRes, gasRes] = await Promise.allSettled([
    fetch(`${api}/api/v1/marketplace/stats`,   opts),
    fetch(`${api}/api/v1/marketplace/top-ads`, opts),
    fetch(`${api}/api/v1/marketplace/config`,   opts),
    fetch(`${api}/api/v1/ctm/listings?limit=6&side=sell&status=active`, opts),
    fetch(`${api}/api/v1/gas-fee/chains`, opts),
  ])

  // All backend routes wrap responses in { success: true, data: ... } — unwrap here.
  async function json<T>(r: PromiseSettledResult<Response>): Promise<T | null> {
    if (r.status !== 'fulfilled' || !r.value.ok) return null
    try {
      const body = await r.value.json() as { success?: boolean; data?: T } | T
      if (body && typeof body === 'object' && 'data' in body && body.data !== undefined) {
        return (body as { data: T }).data
      }
      return body as T
    } catch { return null }
  }

  const statsData  = await json<MarketStats>(statsRes)
  const topAdsData = await json<TopAds>(topAdsRes)
  const config     = await json<Record<string, unknown>>(configRes)
  const ctmData    = await json<{ listings: CtmTopListing[]; total: number }>(topCtmRes)
  const gasData    = await json<{ chains: GasChainSummary[] }>(gasRes)

  return {
    stats:  statsData,
    topAds: topAdsData,
    topCtm: ctmData?.listings ?? null,
    topGas: gasData?.chains ?? null,
    faqs:   Array.isArray(config?.homeFaqs) ? (config!.homeFaqs as FaqItem[]) : [],
  }
}

// ─── Static UI sub-components ─────────────────────────────────────────────────

const SECTION = 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8'
const H2 = 'text-[1.75rem] font-semibold leading-tight tracking-[-0.01em] text-text-primary sm:text-4xl'

/** Lets a server component set the hero's stagger index without a cast at every use. */
function rise(i: number) {
  return { 'data-rise': '', style: { '--rise-i': i } as React.CSSProperties }
}

/** Market figures under the hero. Static on purpose: counting up from zero on
 *  every visit is decoration, and these are numbers people should be able to read. */
function HeroStats({ stats }: { stats: MarketStats }) {
  const volume = Math.round(parseFloat(stats.totalVolume) || 0)
  const items = [
    { value: stats.totalUsers.toLocaleString('en-US'), label: 'Registered users' },
    { value: stats.totalTrades.toLocaleString('en-US'), label: 'Completed trades' },
    { value: `$${volume.toLocaleString('en-US')}`, label: 'Traded, in USD' },
    { value: stats.verifiedTraders.toLocaleString('en-US'), label: 'Verified traders' },
  ]
  return (
    <dl className="grid grid-cols-2 gap-y-6 border-t border-white/10 pt-8 sm:grid-cols-4">
      {items.map(({ value, label }, i) => (
        <div key={label} className={i > 0 ? 'sm:border-l sm:border-white/10 sm:pl-6' : ''}>
          <dt className="text-sm text-white/65">{label}</dt>
          <dd className="mt-1 text-2xl font-semibold tabular-nums text-white sm:text-[1.75rem]">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const PROTECTIONS: { Icon: LucideIcon; title: string; text: string }[] = [
  { Icon: BadgeCheck, title: 'Ad posters are identity-verified', text: 'Everyone who posts an offer has passed KYC with a national ID or passport, so you know who is on the other side.' },
  { Icon: ShieldCheck, title: 'Transfers are checked on-chain', text: 'Every crypto transfer in a trade is verified on the blockchain, so both sides can prove exactly what happened.' },
  { Icon: Lock, title: 'Your crypto stays in your wallet', text: 'No deposit to join. Your funds stay in your own wallet until you start a trade.' },
  { Icon: Headphones, title: 'A dispute team you can reach', text: 'Real people look at any trade or dispute and help sort it out.' },
]

const PRODUCTS: { href: string; Icon: LucideIcon; title: string; text: string }[] = [
  { href: '/marketplace', Icon: ArrowLeftRight, title: 'USDT marketplace', text: 'Buy and sell USDT offers from verified traders' },
  { href: '/ctm', Icon: Coins, title: 'Community tokens', text: 'Trade community tokens like BKR, SIDRA and more' },
  { href: '/gas', Icon: Fuel, title: 'Gas top-ups', text: 'Top up gas on any chain when your wallet runs dry' },
  { href: '/fees', Icon: FileText, title: 'Fee schedule', text: 'The fees for every kind of transaction, in one place' },
]

const STEPS = [
  { title: 'Create your account', text: 'Sign up free with email, Google or Telegram. No deposit to join: your crypto stays in your own wallet until you start a trade.' },
  { title: 'Verify to post ads', text: 'Optional. When you want to post your own ads, verify your identity with a national ID or passport.' },
  { title: 'Trade', text: 'Pay with JazzCash, Easypaisa or bank transfer. Every crypto transfer is verified on the blockchain, and the dispute team is there if you need it.' },
]

// ─── Page ─────────────────────────────────────────────────────────────────────

export default async function HomePage() {
  const { stats, topAds, topCtm, topGas, faqs } = await getHomeData()
  const hasStats = !!stats && (stats.totalUsers > 0 || stats.totalTrades > 0 || parseFloat(stats.totalVolume) > 0)

  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rupchain.com'
  const jsonLd: object[] = [
    {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'RupChain',
      url: baseUrl,
      logo: `${baseUrl}/apple-touch-icon.png`,
      description:
        "P2P crypto marketplace — buy and sell USDT, trade community tokens and buy gas fees.",
    },
    {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'RupChain',
      url: baseUrl,
    },
    ...(faqs.length > 0
      ? [{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: faqs.map((f) => ({
            '@type': 'Question',
            name: f.question,
            acceptedAnswer: { '@type': 'Answer', text: f.answer },
          })),
        }]
      : []),
  ]

  return (
    <div className="min-h-screen bg-canvas">
      <script
        type="application/ld+json"
        // Escape '<' so admin-edited FAQ text can never close this script tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <MarketingHeader />

      <main>
      {/* ── 1. HERO — headline beside the live rate calculator, on the brand navy ── */}
      <section className="bg-brand-navy text-white dark:border-b dark:border-white/10">
        <div className={`${SECTION} pb-12 pt-12 sm:pt-16 lg:pb-16 lg:pt-20`}>
          <div className="grid items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,29rem)] lg:gap-16">
            <div className="max-w-xl">
              <h1 {...rise(0)} className="text-[2.25rem] font-semibold leading-[1.1] tracking-[-0.02em] sm:text-5xl lg:text-[3.375rem]">
                Buy and sell USDT with JazzCash, Easypaisa or bank&nbsp;transfer
              </h1>
              <p {...rise(1)} className="mt-5 text-lg leading-relaxed text-white/75 [text-wrap:pretty]">
                Trade directly with other people at the rates they post. Ad posters are identity-verified,
                crypto transfers are checked on-chain, and a real dispute team is there if a trade goes wrong.
              </p>
              <div {...rise(2)} className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link
                  href="/register"
                  className="inline-flex min-h-12 items-center justify-center rounded-lg bg-brand-teal px-6 text-base font-semibold text-brand-navy transition-[background-color,transform] duration-150 hover:bg-[#4fd0d1] focus-visible:outline-white active:scale-[0.98]"
                >
                  Create free account
                </Link>
                <Link
                  href="/marketplace"
                  className="inline-flex min-h-12 items-center justify-center rounded-lg border border-white/20 px-6 text-base font-medium text-white transition-colors duration-150 hover:border-white/40 hover:bg-white/5 focus-visible:outline-white"
                >
                  Browse offers
                </Link>
              </div>
              <p {...rise(3)} className="mt-6 text-sm leading-relaxed text-white/65">
                Also on RupChain:{' '}
                <Link href="/ctm" className="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">community tokens</Link>
                {' '}and{' '}
                <Link href="/gas" className="text-white underline decoration-white/30 underline-offset-4 hover:decoration-white">gas top-ups on any chain</Link>
              </p>
            </div>

            {/* Market calculator — client island, the one rich object on the page */}
            <div {...rise(2)}>
              <RateCalculator />
            </div>
          </div>

          {hasStats && (
            <div className="mt-14 lg:mt-20">
              <HeroStats stats={stats!} />
            </div>
          )}
        </div>
      </section>

      {/* ── 2. TOP OFFERS — client island (tab toggle) ── */}
      <TopAdsSection topAds={topAds} topCtm={topCtm} topGas={topGas} />

      {/* ── 3. LIVE ACTIVITY — real recent trades; renders nothing until data loads ── */}
      <HomeActivityFeed />

      {/* ── 4. WHAT IS RUPCHAIN — plain-language purpose (helps users + Google OAuth review) ── */}
      <section className="border-t border-border bg-surface py-16 lg:py-24">
        <div className={`${SECTION} grid gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16`}>
          <div>
            <h2 className={H2}>What is RupChain?</h2>
            <p className="mt-5 text-base leading-relaxed text-text-secondary sm:text-lg [text-wrap:pretty]">
              RupChain is a peer-to-peer crypto marketplace. Buy and sell USDT and community tokens with
              local payment methods or crypto, and top up blockchain gas fees on any chain. Sign up free with
              email, Google or Telegram and trade directly with other users.
            </p>
            <p className="mt-4 text-base leading-relaxed text-text-secondary sm:text-lg [text-wrap:pretty]">
              Most crypto deals still happen in group chats, where you send money to a stranger first and
              hope. RupChain is built so you know who you are dealing with and can prove what happened.
            </p>
          </div>
          <ul className="grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2">
            {PROTECTIONS.map(({ Icon, title, text }) => (
              <li key={title} className="bg-surface p-6">
                <Icon className="h-5 w-5 text-primary" strokeWidth={1.75} aria-hidden />
                <p className="mt-4 text-base font-semibold text-text-primary">{title}</p>
                <p className="mt-2 text-sm leading-relaxed text-text-secondary">{text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── 5. COMPARISON — a group-chat deal vs a RupChain trade ── */}
      <section className="border-t border-border bg-canvas py-16 lg:py-24">
        <div className={SECTION}>
          <h2 className={`${H2} max-w-2xl`}>A group-chat deal and a RupChain trade, side by side</h2>
          <div className="mt-10 grid overflow-hidden rounded-2xl border border-border bg-surface md:grid-cols-2">
            <div className="border-b border-border p-6 sm:p-8 md:border-b-0 md:border-r">
              <p className="text-base font-semibold text-text-secondary">In a group chat</p>
              <ul className="mt-5 space-y-4">
                {[
                  'You trust a stranger and hope for the best',
                  'You send first and wait to see if the crypto arrives',
                  'Anonymous accounts with no accountability',
                  'Hidden middleman markups on every deal',
                  'If you get scammed, you are on your own',
                ].map((t) => (
                  <li key={t} className="flex items-start gap-3 text-[0.9375rem] text-text-secondary">
                    <X className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" strokeWidth={1.75} aria-hidden />
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="bg-primary-light/70 p-6 dark:bg-primary/10 sm:p-8">
              <p className="text-base font-semibold text-text-primary">On RupChain</p>
              <ul className="mt-5 space-y-4">
                {[
                  'Every trader is KYC identity-verified',
                  'Trade Protection backs every deal',
                  'Transfers verified on-chain, in the open',
                  'Live, transparent market rates with no markups',
                  'A real dispute team has your back',
                ].map((t) => (
                  <li key={t} className="flex items-start gap-3 text-[0.9375rem] text-text-primary">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" strokeWidth={2} aria-hidden />
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* ── 6. PRODUCTS ── */}
      <section className="border-t border-border bg-surface py-16 lg:py-24">
        <div className={SECTION}>
          <h2 className={H2}>What you can do on RupChain</h2>
          <ul className="mt-10 grid gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
            {PRODUCTS.map(({ href, Icon, title, text }) => (
              <li key={href} className="bg-surface">
                <Link href={href} className="group flex h-full flex-col p-6 transition-colors duration-150 hover:bg-surface-alt focus-visible:-outline-offset-2">
                  <Icon className="h-5 w-5 text-text-secondary transition-colors duration-150 group-hover:text-primary" strokeWidth={1.75} aria-hidden />
                  <span className="mt-6 flex items-center justify-between gap-2 text-base font-semibold text-text-primary">
                    {title}
                    <ChevronRight className="h-4 w-4 text-text-muted transition-transform duration-150 ease-out group-hover:translate-x-0.5" aria-hidden />
                  </span>
                  <span className="mt-1.5 text-sm leading-relaxed text-text-secondary">{text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ── 7. HOW IT WORKS — a real sequence, so it is numbered ── */}
      <section className="border-t border-border bg-canvas py-16 lg:py-24">
        <div className={SECTION}>
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className={H2}>How RupChain works</h2>
              <p className="mt-3 text-base text-text-secondary">From sign-up to your first trade in three steps</p>
            </div>
            <Link
              href="/register"
              className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-lg bg-primary px-6 text-base font-semibold text-white transition-[background-color,transform] duration-150 hover:bg-primary-hover active:scale-[0.98]"
            >
              Create free account
            </Link>
          </div>
          <ol className="mt-10 grid gap-8 sm:grid-cols-3 sm:gap-6">
            {STEPS.map(({ title, text }, i) => (
              <li key={title} className={`border-t-2 pt-6 ${i === 0 ? 'border-primary' : 'border-border'}`}>
                <span className="text-sm font-medium tabular-nums text-text-muted">Step {i + 1}</span>
                <p className="mt-2 text-lg font-semibold text-text-primary">{title}</p>
                <p className="mt-2 text-[0.9375rem] leading-relaxed text-text-secondary">{text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ── 8. FAQ — client island (accordion state) ── */}
      <FaqAccordion items={faqs} />

      </main>
      <Footer />
    </div>
  )
}
