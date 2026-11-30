import { Coins, Fuel } from 'lucide-react'
import { SERVER_API_ORIGIN } from '@/lib/serverApiOrigin'
import { EntityLogo } from '@/components/ui/EntityLogo'

// What RupChain offers, shown beside the sign-in form: USDT P2P, the listed
// community tokens and every gas chain with its fee. Tokens and chains are read
// live from the API, so a token or chain an admin adds later appears here on
// its own. If the API is slow or down, the rows still render, just without logos.

interface ShowcaseToken { id: string; symbol: string; name: string; logoUrl?: string | null; isListingEnabled?: boolean }
interface ShowcaseChain {
  id: string
  slug: string
  name: string
  symbol: string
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

function formatFee(fee: ShowcaseChain['platformFeeUsdt']): string | null {
  const n = typeof fee === 'string' ? Number(fee) : fee
  if (n == null || !Number.isFinite(n)) return null
  return `$${n.toFixed(2)}`
}

function lowestFee(chains: ShowcaseChain[]): string | null {
  const fees = chains
    .map((c) => (typeof c.platformFeeUsdt === 'string' ? Number(c.platformFeeUsdt) : c.platformFeeUsdt))
    .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
  return fees.length ? `$${Math.min(...fees).toFixed(2)}` : null
}

const MAX_TOKENS = 12

// ─── Desktop: the full panel ──────────────────────────────────────────────────

function DesktopRows({ tokens, chains }: ShowcaseData) {
  const shownTokens = tokens.slice(0, MAX_TOKENS)
  const extraTokens = tokens.length - shownTokens.length
  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-4 border-t border-white/10 py-4">
        <EntityLogo type="token" slug="USDT" logoUrl="/logos/token/usdt.svg" size="lg" className="shrink-0" />
        <div>
          <p className="text-base font-semibold">Buy and sell USDT, peer to peer</p>
          <p className="mt-0.5 text-sm leading-relaxed text-white/65">
            Pay with local methods, bank transfer or crypto. RupChain never holds your money.
          </p>
        </div>
      </div>

      <div className="flex items-start gap-4 border-t border-white/10 py-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-teal/15 text-brand-teal">
          <Coins className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.75} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold">Community tokens</p>
          <p className="mt-0.5 text-sm leading-relaxed text-white/65">
            Trade the tokens your community holds. New listings show up here the day they go live.
          </p>
          {shownTokens.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2" aria-label="Listed community tokens">
              {shownTokens.map((t) => (
                <li
                  key={t.id}
                  title={t.name}
                  className="flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] py-1 pl-1 pr-2.5 text-[0.8125rem] font-medium"
                >
                  <EntityLogo type="token" slug={t.symbol} logoUrl={t.logoUrl} size="sm" className="bg-white" />
                  {t.symbol}
                </li>
              ))}
              {extraTokens > 0 && (
                <li className="flex items-center rounded-full px-2 text-[0.8125rem] text-white/60">+{extraTokens} more</li>
              )}
            </ul>
          )}
        </div>
      </div>

      <div className="flex items-start gap-4 border-t border-white/10 pt-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-teal/15 text-brand-teal">
          <Fuel className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.75} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-base font-semibold">
              {chains.length > 0 ? `Gas top-ups on ${chains.length} chains` : 'Gas top-ups on every major chain'}
            </p>
            {chains.length > 0 && <p className="shrink-0 text-xs text-white/60">Our fee per top-up</p>}
          </div>
          {chains.length === 0 && (
            <p className="mt-0.5 text-sm leading-relaxed text-white/65">Out of gas? Top up your wallet in minutes.</p>
          )}
          {chains.length > 0 && (
            <ul className="mt-3 grid grid-cols-2 gap-x-6 2xl:grid-cols-3" aria-label="Supported chains and fees">
              {chains.map((c) => {
                const fee = formatFee(c.platformFeeUsdt)
                return (
                  <li key={c.id} className="flex items-center gap-2 border-b border-white/[0.07] py-1.5">
                    <EntityLogo type="chain" slug={c.slug} logoUrl={c.logoUrl} size="xs" className="h-5 w-5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-white/90">{c.name}</span>
                    {fee && <span className="text-[0.8125rem] font-medium tabular-nums text-brand-teal">{fee}</span>}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

export async function DesktopShowcase() {
  return <DesktopRows {...await getShowcaseData()} />
}

export function DesktopShowcaseFallback() {
  return <DesktopRows tokens={[]} chains={[]} />
}

// ─── Mobile: one line per product ─────────────────────────────────────────────

function LogoStack({ items }: { items: { key: string; type: 'token' | 'chain'; slug: string; logoUrl?: string | null }[] }) {
  if (items.length === 0) return null
  return (
    <span className="flex shrink-0 pl-2" aria-hidden>
      {items.map((i) => (
        <EntityLogo key={i.key} type={i.type} slug={i.slug} logoUrl={i.logoUrl} size="sm" className="-ml-2 ring-2 ring-brand-navy" />
      ))}
    </span>
  )
}

function MobileRows({ tokens, chains }: ShowcaseData) {
  const minFee = lowestFee(chains)
  return (
    <ul className="mt-4 flex flex-col text-[0.9375rem] font-medium">
      <li className="flex items-center gap-3 border-t border-white/10 py-2.5">
        <EntityLogo type="token" slug="USDT" logoUrl="/logos/token/usdt.svg" size="sm" className="shrink-0" />
        <span className="flex-1">Buy and sell USDT, peer to peer</span>
      </li>
      <li className="flex items-center gap-3 border-t border-white/10 py-2.5">
        <LogoStack items={tokens.slice(0, 4).map((t) => ({ key: t.id, type: 'token', slug: t.symbol, logoUrl: t.logoUrl }))} />
        <span className="flex-1">Community tokens</span>
        {tokens.length > 0 && <span className="text-[0.8125rem] font-normal text-white/60">{tokens.length} listed</span>}
      </li>
      <li className="flex items-center gap-3 border-y border-white/10 py-2.5">
        <LogoStack items={chains.slice(0, 5).map((c) => ({ key: c.id, type: 'chain', slug: c.slug, logoUrl: c.logoUrl }))} />
        <span className="flex-1">{chains.length > 0 ? `Gas on ${chains.length} chains` : 'Gas top-ups'}</span>
        {minFee && <span className="text-[0.8125rem] font-normal text-brand-teal">fee from {minFee}</span>}
      </li>
    </ul>
  )
}

export async function MobileShowcase() {
  return <MobileRows {...await getShowcaseData()} />
}

export function MobileShowcaseFallback() {
  return <MobileRows tokens={[]} chains={[]} />
}
