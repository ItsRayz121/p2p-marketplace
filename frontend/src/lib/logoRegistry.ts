// Global logo resolution: DB-uploaded logos → static CDN fallbacks → initials avatar.
// Import this lib; use EntityLogo component or useEntityLogo hook for React usage.

export type EntityType = 'chain' | 'token' | 'payment_method' | 'bank' | 'wallet_provider' | 'exchange' | 'social'

export interface LogoMap {
  chain:           Record<string, string>
  token:           Record<string, string>
  payment_method:  Record<string, string>
  bank:            Record<string, string>
  wallet_provider: Record<string, string>
  exchange:        Record<string, string>
  social:          Record<string, string>
}

// ── Alias normalization ────────────────────────────────────────────────────────
// Map known name variants to the canonical slug used in GasChainConfig / DB.

const CHAIN_ALIASES: Record<string, string> = {
  BITCOIN: 'BTC',
  // BSC / BNB variants
  'BNB':                    'BSC',
  'BINANCE':                'BSC',
  'BINANCE SMART CHAIN':    'BSC',
  'BNB CHAIN':              'BSC',
  'BNB SMART CHAIN':        'BSC',
  // Polygon / MATIC / POL variants
  'POLYGON':                'MATIC',
  'POL':                    'MATIC',
  'POLYGON POS':            'MATIC',
  // Ethereum variants
  'ETHEREUM':               'ETH',
  'ETHEREUM MAINNET':       'ETH',
  // TRON / TRX variants
  'TRX':                    'TRON',
  // Optimism variants
  'OPTIMISM':               'OP',
  'OPTIMISM MAINNET':       'OP',
  // Arbitrum variants
  'ARBITRUM':               'ARB',
  'ARBITRUM ONE':           'ARB',
  // Avalanche variants
  'AVALANCHE':              'AVAX',
  'AVALANCHE C-CHAIN':      'AVAX',
  'AVAX C-CHAIN':           'AVAX',
  // Solana
  'SOLANA':                 'SOL',
  // Token-standard names used as "network" labels on trades/addresses
  'BEP20':                  'BSC',
  'BEP-20':                 'BSC',
  'ERC20':                  'ETH',
  'ERC-20':                 'ETH',
  'TRC20':                  'TRON',
  'TRC-20':                 'TRON',
}

// True for token-standard labels that name an on-chain network (BEP20, TRC20…).
export function isWalletNetwork(label: string): boolean {
  return /^(BEP-?20|ERC-?20|TRC-?20|APTOS|SOLANA|POLYGON|ARBITRUM|OPTIMISM|BASE|AVALANCHE|TON|SUI)$/i.test(label.trim())
}

const TOKEN_ALIASES: Record<string, string> = {
  'USDT ERC20':    'USDT',
  'USDT BEP20':    'USDT',
  'USDT TRC20':    'USDT',
  'USDT POLYGON':  'USDT',
  'TETHER':        'USDT',
  'USDC ERC20':    'USDC',
  'USDC BEP20':    'USDC',
  'USD COIN':      'USDC',
}

export function normalizeChain(slug: string): string {
  const up = slug.toUpperCase()
  return CHAIN_ALIASES[up] ?? up
}

export function normalizeToken(symbol: string): string {
  const up = symbol.toUpperCase()
  return TOKEN_ALIASES[up] ?? up
}

export function normalizePaymentMethod(slug: string): string {
  return slug.toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '')
}

// Map display names → canonical DB slugs for banks.
const BANK_ALIASES: Record<string, string> = {
  'allied bank':                    'allied',
  'bank alfalah':                   'bank_alfalah',
  'meezan bank':                    'meezan',
  'meezan bank (islamic)':          'meezan',
  'standard chartered':             'standard_chartered',
  'standard chartered pakistan':    'standard_chartered',
  'askari bank':                    'askari',
  'faysal bank':                    'faysal',
  'js bank':                        'js_bank',
  'bank of punjab':                 'bank_of_punjab',
  'silk bank':                      'silk_bank',
  'soneri bank':                    'soneri',
  'soneri':                         'soneri',
  'summit bank':                    'summit_bank',
  'national bank of pakistan (nbp)':'nbp',
  'national bank of pakistan':      'nbp',
  'nbp':                            'nbp',
  'habib bank limited':             'hbl',
  'hbl':                            'hbl',
  'muslim commercial bank':         'mcb',
  'mcb':                            'mcb',
  'united bank limited':            'ubl',
  'ubl':                            'ubl',
}

// Slugify any label into an underscore key: lowercase, drop parentheticals,
// collapse everything non-alphanumeric to single underscores.
function slugifyKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

// Bank display names arrive in many shapes across the app: short pills ("UBL"),
// full names ("United Bank Limited"), "CODE — Full Name" combos
// ("UBL — United Bank Limited"), and parenthetical codes ("… (NBP)"). Produce an
// ordered, deduped list of candidate slugs so a logo added to the registry or the
// static map under ANY reasonable form still resolves — this is what makes
// admin-uploaded bank logos actually show up everywhere the name appears.
export function bankSlugCandidates(name: string): string[] {
  const out: string[] = []
  const push = (v: string | null | undefined) => { if (v && !out.includes(v)) out.push(v) }

  const applyForms = (base: string) => {
    const lower = base.toLowerCase().trim()
    if (!lower) return
    push(BANK_ALIASES[lower])   // explicit alias → canonical slug
    push(lower)                 // raw lowercase (may contain spaces)
    push(slugifyKey(base))      // underscored slug
    // Parenthetical code, e.g. "National Bank of Pakistan (NBP)" → "nbp"
    const paren = base.match(/\(([^)]+)\)/)
    if (paren?.[1]) { push(BANK_ALIASES[paren[1].toLowerCase().trim()]); push(slugifyKey(paren[1])) }
    // Same label without its parenthetical
    const noParen = base.replace(/\([^)]*\)/g, '').trim()
    if (noParen && noParen.toLowerCase() !== lower) {
      push(BANK_ALIASES[noParen.toLowerCase()]); push(slugifyKey(noParen))
    }
  }

  applyForms(name)
  // Split "CODE — Full Name" (em/en/hyphen dash with surrounding spaces) and try each side.
  for (const part of name.split(/\s+[—–-]\s+/)) applyForms(part)
  return out
}

export function normalizeBank(slug: string): string {
  return bankSlugCandidates(slug)[0] ?? slug.toLowerCase()
}

// ── Self-hosted local fallbacks ────────────────────────────────────────────────
// Bundled images served from our own /public — they physically cannot 404, rate
// limit, or be geo-blocked the way the external favicon/CDN services can. This is
// the guaranteed tier that prevents the grey "initials" fallback from ever showing
// for the core entities, which is why payment-method logos kept disappearing.
// Admin-uploaded (DB) logos still take priority for pixel-perfect official art.

export const PAYMENT_METHOD_LOGO_LOCAL: Record<string, string> = {
  jazzcash:  '/logos/payment/jazzcash.png',
  easypaisa: '/logos/payment/easypaisa.png',
  sadapay:   '/logos/payment/sadapay.png',
  nayapay:   '/logos/payment/nayapay.png',
}

// The JazzCash and Easypaisa marks without the wording under them, which is unreadable at chip size.
// Shown ahead of the uploaded full logos (see EntityLogo).
export const SYMBOL_FIRST = new Set(['jazzcash', 'easypaisa'])

export const EXCHANGE_LOGO_LOCAL: Record<string, string> = {
  binance: '/logos/exchange/binance.png',
  okx:     '/logos/exchange/okx.png',
  bitget:  '/logos/exchange/bitget.png',
  gate:    '/logos/exchange/gate.png',
  mexc:    '/logos/exchange/mexc.png',
}

export const TOKEN_LOGO_LOCAL: Record<string, string> = {
  USDT: '/logos/token/usdt.svg',
  USDC: '/logos/token/usdc.svg',
}

// Official marks, bundled so a chain never falls back to a placeholder letter (also used by the share image).
const CHAIN_MARK_DIR = '/brand/share/chains'
export const CHAIN_LOGO_LOCAL: Record<string, string> = {
  BSC:   `${CHAIN_MARK_DIR}/bsc.png`,
  TRON:  `${CHAIN_MARK_DIR}/tron.png`,
  ETH:   `${CHAIN_MARK_DIR}/eth.png`,
  MATIC: `${CHAIN_MARK_DIR}/matic.png`,
  ARB:   `${CHAIN_MARK_DIR}/arb.png`,
  OP:    `${CHAIN_MARK_DIR}/op.png`,
  BASE:  `${CHAIN_MARK_DIR}/base.png`,
  AVAX:  `${CHAIN_MARK_DIR}/avax.png`,
  SOL:   `${CHAIN_MARK_DIR}/sol.png`,
  TON:   `${CHAIN_MARK_DIR}/ton.png`,
  SUI:   `${CHAIN_MARK_DIR}/sui.png`,
  APTOS: `${CHAIN_MARK_DIR}/aptos.png`,
  APT:   `${CHAIN_MARK_DIR}/aptos.png`,
  BTC:   `${CHAIN_MARK_DIR}/btc.png`,
}

// Generic fallback so any bank slug renders a bank glyph rather than initials.
export const BANK_LOGO_LOCAL_GENERIC = '/logos/bank/_generic.svg'

// ── Static CDN fallbacks ───────────────────────────────────────────────────────
// TrustWallet assets via the raw.githubusercontent.com mirror — the legacy
// assets.trustwallet.com CDN now 404s on every path. PK payment methods and banks use
// icon.horse / Google gstatic / worldvectorlogo — all verified working.
// EntityLogo catches 404s and falls back to the local SVG, then initials.

export const CHAIN_LOGO_STATIC: Record<string, string> = {
  BSC:    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/binance/info/logo.png',
  TRON:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/tron/info/logo.png',
  ETH:    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/info/logo.png',
  MATIC:  'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/polygon/info/logo.png',
  ARB:    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/arbitrum/info/logo.png',
  OP:     'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/optimism/info/logo.png',
  BASE:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/base/info/logo.png',
  AVAX:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/avalanchec/info/logo.png',
  SOL:    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/info/logo.png',
  TON:    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ton/info/logo.png',
  SUI:    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/sui/info/logo.png',
  BTC:    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/bitcoin/info/logo.png',
  XRP:    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ripple/info/logo.png',
  COSMOS: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/cosmos/info/logo.png',
  APTOS:  'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/aptos/info/logo.png',
  APT:    'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/aptos/info/logo.png',
}

export const TOKEN_LOGO_STATIC: Record<string, string> = {
  USDT:  'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xdAC17F958D2ee523a2206206994597C13D831ec7/logo.png',
  USDC:  'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48/logo.png',
  ETH:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/info/logo.png',
  BNB:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/binance/info/logo.png',
  TRX:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/tron/info/logo.png',
  SOL:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/solana/info/logo.png',
  TON:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ton/info/logo.png',
  SUI:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/sui/info/logo.png',
  AVAX:  'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/avalanchec/info/logo.png',
  POL:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/polygon/info/logo.png',
  MATIC: 'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/polygon/info/logo.png',
  BTC:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/bitcoin/info/logo.png',
  XRP:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ripple/info/logo.png',
  DAI:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x6B175474E89094C44Da98b954EedeAC495271d0F/logo.png',
  WBTC:  'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/ethereum/assets/0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599/logo.png',
  APT:   'https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/aptos/info/logo.png',
}

// icon.horse — high-quality icon CDN by domain
// t2.gstatic.com — Google's favicon service at 128px (reliable, no auth)
// cdn.worldvectorlogo.com — vector logo CDN

export const PAYMENT_METHOD_LOGO_STATIC: Record<string, string> = {
  jazzcash:  'https://icon.horse/icon/jazzcash.com.pk',
  easypaisa: 'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://easypaisa.com.pk&size=128',
  sadapay:   'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://sadapay.pk&size=128',
  nayapay:   'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://nayapay.com&size=128',
}

export const BANK_LOGO_STATIC: Record<string, string> = {
  hbl:                'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://hbl.com&size=128',
  mcb:                'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://mcb.com.pk&size=128',
  ubl:                'https://cdn.worldvectorlogo.com/logos/ubl-united-bank-limited-pakistan.svg',
  allied:             'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://abl.com&size=128',
  bank_alfalah:       'https://icon.horse/icon/bankalfalah.com',
  meezan:             'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://meezanbank.com&size=128',
  nbp:                'https://icon.horse/icon/nbp.com.pk',
  standard_chartered: 'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://sc.com&size=128',
  askari:             'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://askaribank.com.pk&size=128',
  faysal:             'https://icon.horse/icon/faysalbank.com',
  js_bank:            'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://jsbl.com&size=128',
  bank_of_punjab:     'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://bop.com.pk&size=128',
  silk_bank:          'https://icon.horse/icon/silkbank.com.pk',
  soneri:             'https://icon.horse/icon/soneribank.com',
  // summit_bank omitted — domain defunct, falls back to initials avatar
}

// Exchange (centralized exchange / internal-transfer venue) logos. Keyed by a
// lowercased venue slug. Admin-uploaded logos (LogoRegistry type='exchange')
// override these. Google favicon service is reliable and needs no auth.
export const EXCHANGE_LOGO_STATIC: Record<string, string> = {
  binance: 'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://binance.com&size=128',
  okx:     'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://okx.com&size=128',
  bitget:  'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://bitget.com&size=128',
  gate:    'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://gate.io&size=128',
  mexc:    'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://mexc.com&size=128',
  kucoin:  'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://kucoin.com&size=128',
  bybit:   'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://bybit.com&size=128',
  htx:     'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://htx.com&size=128',
}

export function normalizeExchange(slug: string): string {
  // Strip a "UID" suffix / punctuation so "MEXC UID" and "MEXC" both key to "mexc".
  return slug.toLowerCase().replace(/\buid\b/g, '').replace(/[^a-z0-9]/g, '').trim()
}

// Social platform logos — keyed by a normalized platform slug. Admin uploads
// (LogoRegistry type='social') override these brand-favicon fallbacks.
export const SOCIAL_LOGO_STATIC: Record<string, string> = {
  facebook:  'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://facebook.com&size=128',
  instagram: 'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://instagram.com&size=128',
  twitter:   'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://x.com&size=128',
  youtube:   'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://youtube.com&size=128',
  linkedin:  'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://linkedin.com&size=128',
  tiktok:    'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://tiktok.com&size=128',
  whatsapp:  'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://whatsapp.com&size=128',
  telegram:  'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://telegram.org&size=128',
  snapchat:  'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://snapchat.com&size=128',
  discord:   'https://t2.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=http://discord.com&size=128',
}

export function normalizeSocial(slug: string): string {
  const s = slug.toLowerCase().trim()
  if (s === 'x' || s === 'twitter/x' || s === 'twitter') return 'twitter'
  return s.replace(/[^a-z0-9]/g, '')
}

// ── DB-only resolver (no static CDN fallback) ────────────────────────────────
// Used by EntityLogo to build a deduped candidate list, so each URL tier is
// tried independently rather than merged into one opaque string.

export function resolveLogoDbOnly(
  type: EntityType,
  slug: string,
  dbMap: LogoMap,
): string | null {
  switch (type) {
    case 'chain': {
      const key = normalizeChain(slug)
      return dbMap.chain[key] ?? dbMap.chain[slug.toUpperCase()] ?? null
    }
    case 'token': {
      const key = normalizeToken(slug)
      return dbMap.token[key] ?? dbMap.token[slug.toUpperCase()] ?? null
    }
    case 'payment_method': {
      const key = normalizePaymentMethod(slug)
      return dbMap.payment_method[key] ?? dbMap.payment_method[slug.toLowerCase()] ?? null
    }
    case 'bank': {
      for (const key of bankSlugCandidates(slug)) {
        if (dbMap.bank[key]) return dbMap.bank[key]
      }
      return null
    }
    case 'wallet_provider': return dbMap.wallet_provider[slug.toLowerCase()] ?? null
    case 'exchange': {
      const key = normalizeExchange(slug)
      return dbMap.exchange?.[key] ?? dbMap.exchange?.[slug.toLowerCase()] ?? null
    }
    case 'social': {
      const key = normalizeSocial(slug)
      return dbMap.social?.[key] ?? dbMap.social?.[slug.toLowerCase()] ?? null
    }
    default: return null
  }
}

// ── Static-only resolver (no DB) ─────────────────────────────────────────────
// Returns TrustWallet CDN URL for known chains/tokens; null for everything else.

export function resolveLogoStatic(type: EntityType, slug: string): string | null {
  switch (type) {
    case 'chain': {
      const key = normalizeChain(slug)
      return CHAIN_LOGO_STATIC[key] ?? CHAIN_LOGO_STATIC[slug.toUpperCase()] ?? null
    }
    case 'token': {
      const key = normalizeToken(slug)
      return TOKEN_LOGO_STATIC[key] ?? TOKEN_LOGO_STATIC[slug.toUpperCase()] ?? null
    }
    case 'payment_method': {
      const key = normalizePaymentMethod(slug)
      return PAYMENT_METHOD_LOGO_STATIC[key] ?? PAYMENT_METHOD_LOGO_STATIC[slug.toLowerCase()] ?? null
    }
    case 'bank': {
      for (const key of bankSlugCandidates(slug)) {
        if (BANK_LOGO_STATIC[key]) return BANK_LOGO_STATIC[key]
      }
      return null
    }
    case 'exchange': {
      const key = normalizeExchange(slug)
      return EXCHANGE_LOGO_STATIC[key] ?? null
    }
    case 'social': {
      const key = normalizeSocial(slug)
      return SOCIAL_LOGO_STATIC[key] ?? null
    }
    default: return null
  }
}

// ── Local-only resolver (self-hosted /public SVGs) ───────────────────────────
// Returns a same-origin path for the core entities; null otherwise. Banks fall
// back to a generic bank glyph so they never degrade to initials.

export function resolveLogoLocal(type: EntityType, slug: string): string | null {
  switch (type) {
    case 'chain': {
      const key = normalizeChain(slug)
      return CHAIN_LOGO_LOCAL[key] ?? CHAIN_LOGO_LOCAL[slug.toUpperCase()] ?? null
    }
    case 'token': {
      const key = normalizeToken(slug)
      return TOKEN_LOGO_LOCAL[key] ?? TOKEN_LOGO_LOCAL[slug.toUpperCase()] ?? null
    }
    case 'payment_method': {
      const key = normalizePaymentMethod(slug)
      return PAYMENT_METHOD_LOGO_LOCAL[key] ?? PAYMENT_METHOD_LOGO_LOCAL[slug.toLowerCase()] ?? null
    }
    case 'exchange': return EXCHANGE_LOGO_LOCAL[normalizeExchange(slug)] ?? null
    // Banks have no per-bank local art; the generic glyph is applied by the
    // caller as a LAST resort (after the external official-logo tier) so each
    // bank still shows its real favicon when reachable.
    default:
      return null
  }
}

// ── Combined resolver (DB → static) — kept for convenience ───────────────────

export function resolveLogo(
  type: EntityType,
  slug: string,
  dbMap: LogoMap | null,
): string | null {
  if (dbMap) {
    const dbUrl = resolveLogoDbOnly(type, slug, dbMap)
    if (dbUrl) return dbUrl
  }
  return resolveLogoStatic(type, slug)
}

// ── Initials avatar helpers ───────────────────────────────────────────────────

const AVATAR_COLORS = [
  'bg-blue-700',   'bg-green-700',  'bg-purple-700', 'bg-orange-700',
  'bg-red-700',    'bg-indigo-700', 'bg-pink-700',   'bg-teal-700',
  'bg-cyan-700',   'bg-amber-700',  'bg-lime-700',   'bg-rose-700',
]

export function getAvatarColor(slug: string): string {
  let hash = 0
  for (let i = 0; i < slug.length; i++) hash = (hash * 31 + slug.charCodeAt(i)) & 0xffff
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]
}

export function getInitials(slug: string): string {
  const clean = slug.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()
  return clean.slice(0, 2) || '?'
}
