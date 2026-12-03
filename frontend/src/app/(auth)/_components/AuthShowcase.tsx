import { Coins, Fuel } from 'lucide-react'
import { SERVER_API_ORIGIN } from '@/lib/serverApiOrigin'
import { EntityLogo } from '@/components/ui/EntityLogo'

// What one RupChain account opens up, shown beside (desktop) or below (phone)
// the sign-in form: USDT P2P, the listed community tokens and gas top-ups.
// Tokens and chains are read live from the API, so a token or chain an admin
// adds later appears on its own. If the API is slow or down, the rows still
// render, just without logos and counts.

interface ShowcaseToken { id: string; symbol: string; name: string; logoUrl?: string | null; isListingEnabled?: boolean }
interface ShowcaseChain {
  id: string
  slug: string
  name: string
  logoUrl?: string | null
  platformFeeUsdt?: string | number | null
  isActive?: boolean
  isAvailable?: boolean
}
interface ShowcaseData { tokens: ShowcaseToken[]; chains: ShowcaseChain[] }

async function readData<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${SERVER_API_ORIGIN}${path}`, { next: { revalidate: 300 }, signal: AbortSignal.timeout(5_000) })
    if (!res.ok) return null
    const body = (await res.json()) as { data?: T }
    return body.data ?? null
  } catch {
    return null
  }
}

async function getShowcaseData(): Promise<ShowcaseData> {
  const [ctm, gas] = await Promise.all([
    readData<{ tokens: ShowcaseToken[] }>('/api/v1/ctm/tokens?limit=50'),
    readData<{ chains: ShowcaseChain[] }>('/api/v1/gas-fee/chains'),
  ])
  return {
    tokens: (ctm?.tokens ?? []).filter((t) => t.isListingEnabled !== false),
    chains: (gas?.chains ?? []).filter((c) => c.isActive !== false && c.isAvailable !== false),
  }
}

function lowestFee(chains: ShowcaseChain[]): string | null {
  const fees = chains
    .map((c) => (typeof c.platformFeeUsdt === 'string' ? Number(c.platformFeeUsdt) : c.platformFeeUsdt))
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
  return fees.length ? `$${Math.min(...fees).toFixed(2)}` : null
}

type Tone = 'dark' | 'light'

const TONE = {
  dark: {
    row: 'border-white/10',
    title: 'text-white',
    text: 'text-white/60',
    meta: 'text-white/55',
    accent: 'text-brand-teal',
    tile: 'bg-white/[0.07] text-brand-teal',
    ring: 'ring-brand-navy',
  },
  light: {
    row: 'border-border',
    title: 'text-text-primary',
    text: 'text-text-secondary',
    meta: 'text-text-muted',
    accent: 'text-primary',
    tile: 'bg-primary/10 text-primary',
    ring: 'ring-surface',
  },
} as const

function LogoStack({ items, ring }: { items: { key: string; type: 'token' | 'chain'; slug: string; logoUrl?: string | null }[]; ring: string }) {
  if (items.length === 0) return null
  return (
    <span className="flex shrink-0 pl-1.5" aria-hidden>
      {items.map((i) => (
        <EntityLogo key={i.key} type={i.type} slug={i.slug} logoUrl={i.logoUrl} size="sm" className={`-ml-1.5 bg-white ring-2 ${ring}`} />
      ))}
    </span>
  )
}

function Rows({ tokens, chains, tone }: ShowcaseData & { tone: Tone }) {
  const t = TONE[tone]
  const minFee = lowestFee(chains)
  const rows = [
    {
      key: 'p2p',
      icon: <EntityLogo type="token" slug="USDT" logoUrl="/logos/token/usdt.svg" size="xl" />,
      title: 'USDT, peer to peer',
      text: 'Local payment methods or bank transfer',
      side: <span className={`text-sm font-medium ${t.accent}`}>0% fee</span>,
    },
    {
      key: 'ctm',
      icon: (
        <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${t.tile}`}>
          <Coins className="h-5 w-5" strokeWidth={1.75} aria-hidden />
        </span>
      ),
      title: 'Community tokens',
      text: tokens.length > 0 ? `${tokens.length} listed, new ones the day they launch` : 'New listings the day they launch',
      side: <LogoStack ring={t.ring} items={tokens.slice(0, 4).map((x) => ({ key: x.id, type: 'token', slug: x.symbol, logoUrl: x.logoUrl }))} />,
    },
    {
      key: 'gas',
      icon: (
        <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${t.tile}`}>
          <Fuel className="h-5 w-5" strokeWidth={1.75} aria-hidden />
        </span>
      ),
      title: chains.length > 0 ? `Gas on ${chains.length} chains` : 'Gas top-ups',
      text: minFee ? `Top up any wallet, fee from ${minFee}` : 'Top up any wallet in minutes',
      side: <LogoStack ring={t.ring} items={chains.slice(0, 4).map((c) => ({ key: c.id, type: 'chain', slug: c.slug, logoUrl: c.logoUrl }))} />,
    },
  ]

  return (
    <ul className="flex flex-col">
      {rows.map((r, i) => (
        <li key={r.key} className={`flex items-center gap-3.5 py-3.5 ${i > 0 ? `border-t ${t.row}` : ''}`}>
          <span className="shrink-0">{r.icon}</span>
          <span className="min-w-0 flex-1">
            <span className={`block text-[0.9375rem] font-semibold ${t.title}`}>{r.title}</span>
            <span className={`mt-0.5 block text-sm leading-snug [text-wrap:pretty] ${t.text}`}>{r.text}</span>
          </span>
          {r.side}
        </li>
      ))}
    </ul>
  )
}

export async function ShowcaseRows({ tone }: { tone: Tone }) {
  return <Rows tone={tone} {...await getShowcaseData()} />
}

export function ShowcaseRowsFallback({ tone }: { tone: Tone }) {
  return <Rows tone={tone} tokens={[]} chains={[]} />
}
