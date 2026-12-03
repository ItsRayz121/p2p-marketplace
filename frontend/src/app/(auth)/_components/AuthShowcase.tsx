import { SERVER_API_ORIGIN } from '@/lib/serverApiOrigin'
import { AuthDemo } from './AuthDemo'

// What one RupChain account opens up, shown beside (desktop) or below (phone)
// the sign-in form, as a short self-playing demo: a USDT P2P trade, a
// community-token trade and a gas top-up.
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

export async function ShowcaseRows({ tone }: { tone: Tone }) {
  const { tokens, chains } = await getShowcaseData()
  return <AuthDemo tone={tone} tokens={tokens} chains={chains} minFee={lowestFee(chains)} />
}

export function ShowcaseRowsFallback({ tone }: { tone: Tone }) {
  return <AuthDemo tone={tone} tokens={[]} chains={[]} minFee={null} />
}
