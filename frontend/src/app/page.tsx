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
// 5 minutes of staleness on homepage marketing numbers is acceptable — nothing a user
// acts on (trade rooms, orders, balances, chat) is rendered here.
//
// Still safe at build time: getHomeData uses Promise.allSettled and yields
// nulls when the backend is unreachable, so a prerender during the Vercel build
// degrades to an empty-state homepage rather than failing — which was the
// original reason this page was pinned to force-dynamic.
export const revalidate = 300
export const metadata: Metadata = { alternates: { canonical: process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rupchain.com' } }

import type { Metadata } from 'next'
import Link from 'next/link'
import { isBuilding, publicRevalidate } from '@/lib/publicCache'
import { SERVER_API_ORIGIN } from '@/lib/serverApiOrigin'
import type { LucideIcon } from 'lucide-react'
import { ArrowLeftRight, Fuel, FileText, Coins, ShieldCheck, Lock, Headphones, BadgeCheck, ArrowRight, ArrowUpRight } from 'lucide-react'
import { TRUST_CLAIMS, SITE_DESCRIPTION } from '@/lib/claims'
import { RateCalculator } from './_components/home/RateCalculator'
import { TopAdsSection } from './_components/home/TopAdsSection'
import { HomeActivityFeed } from './_components/home/HomeActivityFeed'
import { FaqAccordion } from './_components/home/FaqAccordion'
import { TradeSatellite } from './_components/home/TradeSatellite'
import { TradeTabs } from './_components/home/TradeTabs'
import { Portrait } from './(auth)/_components/DemoArt'
import { Reveal } from './_components/home/Reveal'
import { RiseTitle } from './_components/home/RiseTitle'
import './_components/home/home.css'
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

  // Each read is revalidated on the same clock as the page (lib/publicCache.ts), and capped by
  // an 8s deadline. The cap matters: ISR regeneration happens in the
  // background while visitors are still served the previous HTML, so a slow or
  // waking Railway/Neon must never be able to hold a render open indefinitely.
  // A timed-out read resolves to null and the section falls back to its empty
  // state — exactly as it already does when the backend returns an error.
  const opts = { next: { revalidate: publicRevalidate() }, signal: AbortSignal.timeout(8_000) }

  const [statsRes, topAdsRes, configRes, topCtmRes, gasRes] = await Promise.allSettled([
    fetch(`${api}/api/v1/marketplace/stats`,   opts),
    fetch(`${api}/api/v1/marketplace/top-ads`, opts),
    fetch(`${api}/api/v1/marketplace/config`,   opts),
    fetch(`${api}/api/v1/ctm/listings?limit=6&side=sell&status=active`, opts),
    fetch(`${api}/api/v1/gas-fee/chains`, opts),
  ])

  // Backend fully down: fail, so visitors keep the last good homepage instead of a cached empty one.
  if (!isBuilding() && [statsRes, topAdsRes, configRes, topCtmRes, gasRes].every((r) => r.status === 'rejected' || !r.value.ok)) {
    throw new Error('homepage data unavailable')
  }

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
  { Icon: Lock, ...TRUST_CLAIMS.noCustody },
  { Icon: BadgeCheck, ...TRUST_CLAIMS.verifiedPosters },
  { Icon: ShieldCheck, ...TRUST_CLAIMS.onChain },
  { Icon: Headphones, ...TRUST_CLAIMS.disputes },
]

const PRODUCTS: { href: string; Icon: LucideIcon; name: string; title: string; text: string; action: string }[] = [
  { href: '/ctm', Icon: Coins, name: 'Community tokens', title: 'Buy and sell community tokens with USDT', text: 'RUBI, SIDRA and more, traded directly with other holders.', action: 'See tokens' },
  { href: '/gas', Icon: Fuel, name: 'Crypto gas fees', title: 'Gas on any chain, when your wallet runs dry', text: 'Top up the gas you need to move your tokens, on the chain you use.', action: 'Top up gas' },
  { href: '/marketplace', Icon: ArrowLeftRight, name: 'USDT marketplace', title: 'Buy and sell USDT at the rate you see', text: 'Offers from verified traders, with local payment methods.', action: 'Browse offers' },
  { href: '/fees', Icon: FileText, name: 'Fee schedule', title: 'No platform fee on P2P trades', text: 'The fees for every kind of transaction, in one place.', action: 'See all fees' },
]

const PAY_WITH = [
  { name: 'USDT', src: '/logos/token/usdt.svg' },
  { name: 'JazzCash', src: '/logos/payment/jazzcash.svg' },
  { name: 'Easypaisa', src: '/logos/payment/easypaisa.svg' },
  { name: 'Bank', src: '/logos/bank/_generic.svg' },
]

const CHAT_RISKS = [
  'You send first to a stranger and hope',
  'Nobody has checked who they are',
  'Nothing shows what was sent, or when',
  'If it goes wrong, you are on your own',
]

const ROOM_CHECKS = [
  TRUST_CLAIMS.verifiedPosters.short,
  TRUST_CLAIMS.noCustody.short,
  TRUST_CLAIMS.onChain.short,
  TRUST_CLAIMS.disputes.short,
  TRUST_CLAIMS.noFee.short,
]

/** ref-566 #6's circled marks, in the page's colours. */
function Cross() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="6.4" fill="none" stroke="rgba(255,255,255,.4)" strokeWidth="1.3" /><path d="M5.9 5.9l4.2 4.2M10.1 5.9l-4.2 4.2" stroke="rgba(255,255,255,.4)" strokeWidth="1.3" strokeLinecap="round" /></svg>
  )
}
function Tick() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden><circle cx="8" cy="8" r="6.4" fill="none" stroke="#22c1c3" strokeWidth="1.3" /><path d="M5.4 8.2l1.8 1.8 3.5-3.7" fill="none" stroke="#22c1c3" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
  )
}

/** The kit's drawn iPhone (island), cut at the bottom so the top of the screen reads large. */
function Phone({ dark, label, children }: { dark?: boolean; label: string; children: React.ReactNode }) {
  return (
    <div className="device-cut" style={{ ['--show' as string]: 0.6 }} role="img" aria-label={label}>
      <div className="device-phone device-phone--island">
        <div className={`device-phone__screen${dark ? ' device-screen--dark' : ''}`}>
          <div className="device-status" aria-hidden><time>2:52</time><span className="device-status__icons"><i className="i-signal" /><i className="i-wifi" /><i className="i-battery" /></span></div>
          <div className="device-app" aria-hidden>{children}</div>
        </div>
      </div>
    </div>
  )
}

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
        SITE_DESCRIPTION,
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
    <div className="rc-home min-h-screen bg-canvas">
      <script
        type="application/ld+json"
        // Escape '<' so admin-edited FAQ text can never close this script tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <Reveal />
      <MarketingHeader />

      <main>
      {/* ── 1. HERO — the title, the live rate calculator lit from its top edge, one example trade confirming ── */}
      <section className="scope-hero bg-brand-navy text-white dark:border-b dark:border-white/10">
        <div className="grille" aria-hidden />
        <div className={`${SECTION} relative pb-12 pt-12 sm:pt-16 lg:pb-16 lg:pt-20`}>
          <div className="hero-grid">
            <div className="hero-text max-w-xl">
              <h1 {...rise(0)}>
                Buy and sell RUBI, SIDRA and other community tokens with&nbsp;USDT
              </h1>
              <p {...rise(1)} className="mt-5 text-lg leading-relaxed text-white/75 [text-wrap:pretty]">
                Out of gas? Top up crypto gas fees on the chain you use. Trade directly with
                identity-verified people. RupChain never holds your&nbsp;money.
              </p>
              <div {...rise(2)} className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link
                  href="/register"
                  data-main-action
                  className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand-teal px-6 text-base font-semibold text-brand-navy transition-[background-color,transform] duration-150 hover:bg-[#4fd0d1] focus-visible:outline-white active:scale-[0.98]"
                >
                  Create free account
                </Link>
                <Link
                  href="/ctm"
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-white/20 px-6 text-base font-medium text-white transition-colors duration-150 hover:border-white/40 hover:bg-white/5 focus-visible:outline-white"
                >
                  Browse tokens
                </Link>
                <Link
                  href="/gas"
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-white/20 px-6 text-base font-medium text-white transition-colors duration-150 hover:border-white/40 hover:bg-white/5 focus-visible:outline-white"
                >
                  Top up gas
                </Link>
              </div>
              <ul {...rise(3)} aria-label="Ways to pay" className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-white/70">
                {PAY_WITH.map(({ name, src }) => (
                  <li key={name} className="inline-flex items-center gap-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt="" width={20} height={20} className="h-5 w-5 rounded" />
                    {name}
                  </li>
                ))}
              </ul>
            </div>

            {/* Market calculator — client island, lit from its top edge (ref-566 #2) */}
            <div className="hero-calc haut-ecran" {...rise(2)}>
              <span className="haut-lueur" aria-hidden />
              <span className="haut-ligne" aria-hidden />
              <div className="haut-produit">
                <RateCalculator />
              </div>
            </div>

            {/* One example trade, confirming link by link (ref-456 #1 + ref-403 #1) */}
            <div className="hero-sat scope-sat" {...rise(4)}>
              <TradeSatellite />
            </div>
          </div>

          {hasStats && (
            <div className="relative mt-14 lg:mt-20">
              <HeroStats stats={stats!} />
            </div>
          )}
        </div>
      </section>

      {/* ── 2. TOP OFFERS — client island (tab toggle) ── */}
      <TopAdsSection topAds={topAds} topCtm={topCtm} topGas={topGas} />

      {/* ── 3. LIVE ACTIVITY — real recent trades; renders nothing until data loads ── */}
      <HomeActivityFeed />

      {/* ── 4. HOW A TRADE WORKS — tabs beside a stage that plays the trade room (ref-572 #4) ── */}
      <section className="scope-tabs border-t border-border bg-canvas pb-16 lg:pb-24">
        <div className={SECTION}>
          <div className="head">
            <div className="head__box">
              <RiseTitle text="How a trade works" />
              <p className="lead">
                You pay the seller directly and the USDT goes straight to your wallet. Every step happens in one trade room.
              </p>
            </div>
          </div>
          <TradeTabs />
          <p className="mt-6 text-sm text-text-muted">
            Posting your own ads needs identity verification with a national ID or passport. Buying from ads does not.
          </p>
        </div>
      </section>

      {/* ── 5. COMPARISON — the same deal in a group chat and in a RupChain trade room (ref-566 #6) ── */}
      <section className="scope-compare bg-brand-navy text-white">
        <div className={SECTION}>
          <div className="comparer-boite">
            <div className="tete-centre apparait depuis-bas">
              <RiseTitle text="The same deal, in a group chat and on RupChain" />
              <p>Many USDT deals still start in a group chat. Here is what changes when the deal happens in a trade room.</p>
            </div>
            <div className="comparer-tableau">
              <div className="colonne colonne-autres">
                <Phone label="A group chat: a stranger offers 100 USDT, the buyer sends the money, asks again and again, and the seller leaves the group.">
                  <div className="chat">
                    <div className="chat__bar"><span className="g">U</span><div><p>USDT Buy Sell PK</p><p>1,248 members</p></div></div>
                    <div className="chat__body">
                      <span className="m"><small>+92 3•• •••• 118</small>Selling 100 USDT @ 287. DM fast</span>
                      <span className="m m--me">Ok, sending Rs 28,700 on JazzCash<em>2:14</em></span>
                      <span className="m m--me">Sent. Please send the USDT<em>2:16</em></span>
                      <span className="m m--me">Bhai?<em>2:31</em></span>
                      <span className="m m--me">???<em>2:52</em></span>
                      <span className="sys">+92 3•• •••• 118 left</span>
                    </div>
                  </div>
                </Phone>
                <h3>In a group chat</h3>
                <ul>
                  {CHAT_RISKS.map((t) => <li key={t}><Cross />{t}</li>)}
                </ul>
              </div>
              <div className="colonne colonne-nous apparait depuis-droite" data-delai="240">
                <Phone dark label="A RupChain trade room: the seller is KYC verified, the payment proof is in the chat, the seller confirms the payment, the USDT transfer is verified on chain, and the trade is completed.">
                  <div className="troom">
                    <div className="troom__bar"><Portrait who="Bilal" size={28} /><div><p>Bilal.trades</p><p>KYC Verified</p></div></div>
                    <div className="troom__steps"><span /><span /><span /><span /></div>
                    <div className="troom__labels"><span>Paid</span><span>Confirmed</span><span>On chain</span><span>Completed</span></div>
                    <div className="troom__body">
                      <span className="me">Paid Rs 29,200 · proof uploaded</span>
                      <span className="card2"><b>Payment proof</b><small>JazzCash · TID 11638294017</small></span>
                      <span className="sys"><BadgeCheck strokeWidth={2} />Seller confirmed payment received</span>
                      <span className="card2"><b>Tx 0x7a3f…c91e</b><small><span className="v"><ShieldCheck strokeWidth={2} />On-chain verified</span></small></span>
                      <span className="sys"><BadgeCheck strokeWidth={2} />Completed</span>
                    </div>
                  </div>
                </Phone>
                <h3>On RupChain</h3>
                <ul>
                  {ROOM_CHECKS.map((t) => <li key={t}><Tick />{t}</li>)}
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── 6. WHAT IS RUPCHAIN — plain-language purpose (helps users + Google OAuth review), four protections (ref-564 #7) ── */}
      <section className="scope-atouts border-t border-border">
        <div className="atouts">
        <div className={SECTION}>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
            <RiseTitle text="What is RupChain?" />
            <div>
              <p className="text-base leading-relaxed text-text-secondary sm:text-lg [text-wrap:pretty]">
                RupChain is a peer-to-peer crypto marketplace. Buy and sell community tokens and USDT,
                and top up crypto gas fees on any chain, from any country. Sign up free with
                email, Google or Telegram and trade directly with other&nbsp;users.
              </p>
              <p className="mt-4 text-base leading-relaxed text-text-secondary sm:text-lg [text-wrap:pretty]">
                Most crypto deals still happen in group chats, where you send money to a stranger first and
                hope. RupChain is built so you know who you are dealing with and can prove what&nbsp;happened.
              </p>
            </div>
          </div>
          <div className="contenu mt-16 lg:mt-24">
            {PROTECTIONS.map(({ Icon, title, text }, i) => (
              <div key={title} className="atout monte" style={{ transitionDelay: `${[0, 0.1, 0.2, 0.32][i]}s` }}>
                <span className="ic"><Icon strokeWidth={1.75} aria-hidden /></span>
                <div className="tx">
                  <h3>{title}</h3>
                  <p className="p18">{text.replace(/ (\S+)$/, "\u00a0$1")}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
        </div>
      </section>

      {/* ── 7. PRODUCTS — whole-card links, the benefit as the title, a pill pinned to the bottom (ref-263 #6) ── */}
      <section className="scope-programs border-t border-border bg-canvas py-16 lg:py-24">
        <div className={SECTION}>
          <div className="programs-head">
            <RiseTitle text="What you can do on RupChain" />
          </div>
          <div className="programs-grid">
            {PRODUCTS.map(({ href, Icon, name, title, text, action }) => (
              <div key={href} className="program-slot">
                <Link href={href} className="program">
                  <div className="program-eyebrow"><Icon strokeWidth={1.8} aria-hidden />{name}</div>
                  <h3>{title}</h3>
                  <p>{text}</p>
                  <div className="program-actions"><span className="btn btn-dark">{action}<ArrowRight strokeWidth={2} aria-hidden /></span></div>
                </Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── 8. FAQ — sticky title beside native <details> (ref-572 #11) ── */}
      <FaqAccordion items={faqs} />

      {/* ── 9. CLOSING CALL — a big title arriving word by word over a faint grid, two buttons (ref-345 #16) ── */}
      <section className="scope-cta bg-brand-navy text-white">
        <div className="gridbg" aria-hidden><div className="gridbg__glow" /><div className="gridbg__lines" /></div>
        <div className={SECTION}>
          <div className="cta">
            <RiseTitle text="Your first trade starts with a free account" className="cta__title" />
            <p className="lead">Sign up with email, Google or Telegram. There is nothing to deposit.</p>
            <div className="cta__act">
              <Link href="/register" className="btn btn--primary">Create free account<ArrowUpRight strokeWidth={2} aria-hidden /></Link>
              <Link href="/ctm" className="btn btn--secondary">Browse tokens</Link>
            </div>
          </div>
        </div>
      </section>

      </main>
      <Footer />
    </div>
  )
}
